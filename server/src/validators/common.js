// Reusable zod pieces. Messages match the front-end validation (src/lib/validation.js).
import { z } from 'zod'

export const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id.')
export const idParam = z.object({ id: objectId })

export const email = z
  .string({ error: 'Email is required.' })
  .trim()
  .toLowerCase()
  .regex(/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/, 'Enter a valid email address.')

// FR-A1: 8+ characters with a letter and a number
export const password = z
  .string({ error: 'Password is required.' })
  .max(128, 'Password is too long.')
  .refine((v) => v.length >= 8 && /[A-Za-z]/.test(v) && /\d/.test(v), {
    message: 'Password is too weak. Use 8+ characters with a letter and a number.',
  })

export const requiredText = (max = 200, label = 'This field') =>
  z.string({ error: `${label} is required.` }).trim().min(1, `${label} is required.`).max(max, `${label} is too long.`)

export const optionalText = (max = 2000) => z.string().trim().max(max, 'This field is too long.')

export const phone = z.string().trim().regex(/^\+?[\d\s-]{9,15}$/, 'Enter a valid phone number.')
export const crNumber = z.string().trim().regex(/^\d{10}$/, 'CR number must be exactly 10 digits.')

export const url = z
  .string()
  .trim()
  .refine((v) => {
    if (!v) return true
    try {
      return ['http:', 'https:'].includes(new URL(v).protocol)
    } catch {
      return false
    }
  }, 'Enter a valid link starting with https://')

// data URL with a type check and a size limit (base64 is ~4/3 of the file size)
export const dataUrl = (mimePattern, maxMb) =>
  z
    .string()
    .regex(new RegExp(`^data:${mimePattern};base64,[A-Za-z0-9+/=]+$`), 'Unsupported file type.')
    .refine((v) => (v.length * 3) / 4 <= maxMb * 1024 * 1024, `The file must be ${maxMb} MB or smaller.`)

// a date string; unlike z.coerce.date() alone, null / true / numbers are refused instead of becoming 1970
export const date = (message = 'Enter a valid date.') =>
  z.union([z.string().min(1, message), z.date()], { error: message }).pipe(z.coerce.date({ error: message }))

export const stringList = (max = 30, itemMax = 100) => z.array(z.string().trim().min(1).max(itemMax)).max(max)

export const pagination = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}

// "true"/"false" in a query string
export const queryBool = z.enum(['true', 'false']).transform((v) => v === 'true')
