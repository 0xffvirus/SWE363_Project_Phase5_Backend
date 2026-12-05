import { z } from 'zod'
import { crNumber, email, password, phone, requiredText } from './common.js'

export const registerStudentSchema = z.object({
  name: requiredText(120, 'Name'),
  email,
  password,
  university: requiredText(150, 'University'),
  major: requiredText(100, 'Major'),
})

export const registerCompanySchema = z.object({
  companyName: requiredText(120, 'Company name'),
  crNumber,
  industry: requiredText(100, 'Industry'),
  city: requiredText(100, 'City'),
  email,
  contactPerson: requiredText(120, 'Contact person'),
  phone,
  password,
})

export const loginSchema = z.object({
  email,
  password: z.string({ error: 'Password is required.' }).min(1, 'Password is required.').max(128),
})

export const emailOnlySchema = z.object({ email })
export const tokenSchema = z.object({ token: z.string().regex(/^[a-f\d]{64}$/, 'This link is not valid.') })
export const resetPasswordSchema = tokenSchema.extend({ password })
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required.'),
  newPassword: password,
})
