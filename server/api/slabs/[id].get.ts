import { defineEventHandler, getRouterParam, setHeader } from 'h3'
import { platformResult, platformUser } from '../../utils/platform-api'
import { getSlab } from '../../../lib/slab-ownership.mjs'
export default defineEventHandler(event => platformResult(async () => {
  setHeader(event, 'Cache-Control', 'private, no-store')
  const user = await platformUser(event)
  return getSlab(user.id, getRouterParam(event, 'id'))
}))
