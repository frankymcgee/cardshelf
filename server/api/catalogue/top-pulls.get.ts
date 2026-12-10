import { defineEventHandler, getQuery, setHeader } from 'h3'
import { platformResult, platformUser } from '../../utils/platform-api'
import { rateLimit } from '../../../lib/auth.mjs'
import { topPulls } from '../../../lib/top-pulls.mjs'

export default defineEventHandler(event => platformResult(async () => {
  setHeader(event, 'Cache-Control', 'private, no-store')
  setHeader(event, 'Vary', 'Cookie')
  const user = await platformUser(event)
  await rateLimit('top-pulls:' + user.id, 300)
  return topPulls(user.id, getQuery(event))
}))
