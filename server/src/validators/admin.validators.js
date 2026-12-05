import { z } from 'zod'
import { ACCOUNT_STATUS, LISTING_SOURCE, POSTING_STATUS, ROLES, TRAINING_TYPES } from '../utils/constants.js'
import { optionalText, pagination, requiredText, stringList, url } from './common.js'

const q = z.string().trim().max(100).optional()
export const reasonSchema = z.object({ reason: requiredText(500, 'Reason') })
export const pageQuerySchema = z.object(pagination)

// GET /api/admin/company-requests
export const companyRequestsQuerySchema = z.object({
  status: z.enum([ACCOUNT_STATUS.PENDING, ACCOUNT_STATUS.REJECTED, 'all']).default(ACCOUNT_STATUS.PENDING),
})

// GET /api/admin/users - admins are never listed
export const usersQuerySchema = z.object({
  role: z.enum([ROLES.STUDENT, ROLES.COMPANY]).optional(),
  status: z.enum(Object.values(ACCOUNT_STATUS)).optional(),
  q,
  ...pagination,
})

// GET /api/admin/listings
export const listingsQuerySchema = z.object({
  status: z.enum(Object.values(POSTING_STATUS)).optional(),
  source: z.enum(Object.values(LISTING_SOURCE)).optional(),
  type: z.enum(TRAINING_TYPES).optional(),
  q,
  ...pagination,
})

// GET /api/admin/imported-listings
export const importsQuerySchema = z.object({
  status: z.enum(['new', 'published', 'rejected', 'all']).default('new'),
  sort: z.enum(['newest', 'oldest']).default('newest'),
})

const optionalDate = z.union([z.null(), z.literal('').transform(() => null), z.coerce.date({ error: 'Enter a valid date.' })])

// PATCH /api/admin/imported-listings/:id - the ImportEditModal fields
export const importEditSchema = z
  .object({
    title: requiredText(150, 'Title'),
    companyName: optionalText(120),
    city: optionalText(100),
    trainingType: z.enum([...TRAINING_TYPES, ''], { error: 'Choose a training type.' }),
    majors: stringList(),
    startDate: optionalDate,
    deadline: optionalDate,
    externalUrl: url,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Send at least one field to change.')

// POST /api/admin/imported-listings/:id/publish - replaceDuplicate = CompareModal "keep imported"
export const publishSchema = z.object({ replaceDuplicate: z.boolean().default(false) })

// PATCH /api/admin/external-sources/:id
export const SCHEDULES = ['Every 6 hours', 'Every 12 hours', 'Daily']
export const sourceEditSchema = z
  .object({ status: z.enum(['enabled', 'disabled']), schedule: z.enum(SCHEDULES) })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Send status or schedule.')

// GET /api/admin/stats
export const statsQuerySchema = z.object({ range: z.enum(['7', '30', 'all']).default('30') })
