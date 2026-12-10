import { defineEventHandler, getQuery, setHeader } from 'h3'
import { platformResult, platformUser } from '../../utils/platform-api'
import { listSlabs } from '../../../lib/slab-ownership.mjs'
export default defineEventHandler(event => platformResult(async () => {
  setHeader(event, 'Cache-Control', 'private, no-store')
  const user = await platformUser(event)
  return listSlabs(user.id, getQuery(event))
}))
