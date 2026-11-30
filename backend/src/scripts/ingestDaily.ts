import type { PoolClient } from 'pg'
import { postgresPool } from '../config/postgres.js'
import { redisClient } from '../config/redis.js'
import { gameMetadataProviderName } from '../config/gameMetadata.js'
import {
  CATALOG_OFFER_REFRESH_JOB,
  enqueueCatalogOfferRefreshForMetadata,
  processNextCatalogOfferRefresh,
  type CatalogOfferMetadata,
} from '../services/catalogIngestion.service.js'
import { gameMetadataService } from '../services/gameMetadataProvider.service.js'
import { enqueueJob } from '../services/jobQueue.service.js'

const DAILY_CATALOG_GAME_LIMIT = 50
const METADATA_CATALOG_PAGE_SIZE = 20
const MAX_METADATA_CATALOG_PAGES = 10
const CATALOG_WORKER_LOCK_NAMESPACE = 74121544
const CATALOG_WORKER_LOCK_ID = 1

type PopularGameRow = {
  cheapshark_game_id: string
  title: string
  popular_rank: number
}

type DailyCatalogTarget =
  | {
      kind: 'cheapshark'
      cheapsharkGameId: string
      title: string
      rank: number
    }
  | {
      kind: 'metadata'
      metadata: CatalogOfferMetadata
    }

type JobStatusCount = {
  status: 'pending' | 'running' | 'completed' | 'failed'
  count: number
}

async function getRankedGames() {
  const result = await postgresPool.query<PopularGameRow>(
    `SELECT cheapshark_game_id, title, popular_rank
     FROM games
     WHERE cheapshark_game_id IS NOT NULL
       AND popular_rank IS NOT NULL
     ORDER BY popular_rank ASC, cheapshark_game_id ASC
     LIMIT $1`,
    [DAILY_CATALOG_GAME_LIMIT],
  )

  return result.rows
}

async function getGameCount() {
  const result = await postgresPool.query<{ count: number }>(
    'SELECT COUNT(*)::int AS count FROM games',
  )
  return result.rows[0]?.count ?? 0
}

async function getPopularMetadataTargets(): Promise<DailyCatalogTarget[]> {
  const provider = gameMetadataProviderName
  if (provider === 'local') {
    throw new Error(
      'GAME_METADATA_PROVIDER=local cannot seed production catalog metadata',
    )
  }

  const targets: DailyCatalogTarget[] = []
  const seenGameIds = new Set<number>()

  for (let page = 1; page <= MAX_METADATA_CATALOG_PAGES; page += 1) {
    const catalog = await gameMetadataService.getCatalog(
      'popular',
      page,
      undefined,
      METADATA_CATALOG_PAGE_SIZE,
    )

    for (const [index, game] of catalog.results.entries()) {
      if (seenGameIds.has(game.id)) continue
      seenGameIds.add(game.id)

      const metadata: CatalogOfferMetadata = {
        provider,
        gameId: game.id,
        title: game.title,
        image: game.image,
        released: game.released,
        rating: game.rating,
        metacritic: game.metacritic,
        genres: game.genres,
        platforms: game.platforms,
        previewImages: game.previewImages,
        ordering: 'popular',
        rank: (page - 1) * METADATA_CATALOG_PAGE_SIZE + index,
      }

      targets.push({ kind: 'metadata', metadata })
      if (targets.length === DAILY_CATALOG_GAME_LIMIT) return targets
    }

    if (
      catalog.results.length === 0 ||
      page * METADATA_CATALOG_PAGE_SIZE >= catalog.count
    ) {
      break
    }
  }

  throw new Error(
    `The configured ${provider} provider returned only ${targets.length} unique popular games; ${DAILY_CATALOG_GAME_LIMIT} are required`,
  )
}

