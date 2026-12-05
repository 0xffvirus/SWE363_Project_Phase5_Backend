import Account from '../models/Account.js'
import { ACCOUNT_STATUS } from '../utils/constants.js'
import { forbidden, unauthorized } from '../utils/HttpError.js'
import { verifyToken } from '../utils/tokens.js'

/**
 * Needs a valid "Authorization: Bearer <jwt>" header. Loads the account on every request,
 * so a suspended account or a changed password locks old tokens out straight away (FR-AD2, FR-A4).
 * Sets req.user (the Account document).
 */
export async function requireAuth(req, res, next) {
  const header = req.get('authorization') ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : null
  if (!token) throw unauthorized()

  let payload
  try {
    payload = verifyToken(token)
  } catch {
    throw unauthorized('Your session has expired. Log in again.')
  }

  const account = await Account.findById(payload.sub)
  if (!account) throw unauthorized('Your session has expired. Log in again.')
  if (payload.v !== account.sessionVersion) {
    throw unauthorized('Your password was changed. Log in again.')
  }
  if (account.status === ACCOUNT_STATUS.SUSPENDED) throw forbidden('Your account has been suspended.')

  req.user = account
  next()
}

// requireRole('company', 'admin') - use after requireAuth
export const requireRole =
  (...roles) =>
  (req, res, next) => {
    if (!roles.includes(req.user.role)) throw forbidden()
    next()
  }

// pending / rejected companies can log in but cannot post or review applicants (FR-A2)
export function requireActive(req, res, next) {
  if (req.user.status !== ACCOUNT_STATUS.ACTIVE) throw forbidden('Your account is not approved yet.')
  next()
}
