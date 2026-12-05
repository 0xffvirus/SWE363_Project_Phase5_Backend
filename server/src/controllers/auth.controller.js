import bcrypt from 'bcryptjs'
import { env } from '../config/env.js'
import Account from '../models/Account.js'
import Company from '../models/Company.js'
import PasswordReset from '../models/PasswordReset.js'
import Student from '../models/Student.js'
import { notify } from '../services/notify.js'
import { ACCOUNT_STATUS, ROLES, RULES } from '../utils/constants.js'
import { HttpError, badRequest, conflict, forbidden, unauthorized } from '../utils/HttpError.js'
import { hashToken, randomToken, signToken } from '../utils/tokens.js'

// There is no email service yet, so with EXPOSE_DEV_TOKENS=true (local only) the one-time token is returned
// in the response and the front-end shows the "link". Otherwise, and always in production, it is never sent back.
const devToken = (key, token) => (env.exposeDevTokens ? { [key]: token } : {})

async function loadProfile(account) {
  if (account.role === ROLES.STUDENT) return Student.findById(account._id)
  if (account.role === ROLES.COMPANY) return Company.findById(account._id)
  return null
}

const DUMMY_HASH = await bcrypt.hash('not-a-real-password', 10)

const session = async (account) => ({ token: signToken(account), user: account, profile: await loadProfile(account) })

async function ensureEmailFree(emailAddress) {
  if (await Account.exists({ email: emailAddress })) {
    throw conflict('An account with this email already exists.', [{ field: 'email', message: 'An account with this email already exists.' }])
  }
}

// POST /api/auth/register/student  (FR-A1) - creates an unverified student
export async function registerStudent(req, res) {
  const { name, email, password, university, major } = req.body
  await ensureEmailFree(email)

  const verifyToken = randomToken()
  const account = new Account({ role: ROLES.STUDENT, email, name, status: ACCOUNT_STATUS.UNVERIFIED, verifyTokenHash: hashToken(verifyToken) })
  await account.setPassword(password)

  await createWithProfile(account, () => Student.create({ _id: account._id, name, email, university, major }))

  res.status(201).json({ user: account, message: 'Check your email to verify your account.', ...devToken('verifyToken', verifyToken) })
}

// POST /api/auth/register/company  (FR-A2) - the company waits for admin approval but can log in
export async function registerCompany(req, res) {
  const { companyName, crNumber, industry, city, email, contactPerson, phone, password } = req.body
  await ensureEmailFree(email)
  if (await Company.exists({ crNumber })) {
    throw conflict('This CR number is already registered.', [{ field: 'crNumber', message: 'This CR number is already registered.' }])
  }

  const account = new Account({ role: ROLES.COMPANY, email, name: companyName, status: ACCOUNT_STATUS.PENDING })
  await account.setPassword(password)
  await createWithProfile(account, () =>
    Company.create({ _id: account._id, name: companyName, crNumber, industry, city, email, contactPerson, phone }),
  )

  const admins = await Account.find({ role: ROLES.ADMIN, status: ACCOUNT_STATUS.ACTIVE }).select('_id').lean()
  if (admins.length) {
    await notify(
      admins.map((a) => ({
        userId: a._id,
        type: 'system',
        title: 'New company request',
        message: `${companyName} is waiting for approval.`,
        link: '/admin/company-requests',
      })),
    )
  }

  res.status(201).json(await session(account))
}

// saves the account, then its profile; if the profile fails the account is removed so no half user is left
// (no transaction: those need a replica set, which local MongoDB doesn't have)
async function createWithProfile(account, createProfile) {
  await account.save()
  try {
    await createProfile()
  } catch (err) {
    await account.deleteOne()
    throw err
  }
}

// POST /api/auth/verify-email  { token } - activates the student and logs them in
export async function verifyEmail(req, res) {
  const account = await Account.findOneAndUpdate(
    { verifyTokenHash: hashToken(req.body.token), status: ACCOUNT_STATUS.UNVERIFIED },
    { status: ACCOUNT_STATUS.ACTIVE, $unset: { verifyTokenHash: 1 } },
    { returnDocument: 'after' },
  )
  if (!account) throw badRequest('This verification link is not valid or was already used.')
  res.json(await session(account))
}

