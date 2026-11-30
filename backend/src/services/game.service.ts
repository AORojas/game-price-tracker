import { gameMetadataProviderName } from '../config/gameMetadata.js'
import { cheapSharkService } from './cheapshark.service.js'
import { CheapSharkServiceError } from './cheapshark.service.js'
import { localGameService } from './localGame.service.js'
import { recordGamePriceObservation } from './gamePriceHistory.service.js'
import {
  getPostgresGamePriceComparison,
  searchPostgresGamesByTitle,
} from './postgresCatalog.service.js'
import { enqueueCatalogOfferRefreshIfStale } from './catalogIngestion.service.js'
import type {
  GamePrice,
  GamePriceComparison,
  GameSearchCandidate,
} from '../types/game.types.js'
import { deduplicateByGameIdentity } from '../utils/catalogTitle.js'

export class GameService {
  constructor(
    private readonly cheapSharkApi = cheapSharkService,
  ) {}

  async searchGames(
    title: string,
    enqueueMissing = true,
  ): Promise<GameSearchCandidate[]> {
    const storedGames = await searchPostgresGamesByTitle(title)
    if (storedGames.length > 0) return storedGames

    if (gameMetadataProviderName === 'local') {
      return deduplicateByGameIdentity(
        await localGameService.searchGameCandidates(title),
        (game) => game.id,
        (game) => game.title,
      )
    }

    const results = await this.cheapSharkApi.searchGames(title)
    const candidates = results
      .filter((game) => game.cheapestDealID.trim().length > 0)
      .map((game) => {
        const lowestPrice = Number(game.cheapest)
        if (!Number.isFinite(lowestPrice) || lowestPrice < 0) {
          throw new Error('CheapShark returned an invalid game price')
        }

        return {
          id: game.gameID,
          title: game.external,
          image: game.thumb,
          lowestPrice,
          lowestDealId: game.cheapestDealID,
        }
      })
    const uniqueCandidates = deduplicateByGameIdentity(
      candidates,
      (game) => game.id,
      (game) => game.title,
    )

    if (enqueueMissing) {
      await Promise.all(
        uniqueCandidates.map(async (game) => {
          try {
            await enqueueCatalogOfferRefreshIfStale(game.id)
          } catch (error) {
            console.error('Failed to enqueue searched game for catalog ingestion', {
              gameId: game.id,
              error,
            })
          }
        }),
      )
    }

    return uniqueCandidates
  }

  async getExactGameOffers(title: string, enqueueMissing = true) {
    const normalizedTitle = normalizeGameTitle(title)
    if (!normalizedTitle) return null

    let searchResults: GameSearchCandidate[]
    try {
      searchResults = await this.searchGames(title, enqueueMissing)
    } catch (error) {
      if (
        error instanceof CheapSharkServiceError &&
        error.code === 'HTTP_ERROR' &&
        error.statusCode === 404
      ) {
        return null
      }
      throw error
    }

    const candidates = searchResults
      .filter((game) => normalizeGameTitle(game.title) === normalizedTitle)
      .sort((first, second) => first.lowestPrice - second.lowestPrice)

    for (const candidate of candidates) {
      try {
        const comparison = await this.getGamePrices(candidate.id, false, enqueueMissing)
        if (normalizeGameTitle(comparison.game.title) !== normalizedTitle) continue
        if (comparison.prices.length > 0) return { game: candidate, comparison }
      } catch (error) {
        if (
          error instanceof CheapSharkServiceError &&
          error.code === 'HTTP_ERROR' &&
          error.statusCode === 404
        ) {
          continue
        }
        throw error
      }
    }

    return null
  }

  async getGamePrices(
    gameId: string,
    recordHistory = false,
    enqueueMissing = true,
  ): Promise<GamePriceComparison> {
    const normalizedGameId = gameId.trim()
    if (!/^\d+$/.test(normalizedGameId)) {
      throw new CheapSharkServiceError(
        'A valid numeric game ID is required',
        'INVALID_QUERY',
      )
    }

    if (gameMetadataProviderName === 'local') {
      return localGameService.getPriceComparison(normalizedGameId)
    }

    const stored = await getPostgresGamePriceComparison(normalizedGameId)
    if (stored) {
      if (
        enqueueMissing &&
        (stored.offersUpdatedAt === null ||
          Date.now() - stored.offersUpdatedAt.getTime() > 12 * 60 * 60 * 1000)
      ) {
        await this.enqueueOfferRefresh(normalizedGameId)
      }
      if (recordHistory) {
        await this.recordPriceHistory(normalizedGameId, stored.comparison)
      }
      return stored.comparison
    }

    if (enqueueMissing) await this.enqueueOfferRefresh(normalizedGameId)

    const [details, stores] = await Promise.all([
      this.cheapSharkApi.getGameDetails(normalizedGameId),
      this.cheapSharkApi.getStores(),
    ])
    const storesById = new Map(stores.map((store) => [store.storeID, store]))

    const prices: GamePrice[] = details.deals.map((deal) => {
      const storeDetails = storesById.get(deal.storeID)
      const store = storeDetails?.storeName
      const price = Number(deal.price)

      if (!storeDetails || !store || !Number.isFinite(price) || price < 0) {
        throw new CheapSharkServiceError(
          'CheapShark returned a deal with invalid store or price data',
          'INVALID_RESPONSE',
        )
      }

      const parsedRegularPrice = Number(deal.retailPrice)
      const regularPrice =
        Number.isFinite(parsedRegularPrice) && parsedRegularPrice >= 0
          ? parsedRegularPrice
          : null
      const parsedDiscount = Number(deal.savings)
      const discount =
        Number.isFinite(parsedDiscount) && parsedDiscount >= 0 && parsedDiscount <= 100
          ? parsedDiscount
          : null

      return {
        store,
        storeLogo: storeDetails.images.logo
          ? new URL(storeDetails.images.logo, 'https://www.cheapshark.com').toString()
          : null,
        price,
        regularPrice,
        discount,
        currency: 'USD',
        dealId: deal.dealID,
      }
    })

    prices.sort((first, second) => first.price - second.price)
    const cheapestPrice = prices[0]

    const comparison: GamePriceComparison = {
      game: {
        id: normalizedGameId,
        title: details.info.title,
        image: details.info.thumb,
      },
      prices,
      cheapest: cheapestPrice
        ? { store: cheapestPrice.store, price: cheapestPrice.price }
        : null,
    }

    if (recordHistory) {
      await this.recordPriceHistory(normalizedGameId, comparison)
    }

    return comparison
  }

  private async enqueueOfferRefresh(gameId: string) {
    try {
      await enqueueCatalogOfferRefreshIfStale(gameId)
    } catch (error) {
      console.error('Failed to enqueue detail-page offer refresh', {
        gameId,
        error,
      })
    }
  }

  private async recordPriceHistory(
    gameId: string,
    comparison: GamePriceComparison,
  ) {
    if (!comparison.cheapest) return

    try {
      await recordGamePriceObservation(gameId, comparison.cheapest.price)
    } catch (error) {
      console.error('Failed to record game price history observation', {
        gameId,
        error,
      })
    }
  }
}

function normalizeGameTitle(title: string) {
  return title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export const gameService = new GameService()
