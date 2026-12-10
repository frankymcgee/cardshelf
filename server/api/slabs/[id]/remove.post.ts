import { defineEventHandler, getRouterParam, setHeader } from 'h3'
import { platformBody, platformResult, platformUser } from '../../../utils/platform-api'
import { rateLimit } from '../../../../lib/auth.mjs'
import { removeSlab } from '../../../../lib/slab-ownership.mjs'
export default defineEventHandler(event => platformResult(async () => {
  setHeader(event, 'Cache-Control', 'private, no-store')
  const user = await platformUser(event)
  await rateLimit('slabs-write:' + user.id, 120)
  return removeSlab(user.id, getRouterParam(event, 'id'), await platformBody(event))
}))
