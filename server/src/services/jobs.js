/*
  Phase 3 "automatic system actions", run on the server every hour (and once at start-up).
  FR-SYS1  auto-close internal postings past their deadline
  FR-SYS2  deadline reminder 2 days before a saved listing closes
  FR-SYS3  Applied -> Under Review when a posting closes (inside closePosting)
*/
import Application from '../models/Application.js'
import Listing from '../models/Listing.js'
import SavedListing from '../models/SavedListing.js'
import { APP_STATUS, LISTING_SOURCE, POSTING_STATUS, RULES } from '../utils/constants.js'
import { closePosting } from './applications.js'
import { notify } from './notify.js'

const DAY = 24 * 60 * 60 * 1000

export async function closeExpiredPostings(now = new Date()) {
  const expired = await Listing.find({
    source: LISTING_SOURCE.INTERNAL,
    status: POSTING_STATUS.OPEN,
    deadline: { $lt: now },
  }).select('_id').lean()
  for (const { _id } of expired) await closePosting(_id, 'Deadline passed')
  return expired.length
}

export async function sendDeadlineReminders(now = new Date()) {
  const soon = new Date(now.getTime() + RULES.REMINDER_DAYS_BEFORE * DAY)
  const listings = await Listing.find({ status: POSTING_STATUS.OPEN, deadline: { $gte: now, $lte: soon } })
    .select('title companyName deadline')
    .lean()
  if (!listings.length) return 0

  const byId = new Map(listings.map((l) => [String(l._id), l]))
  const saved = await SavedListing.find({ reminder: true, listingId: { $in: [...byId.keys()] } }).lean()
  if (!saved.length) return 0
  const applications = await Application.find({
    listingId: { $in: saved.map((s) => s.listingId) },
    studentId: { $in: saved.map((s) => s.studentId) },
    status: { $ne: APP_STATUS.WITHDRAWN },
  })
    .select('listingId studentId')
    .lean()
  const applied = new Set(applications.map((a) => `${a.listingId}:${a.studentId}`))

  const notes = []
  const marks = []
  for (const s of saved) {
    const listing = byId.get(String(s.listingId))
    // one reminder per deadline (the company may move the deadline later)
    if (s.reminderSentFor && s.reminderSentFor.getTime() === listing.deadline.getTime()) continue
    if (applied.has(`${s.listingId}:${s.studentId}`)) continue

    const days = Math.max(0, Math.ceil((listing.deadline - now) / DAY))
    notes.push({
      userId: s.studentId,
      type: 'reminder',
      title: 'Application deadline reminder',
      message: `${listing.title} at ${listing.companyName} closes in ${days} day${days === 1 ? '' : 's'}.`,
      link: `/listings/${listing._id}`,
    })
    marks.push({ updateOne: { filter: { _id: s._id }, update: { reminderSentFor: listing.deadline } } })
  }
  if (notes.length) await Promise.all([notify(notes), SavedListing.bulkWrite(marks)])
  return notes.length
}

export async function runSystemJobs(now = new Date()) {
  const closed = await closeExpiredPostings(now)
  const reminders = await sendDeadlineReminders(now)
  return { closed, reminders }
}

export function startSystemJobs(intervalMs = 60 * 60 * 1000) {
  const run = () => runSystemJobs().catch((err) => console.error('System jobs failed:', err))
  run()
  return setInterval(run, intervalMs).unref()
}
