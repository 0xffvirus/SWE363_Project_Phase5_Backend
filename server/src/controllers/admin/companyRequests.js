import Account from '../../models/Account.js'
import AuditLog from '../../models/AuditLog.js'
import Company from '../../models/Company.js'
import { audit } from '../../services/audit.js'
import { notify } from '../../services/notify.js'
import { ACCOUNT_STATUS, ROLES } from '../../utils/constants.js'
import { conflict } from '../../utils/HttpError.js'
import { missingOrConflict } from './helpers.js'

const startOfMonth = () => {
  const d = new Date()
  return new Date(d.getFullYear(), d.getMonth(), 1)
}

// GET /api/admin/company-requests?status=pending|rejected|all (FR-AD1)
export async function listCompanyRequests(req, res) {
  const filter = { role: ROLES.COMPANY }
  if (req.query.status !== 'all') filter.status = req.query.status
  const accounts = await Account.find(filter)
  const byId = new Map(accounts.map((a) => [String(a._id), a]))

  const since = startOfMonth()
  const [companies, pending, approvedThisMonth, rejectedThisMonth] = await Promise.all([
    Company.find({ _id: { $in: accounts.map((a) => a._id) } }).sort({ submittedAt: -1 }),
    Account.countDocuments({ role: ROLES.COMPANY, status: ACCOUNT_STATUS.PENDING }),
    AuditLog.countDocuments({ action: 'Company approved', at: { $gte: since } }),
    AuditLog.countDocuments({ action: 'Company rejected', at: { $gte: since } }),
  ])

  res.json({
    data: companies.map((company) => ({ company, account: byId.get(String(company._id)) })),
    summary: { pending, approvedThisMonth, rejectedThisMonth },
  })
}

// a rejected company can still be approved later; only pending ones can be rejected
async function decide(id, fromStatuses, update) {
  const account = await Account.findOneAndUpdate(
    { _id: id, role: ROLES.COMPANY, status: { $in: fromStatuses } },
    update,
    { returnDocument: 'after' },
  )
  if (!account) {
    await missingOrConflict(Account, { _id: id, role: ROLES.COMPANY }, 'Company', conflict('This company is not waiting for a decision.'))
  }
  return account
}

// POST /api/admin/company-requests/:id/approve (FR-AD1)
export async function approveCompany(req, res) {
  const account = await decide(req.params.id, [ACCOUNT_STATUS.PENDING, ACCOUNT_STATUS.REJECTED], {
    status: ACCOUNT_STATUS.ACTIVE,
    rejectReason: '',
  })
  await Promise.all([
    notify({
      userId: account._id,
      type: 'system',
      title: 'Your company was approved',
      message: `${account.name} can now post training opportunities on InternConnect.`,
      link: '/company',
    }),
    audit(req.user, 'Company approved', account.name),
  ])
  res.json(account)
}

// POST /api/admin/company-requests/:id/reject { reason } (FR-AD1)
export async function rejectCompany(req, res) {
  const { reason } = req.body
  const account = await decide(req.params.id, [ACCOUNT_STATUS.PENDING], { status: ACCOUNT_STATUS.REJECTED, rejectReason: reason })
  await Promise.all([
    notify({
      userId: account._id,
      type: 'system',
      title: 'Your company registration was not approved',
      message: reason,
      link: '/company/pending',
    }),
    audit(req.user, 'Company rejected', `${account.name} - ${reason}`),
  ])
  res.json(account)
}
