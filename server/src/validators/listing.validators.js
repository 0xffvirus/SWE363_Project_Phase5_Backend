import { z } from 'zod'
import { LISTING_SOURCE } from '../utils/constants.js'
import { objectId, pagination } from './common.js'

// GET /api/listings - same filter names as the front-end (src/lib/search.js EMPTY_FILTERS)
export const searchQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  major: z.string().trim().max(100).optional(),
  city: z.string().trim().max(100).optional(),
  type: z.string().trim().max(50).optional(),
  mode: z.string().trim().max(50).optional(),
  duration: z.enum(['short', 'medium', 'long']).optional(),
  start: z.enum(['30', '90', '180']).optional(),
  pay: z.enum(['Paid', 'Unpaid']).optional(),
  source: z.enum(Object.values(LISTING_SOURCE)).optional(),
  companyId: objectId.optional(),
  sort: z.enum(['newest', 'deadline', 'relevance']).default('newest'),
  ...pagination,
})
