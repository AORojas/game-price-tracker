import 'dotenv/config'
import type { PoolConfig } from 'pg'

function requiredEnvironmentVariable(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) {
    throw new Error(`${name} must be set in the backend environment`)
  }
  return value
}

export function getPostgresPoolConfig(hostOverride?: string): PoolConfig {
  const databasePort = Number(requiredEnvironmentVariable('DB_PORT'))
  if (!Number.isInteger(databasePort) || databasePort < 1 || databasePort > 65535) {
    throw new Error('DB_PORT must be an integer between 1 and 65535')
  }

  const configuredSsl = process.env.DB_SSL?.trim().toLowerCase() ?? 'false'
  if (configuredSsl !== 'true' && configuredSsl !== 'false') {
    throw new Error('DB_SSL must be either true or false')
  }

  return {
    host: hostOverride?.trim() || requiredEnvironmentVariable('DB_HOST'),
    port: databasePort,
    database: requiredEnvironmentVariable('DB_NAME'),
    user: requiredEnvironmentVariable('DB_USER'),
    password: process.env.DB_PASSWORD ?? '',
    ssl: configuredSsl === 'true' ? { rejectUnauthorized: true } : false,
  }
}