// POST /api/auth/resend-verification  { email } - same answer whether or not the email exists
export async function resendVerification(req, res) {
  const token = randomToken()
  const account = await Account.findOneAndUpdate(
    { email: req.body.email, status: ACCOUNT_STATUS.UNVERIFIED },
    { verifyTokenHash: hashToken(token) },
  )
  res.json({ message: 'If this email needs verifying, a new link was sent.', ...(account ? devToken('verifyToken', token) : {}) })
}

// POST /api/auth/login  (FR-A3) with lockout after 5 wrong passwords for 15 minutes
export async function login(req, res) {
  const { email, password } = req.body
  const account = await Account.findOne({ email }).select('+passwordHash')
  if (!account) {
    await bcrypt.compare(password, DUMMY_HASH) // same timing as a real account, so emails can't be probed
    throw unauthorized('Email or password is incorrect.')
  }

  if (account.lockedUntil && account.lockedUntil > new Date()) {
    const minutes = Math.ceil((account.lockedUntil - new Date()) / 60000)
    throw new HttpError(423, `Too many unsuccessful attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'} or reset your password.`)
  }

  if (!(await account.checkPassword(password))) {
    // atomic count, so parallel wrong guesses can't slip past the lockout
    const { failedAttempts } = await Account.findByIdAndUpdate(account._id, { $inc: { failedAttempts: 1 } }, { returnDocument: 'after' })
    if (failedAttempts >= RULES.MAX_LOGIN_ATTEMPTS) {
      await Account.updateOne(
        { _id: account._id },
        { failedAttempts: 0, lockedUntil: new Date(Date.now() + RULES.LOCK_MINUTES * 60000) },
      )
      throw new HttpError(423, `Too many unsuccessful attempts. Try again in ${RULES.LOCK_MINUTES} minutes or reset your password.`)
    }
    throw unauthorized('Email or password is incorrect.')
  }

  if (account.status === ACCOUNT_STATUS.SUSPENDED) {
    throw forbidden('Your account has been suspended. Contact support@internconnect.sa if you believe this is a mistake.')
  }
  if (account.status === ACCOUNT_STATUS.UNVERIFIED) throw forbidden('Please verify your email before logging in.')

  account.failedAttempts = 0
  account.lockedUntil = null
  account.lastLoginAt = new Date()
  await account.save()
  res.json(await session(account))
}

// GET /api/auth/me
export async function me(req, res) {
  res.json({ user: req.user, profile: await loadProfile(req.user) })
}

// POST /api/auth/forgot-password  (FR-A4) - never reveals whether the email exists
export async function forgotPassword(req, res) {
  const account = await Account.findOne({ email: req.body.email }).select('_id').lean()
  const body = { message: 'If an account exists for this email, a reset link was sent.' }
  if (account) {
    const token = randomToken()
    await PasswordReset.create({
      tokenHash: hashToken(token),
      accountId: account._id,
      expiresAt: new Date(Date.now() + RULES.RESET_TOKEN_MINUTES * 60000),
    })
    Object.assign(body, devToken('resetToken', token))
  }
  res.json(body)
}

// POST /api/auth/reset-password  { token, password }
export async function resetPassword(req, res) {
  const reset = await PasswordReset.findOneAndUpdate(
    { tokenHash: hashToken(req.body.token), used: false, expiresAt: { $gt: new Date() } },
    { used: true },
  )
  if (!reset) throw badRequest('This reset link has expired or was already used. Request a new one.')
  await PasswordReset.deleteMany({ accountId: reset.accountId, _id: { $ne: reset._id } })

  const account = await Account.findById(reset.accountId)
  if (account) {
    await account.setPassword(req.body.password)
    account.failedAttempts = 0
    account.lockedUntil = null
    await account.save()
  }
  res.json({ message: 'Your password was changed. You can log in now.' })
}

// PATCH /api/auth/password  { currentPassword, newPassword } - logged-in user changes their password
export async function changePassword(req, res) {
  const account = await Account.findById(req.user._id).select('+passwordHash')
  if (!(await account.checkPassword(req.body.currentPassword))) {
    throw badRequest('Current password is incorrect.', [{ field: 'currentPassword', message: 'Current password is incorrect.' }])
  }
  await account.setPassword(req.body.newPassword)
  await account.save()
  res.json({ token: signToken(account), message: 'Password changed.' })
}
