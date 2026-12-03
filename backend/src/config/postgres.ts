import 'dotenv/config'
import { Pool } from 'pg'

function requiredEnvironmentVariable(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) {
    throw new Error(`${name} must be set in the backend environment`)
  }
  return value
}

const databasePort = Number(requiredEnvironmentVariable('DB_PORT'))
if (!Number.isInteger(databasePort) || databasePort < 1 || databasePort > 65535) {
  throw new Error('DB_PORT must be an integer between 1 and 65535')
}

const configuredSsl = process.env.DB_SSL?.trim().toLowerCase() ?? 'false'
if (configuredSsl !== 'true' && configuredSsl !== 'false') {
  throw new Error('DB_SSL must be either true or false')
}

const databaseHost = requiredEnvironmentVariable('DB_HOST')

export const postgresPool = new Pool({
  host: databaseHost,
  port: databasePort,
  database: requiredEnvironmentVariable('DB_NAME'),
  user: requiredEnvironmentVariable('DB_USER'),
  password: process.env.DB_PASSWORD ?? '',
  ssl: configuredSsl === 'true' ? { rejectUnauthorized: true } : false,
})

postgresPool.on('error', (error) => {
  console.error('PostgreSQL pool error', error)
})
