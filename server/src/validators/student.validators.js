import { z } from 'zod'
import { ACADEMIC_LEVELS, APP_STATUS, RULES, TRAINING_TYPES } from '../utils/constants.js'
import { dataUrl, date, objectId, optionalText, pagination, phone, queryBool, requiredText, stringList, url } from './common.js'

// No .default() in schemas used for PATCH: zod 4 fills defaults even for optional fields, which would reset them.

// PATCH /api/students/me (FR-S1) - every field optional; GPA vs scale is checked in the controller
export const updateProfileSchema = z.object({
  name: requiredText(120, 'Full name'),
  phone: z.union([z.literal(''), phone]),
  university: requiredText(200, 'University'),
  major: requiredText(100, 'Major'),
  academicLevel: z.enum([...ACADEMIC_LEVELS, '']),
  graduationDate: date('Expected graduation is required.'),
  gpa: z.number().min(0, 'GPA must be between 0 and 5.').max(5, 'GPA must be between 0 and 5.').nullable(),
  gpaScale: z.union([z.literal(4), z.literal(5)], { error: 'GPA scale must be 4 or 5.' }),
  skills: stringList(30, 50),
  preferredCities: stringList(20, 50),
  preferredTypes: z.array(z.enum(TRAINING_TYPES)).max(TRAINING_TYPES.length),
  bio: optionalText(2000),
  notifyStatusUpdates: z.boolean(),
}).partial()

// PUT /api/students/me/resume
export const resumeSchema = z.object({
  fileName: requiredText(200, 'File name'),
  dataUrl: dataUrl('application/pdf', RULES.RESUME_MAX_MB).refine(
    (v) => Buffer.from(v.slice(v.indexOf(',') + 1, v.indexOf(',') + 9), 'base64').toString('latin1').startsWith('%PDF-'),
    'The file is not a valid PDF.',
  ),
})

// POST /api/applications (FR-S4) - answers are { [questionId]: text }, checked against the listing in the controller
export const applySchema = z.object({
  listingId: objectId,
  answers: z.record(z.string(), z.string().trim().max(500, 'Answers can be up to 500 characters.')).default({}),
})

export const applicationsQuerySchema = z.object({ status: z.enum(Object.values(APP_STATUS)).optional() })

// saved listings (FR-S7)
export const listingIdParam = z.object({ listingId: objectId })
export const saveSchema = z.object({ reminder: z.boolean().optional() })
export const reminderSchema = z.object({ reminder: z.boolean({ error: 'reminder must be true or false.' }) })

// external applications (FR-S9)
const externalFields = z.object({
  company: requiredText(120, 'Company'),
  title: requiredText(150, 'Role title'),
  link: url,
  appliedAt: date('Date is required.').refine((d) => d <= new Date(), 'Date cannot be in the future.'),
  status: z.enum(Object.values(APP_STATUS)),
  notes: optionalText(500),
  fromListingId: objectId.nullable(),
})
export const createExternalSchema = externalFields.partial({ link: true, status: true, notes: true, fromListingId: true })
export const updateExternalSchema = externalFields.omit({ fromListingId: true }).partial()

// GET /api/notifications
export const notificationsQuerySchema = z.object({ unread: queryBool.optional(), ...pagination })
