// Company endpoints. Rules and messages follow the front-end (CompanyProfilePage, CompanyPendingPage,
// src/features/company/utils/postings.js and src/features/company/shortlist/*).
import { z } from 'zod'
import { ACADEMIC_LEVELS, APP_STATUS, POSTING_STATUS, RULES, TRAINING_TYPES, WORK_MODES } from '../utils/constants.js'
import { crNumber, dataUrl, objectId, optionalText, pagination, phone, requiredText, stringList, url } from './common.js'

// FR-C1: name and CR number are not editable here (only through the rejected-company resubmit)
export const updateProfileSchema = z.object({
  industry: optionalText(100),
  city: optionalText(100),
  size: optionalText(60),
  website: url,
  description: optionalText(3000),
  contactPerson: requiredText(120, 'Contact person'),
  phone,
  logo: dataUrl('image/(png|jpeg)', RULES.LOGO_MAX_MB).nullable(),
}).partial()

export const resubmitSchema = z.object({
  name: requiredText(120, 'Company name'),
  crNumber,
  industry: requiredText(100, 'Industry'),
  city: requiredText(100, 'City'),
  contactPerson: requiredText(120, 'Contact person'),
})

export const myListingsQuerySchema = z.object({
  status: z.enum(Object.values(POSTING_STATUS)).optional(),
  sort: z.enum(['newest', 'deadline', 'applicants']).default('newest'),
})

export const myApplicationsQuerySchema = z.object({
  q: z.string().trim().max(100).optional(), // student name
  status: z.enum(Object.values(APP_STATUS)).optional(),
  listingId: objectId.optional(),
  ...pagination,
})

const date = (label) =>
  z
    .string({ error: `${label} is required.` })
    .trim()
    .min(1, `${label} is required.`)
    .pipe(z.coerce.date({ error: `Enter a valid ${label.toLowerCase()}.` }))

const nonEmptyList = (message, item = z.string().trim().min(1).max(100)) => z.array(item, { error: message }).min(1, message).max(30)

const question = z.object({
  text: requiredText(300, 'Question text'),
  type: z.enum(['text', 'yesno']).default('text'),
  required: z.boolean().default(false),
})

const listingFields = z.object({
  title: requiredText(150, 'Posting title'),
  trainingType: z.enum(TRAINING_TYPES, { error: 'Training type is required.' }),
  city: requiredText(100, 'City'),
  workMode: z.enum(WORK_MODES, { error: 'Work mode is required.' }),
  durationWeeks: z.number({ error: 'Duration is required.' }).int().min(1).max(104),
  startDate: date('Start date'),
  deadline: date('Application deadline'),
  openings: z.number({ error: 'Number of openings is required.' }).int().min(1, 'Number of openings must be at least 1.').max(1000),
  majors: nonEmptyList('Select at least one eligible major.'),
  academicLevels: nonEmptyList('Select at least one academic level.', z.enum(ACADEMIC_LEVELS)),
  paid: z.boolean(),
  stipend: z.number().min(0).max(100000).nullable(),
  skills: nonEmptyList('Add at least one required skill.'),
  summary: optionalText(300),
  description: requiredText(5000, 'Description'),
  responsibilities: nonEmptyList('Responsibilities are required.', z.string().trim().min(1).max(500)),
  requirements: stringList(30, 500),
  screeningQuestions: z.array(question).max(10, 'Add up to 10 screening questions.'),
})

// the deadline must be in the future and before the start date (validateDeadline in postings.js)
export function deadlineIssues({ deadline, startDate }, { checkFuture = true } = {}) {
  if (!deadline) return []
  if (checkFuture && deadline.getTime() <= Date.now()) {
    return [{ field: 'deadline', message: 'The application deadline must be in the future.' }]
  }
  if (startDate && deadline >= startDate) return [{ field: 'deadline', message: 'The deadline must be before the start date.' }]
  return []
}

const withDeadlineRule = (schema) =>
  schema.superRefine((v, ctx) => {
    for (const { field, message } of deadlineIssues(v)) ctx.addIssue({ code: 'custom', path: [field], message })
  })

export const createListingSchema = withDeadlineRule(listingFields.partial({ paid: true, stipend: true, summary: true, requirements: true, screeningQuestions: true }))
// cross-field date checks against the stored values happen in the controller
export const updateListingSchema = listingFields.partial()

export const reopenSchema = z.object({ deadline: date('New application deadline') })

const applicationIds = z.array(objectId).max(500)

export const applicantsQuerySchema = z.object({
  status: z.enum(Object.values(APP_STATUS)).optional(),
  sort: z.enum(['date', 'name', 'gpa']).default('date'),
})

export const applicationParams = z.object({ id: objectId, applicationId: objectId })
export const tableParams = z.object({ id: objectId, tableId: objectId })

const tableName = z
  .string({ error: 'Table name is required.' })
  .trim()
  .min(1, 'Table name is required.')
  .max(RULES.TABLE_NAME_MAX, `Table name must be ${RULES.TABLE_NAME_MAX} characters or fewer.`)

// TABLE_COLUMNS and TABLE_SORTS in shortlist/tableActions.js
export const createTableSchema = z.object({
  name: tableName,
  applicationIds: applicationIds.default([]),
  createdBy: z.enum(['company', 'assistant']).default('company'),
})

export const updateTableSchema = z.object({
  name: tableName,
  applicationIds,
  columns: z.array(z.enum(['major', 'gpa', 'graduation', 'skills'])).max(4),
  sortBy: z.enum(['name', 'gpa', 'graduationDate', 'appliedAt']).nullable(),
}).partial()

export const approveSchema = z.object({ tableId: objectId })

export const finalizeSchema = z.object({ applicationIds: applicationIds.min(1, 'Select at least one applicant.') })

export const EXPORT_COLUMNS = ['name', 'university', 'major', 'gpa', 'graduation', 'skills', 'email', 'resume']
export const exportQuerySchema = z.object({
  format: z.enum(['csv']).default('csv'),
  columns: z
    .string()
    .default(EXPORT_COLUMNS.join(','))
    .transform((v) => v.split(',').map((c) => c.trim()).filter(Boolean))
    .pipe(z.array(z.enum(EXPORT_COLUMNS)).min(1, 'Select at least one column.')),
})

// the assistant's reply is written by the front-end, so both sides of the conversation are stored
export const chatMessageSchema = z.discriminatedUnion('from', [
  z.object({
    from: z.literal('company'),
    text: z
      .string({ error: 'Message is required.' })
      .trim()
      .min(RULES.CHAT_MIN, `Messages must be between ${RULES.CHAT_MIN} and ${RULES.CHAT_MAX} characters.`)
      .max(RULES.CHAT_MAX, `Messages must be between ${RULES.CHAT_MIN} and ${RULES.CHAT_MAX} characters.`),
  }),
  z.object({
    from: z.literal('assistant'),
    text: requiredText(2000, 'Message'),
    changes: z
      .array(z.object({ id: z.string().min(1).max(60), label: z.string().max(300), undo: z.record(z.string(), z.unknown()).refine((v) => JSON.stringify(v).length <= 5000, 'Undo data is too large.'), undone: z.boolean().default(false) }))
      .max(50)
      .default([]),
  }),
])

export const changeParams = z.object({ id: objectId, messageId: objectId, changeId: z.string().min(1).max(60) })
