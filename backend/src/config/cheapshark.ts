import 'dotenv/config'

const configuredApiUrl = process.env.CHEAPSHARK_API_URL?.trim()
if (!configuredApiUrl) {
  throw new Error('CHEAPSHARK_API_URL must be set in the backend environment')
}

const parsedApiUrl = new URL(configuredApiUrl)
if (parsedApiUrl.protocol !== 'https:' && parsedApiUrl.protocol !== 'http:') {
  throw new Error('CHEAPSHARK_API_URL must use HTTP or HTTPS')
}

export const cheapSharkApiUrl = configuredApiUrl
