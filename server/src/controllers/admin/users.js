import Account from '../../models/Account.js'
import Application from '../../models/Application.js'
import Listing from '../../models/Listing.js'
import { audit } from '../../services/audit.js'
import { ACCOUNT_STATUS, POSTING_STATUS, ROLES } from '../../utils/constants.js'
import { conflict, forbidden, notFound } from '../../utils/HttpError.js'
import { containsText, paginate } from './helpers.js'

const roleLabel = (role) => (role === ROLES.COMPANY ? 'Company' : 'Student')

// GET /api/admin/users?role&status&q&page&limit (FR-AD2)
export async function listUsers(req, res) {
  const { role, status, q, page, limit } = req.query
  const filter = { role: role ?? { $ne: ROLES.ADMIN } }
  if (status) filter.status = status
  if (q) filter.$or = [{ name: containsText(q) }, { email: containsText(q) }]
  res.json(await paginate(Account, filter, { page, limit, sort: { createdAt: -1 } }))
}

// admins (including the one asking) can't be suspended or reactivated here
async function findManagedUser(id) {
  const account = await Account.findById(id)
  if (!account) throw notFound('User')
  if (account.role === ROLES.ADMIN) throw forbidden('Admin accounts cannot be suspended or reactivated.')
  return account
}

// POST /api/admin/users/:id/suspend { reason } (FR-AD2)
// company: its open and closed postings are removed (remembering their status); student: applications archived
export async function suspendUser(req, res) {
  const account = await findManagedUser(req.params.id)
  if (account.status === ACCOUNT_STATUS.SUSPENDED) throw conflict('This account is already suspended.')
  const { reason } = req.body

  account.statusBeforeSuspend = account.status
  account.status = ACCOUNT_STATUS.SUSPENDED
  account.suspendReason = reason
  await account.save()

  if (account.role === ROLES.COMPANY) {
    await Listing.updateMany(
      { companyId: account._id, status: { $in: [POSTING_STATUS.OPEN, POSTING_STATUS.CLOSED] } },
      [{ $set: { suspendedFrom: '$status', status: POSTING_STATUS.REMOVED, removedReason: 'Account suspended' } }],
      { updatePipeline: true },
    )
  } else {
    await Application.updateMany({ studentId: account._id }, { archived: true })
  }
  await audit(req.user, 'Account suspended', `${account.name} (${roleLabel(account.role)}) - ${reason}`)
  res.json(account)
}

// POST /api/admin/users/:id/reactivate (FR-AD2) - puts back what the suspension archived
export async function reactivateUser(req, res) {
  const account = await findManagedUser(req.params.id)
  if (account.status !== ACCOUNT_STATUS.SUSPENDED) throw conflict('This account is not suspended.')

  // back to where it was, so a pending company or unverified student doesn't skip approval / verification
  account.status = account.statusBeforeSuspend ?? ACCOUNT_STATUS.ACTIVE
  account.statusBeforeSuspend = null
  account.suspendReason = ''
  await account.save()

  if (account.role === ROLES.COMPANY) {
    await Listing.updateMany(
      { companyId: account._id, suspendedFrom: { $ne: null } },
      [{ $set: { status: '$suspendedFrom', removedReason: '', suspendedFrom: null } }],
      { updatePipeline: true },
    )
  } else {
    await Application.updateMany({ studentId: account._id }, { archived: false })
  }
  await audit(req.user, 'Account reactivated', `${account.name} (${roleLabel(account.role)})`)
  res.json(account)
}