async function getDailyTargets(): Promise<DailyCatalogTarget[]> {
  const rankedGames = await getRankedGames()
  if (rankedGames.length === DAILY_CATALOG_GAME_LIMIT) {
    return rankedGames.map((game) => ({
      kind: 'cheapshark',
      cheapsharkGameId: game.cheapshark_game_id,
      title: game.title,
      rank: game.popular_rank,
    }))
  }

  const totalGames = await getGameCount()
  if (totalGames !== 0 || rankedGames.length !== 0) {
    throw new Error(
      `The catalog has ${totalGames} game(s) but only ${rankedGames.length} ranked entries; refusing to replace a partially populated catalog`,
    )
  }

  console.info(
    `The games table is empty; selecting the first ${DAILY_CATALOG_GAME_LIMIT} popular candidates from ${gameMetadataProviderName} to bootstrap it.`,
  )
  if (!redisClient.isOpen) await redisClient.connect()
  return getPopularMetadataTargets()
}

async function getJobStatusCounts(jobIds: string[]) {
  const result = await postgresPool.query<JobStatusCount>(
    `SELECT status, COUNT(*)::int AS count
     FROM jobs
     WHERE id = ANY($1::bigint[])
     GROUP BY status`,
    [jobIds],
  )

  const counts = {
    pending: 0,
    running: 0,
    completed: 0,
    failed: 0,
  }

  for (const row of result.rows) {
    counts[row.status] = row.count
  }

  return counts
}

async function runDailyIngestion() {
  const args = process.argv.slice(2)
  if (args.some((arg) => arg !== '--dry-run')) {
    throw new Error('The only supported argument is --dry-run')
  }
  const dryRun = args.includes('--dry-run')

  let lockClient: PoolClient | undefined
  let lockAcquired = false

  try {
    if (!dryRun) {
      lockClient = await postgresPool.connect()
      const lockResult = await lockClient.query<{ locked: boolean }>(
        'SELECT pg_try_advisory_lock($1, $2) AS locked',
        [CATALOG_WORKER_LOCK_NAMESPACE, CATALOG_WORKER_LOCK_ID],
      )
      lockAcquired = lockResult.rows[0]?.locked === true

      if (!lockAcquired) {
        throw new Error('Another catalog worker is active; daily ingestion was not started')
      }

      if (!redisClient.isOpen) await redisClient.connect()
    }

    const targets = await getDailyTargets()
    console.info(`Selected ${targets.length} daily catalog target(s):`)
    for (const target of targets) {
      if (target.kind === 'cheapshark') {
        console.info(
          `rank=${target.rank} id=${target.cheapsharkGameId} title=${target.title}`,
        )
      } else {
        console.info(
          `rank=${target.metadata.rank} provider=${target.metadata.provider} id=${target.metadata.gameId} title=${target.metadata.title}`,
        )
      }
    }

    if (dryRun) {
      console.info('Dry run complete; no jobs were enqueued or processed.')
      return
    }

    const jobIds: string[] = []
    for (const target of targets) {
      const job =
        target.kind === 'cheapshark'
          ? await enqueueJob({
              jobType: CATALOG_OFFER_REFRESH_JOB,
              payload: { cheapsharkGameId: target.cheapsharkGameId },
              idempotencyKey: `${CATALOG_OFFER_REFRESH_JOB}:${target.cheapsharkGameId}`,
            })
          : await enqueueCatalogOfferRefreshForMetadata(target.metadata)
      jobIds.push(job.id)
    }

    console.info(`Enqueued or reused ${jobIds.length} catalog jobs.`)

    const workerId = `daily-catalog-worker-${process.pid}`
    while (true) {
      const result = await processNextCatalogOfferRefresh(workerId, jobIds)
      if (result.status === 'idle') break
      console.info('Daily catalog job processed', result)
    }

    const counts = await getJobStatusCounts(jobIds)
    console.info(
      `Daily ingestion finished: ${counts.completed} succeeded, ${counts.failed} failed, ${counts.pending} pending, ${counts.running} running.`,
    )
  } finally {
    try {
      if (lockClient && lockAcquired) {
        await lockClient.query(
          'SELECT pg_advisory_unlock($1, $2)',
          [CATALOG_WORKER_LOCK_NAMESPACE, CATALOG_WORKER_LOCK_ID],
        )
      }
    } finally {
      lockClient?.release()
      try {
        if (redisClient.isOpen) await redisClient.quit()
      } finally {
        await postgresPool.end()
      }
    }
  }
}

runDailyIngestion()
  .then(() => {
    process.exit(0)
  })
  .catch((error: unknown) => {
    console.error('Daily catalog ingestion failed', error)
    process.exitCode = 1
  })
