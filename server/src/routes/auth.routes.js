import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import { env } from '../config/env.js'
import * as auth from '../controllers/auth.controller.js'
import { requireAuth } from '../middleware/auth.js'
import { validate } from '../middleware/validate.js'
import {
  changePasswordSchema,
  emailOnlySchema,
  loginSchema,
  registerCompanySchema,
  registerStudentSchema,
  resetPasswordSchema,
  tokenSchema,
} from '../validators/auth.validators.js'

const router = Router()

// brute-force guard on the public auth endpoints (per IP), on top of the per-account lockout
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.isTest ? 1000 : 50,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: { message: 'Too many requests. Try again in a few minutes.' } },
})

router.post('/register/student', authLimiter, validate({ body: registerStudentSchema }), auth.registerStudent)
router.post('/register/company', authLimiter, validate({ body: registerCompanySchema }), auth.registerCompany)
router.post('/verify-email', authLimiter, validate({ body: tokenSchema }), auth.verifyEmail)
router.post('/resend-verification', authLimiter, validate({ body: emailOnlySchema }), auth.resendVerification)
router.post('/login', authLimiter, validate({ body: loginSchema }), auth.login)
router.post('/forgot-password', authLimiter, validate({ body: emailOnlySchema }), auth.forgotPassword)
router.post('/reset-password', authLimiter, validate({ body: resetPasswordSchema }), auth.resetPassword)
router.get('/me', requireAuth, auth.me)
router.patch('/password', requireAuth, validate({ body: changePasswordSchema }), auth.changePassword)

export default router
