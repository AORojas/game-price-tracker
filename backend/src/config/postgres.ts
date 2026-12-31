import 'dotenv/config'
import { Pool } from 'pg'
import { getPostgresPoolConfig } from './postgresPoolConfig.js'

export const postgresPool = new Pool(getPostgresPoolConfig())

postgresPool.on('error', (error) => {
  console.error('PostgreSQL pool error', error)
})
