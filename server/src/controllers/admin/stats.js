import Account from '../../models/Account.js'
import Application from '../../models/Application.js'
import Listing from '../../models/Listing.js'
import { ACCOUNT_STATUS, APP_STATUS, POSTING_STATUS, ROLES } from '../../utils/constants.js'

const DAY = 24 * 60 * 60 * 1000

// GET /api/admin/stats?range=7|30|all (FR-AD6) - the StatisticsPage numbers, days counted in UTC
export async function getStats(req, res) {
  const { range } = req.query
  const days = range === 'all' ? null : Number(range)
  const today = new Date()
  today.setUTCHours(0, 0, 0, 0)
  const since = days ? new Date(today.getTime() - (days - 1) * DAY) : new Date(0)
  const unit = days ? 'day' : 'week' // weeks start on Sunday

  const [[accounts], activePostings, newPostings, appGroups] = await Promise.all([
    Account.aggregate([
      { $match: { role: { $in: [ROLES.STUDENT, ROLES.COMPANY] } } },
      {
        $facet: {
          students: [{ $match: { role: ROLES.STUDENT, createdAt: { $gte: since } } }, { $count: 'n' }],
          companies: [{ $match: { role: ROLES.COMPANY } }, { $group: { _id: '$status', n: { $sum: 1 } } }],
          signups: [
            { $match: { createdAt: { $gte: since } } },
            { $group: { _id: { at: { $dateTrunc: { date: '$createdAt', unit } }, role: '$role' }, n: { $sum: 1 } } },
          ],
        },
      },
    ]),
    Listing.countDocuments({ status: POSTING_STATUS.OPEN }),
    Listing.countDocuments({ postedAt: { $gte: since } }),
    Application.aggregate([{ $match: { appliedAt: { $gte: since } } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
  ])

  const companyCount = (status) => accounts.companies.find((g) => g._id === status)?.n ?? 0
  const appCount = new Map(appGroups.map((g) => [g._id, g.n]))
  res.json({
    range,
    students: accounts.students[0]?.n ?? 0,
    verifiedCompanies: companyCount(ACCOUNT_STATUS.ACTIVE),
    pendingCompanies: companyCount(ACCOUNT_STATUS.PENDING),
    activePostings,
    newPostings,
    applications: appGroups.reduce((sum, g) => sum + g.n, 0),
    byStatus: Object.values(APP_STATUS).map((status) => ({ status, value: appCount.get(status) ?? 0 })),
    signups: signupSeries(accounts.signups, days ? since : null, today, days ? DAY : 7 * DAY),
  })
}

// one point per day / week from the range start (or the first sign-up week) to today, empty ones included
function signupSeries(groups, first, today, step) {
  const counts = new Map()
  for (const { _id, n } of groups) counts.set(`${_id.at.getTime()}:${_id.role}`, n)
  const start = first?.getTime() ?? Math.min(today.getTime() - today.getUTCDay() * DAY, ...groups.map((g) => g._id.at.getTime()))

  const series = []
  for (let t = start; t <= today.getTime(); t += step) {
    series.push({
      date: new Date(t),
      students: counts.get(`${t}:${ROLES.STUDENT}`) ?? 0,
      companies: counts.get(`${t}:${ROLES.COMPANY}`) ?? 0,
    })
  }
  return series
}
