/*
  Business rules shared by students, companies, admins and the system jobs.
  Same behaviour as the front-end prototype (src/store/actions.js).
*/
import Application from '../models/Application.js'
import Listing from '../models/Listing.js'
import Student from '../models/Student.js'
import { APP_STATUS, POSTING_STATUS } from '../utils/constants.js'
import { notify } from './notify.js'

/**
 * Change the status of one or more applications (FR-C5, FR-S8, FR-S10).
 * - adds a line to each application's history
 * - Withdrawn applications never change, unless the new status is Withdrawn itself
 * - notifies each student who has status updates switched on
 * Returns the ids that actually changed.
 */
export async function setApplicationStatus(applicationIds, status, note = '', { notify: sendNotes = true } = {}) {
  const filter = { _id: { $in: applicationIds }, status: { $ne: status } }
  if (status !== APP_STATUS.WITHDRAWN) filter.status.$nin = [APP_STATUS.WITHDRAWN]
  const apps = await Application.find(filter).select('_id studentId listingId').lean()
  if (!apps.length) return []

  const ids = apps.map((a) => a._id)
  await Application.updateMany(
    { _id: { $in: ids } },
    { $set: { status }, $push: { history: { status, at: new Date(), note } } },
  )

  if (sendNotes) {
    const [students, listings] = await Promise.all([
      Student.find({ _id: { $in: apps.map((a) => a.studentId) }, notifyStatusUpdates: { $ne: false } }).select('_id').lean(),
      Listing.find({ _id: { $in: apps.map((a) => a.listingId) } }).select('title companyName').lean(),
    ])
    const wantsNotes = new Set(students.map((s) => String(s._id)))
    const listingById = new Map(listings.map((l) => [String(l._id), l]))
    const notes = apps
      .filter((a) => wantsNotes.has(String(a.studentId)))
      .map((a) => {
        const listing = listingById.get(String(a.listingId))
        return {
          userId: a.studentId,
          type: 'status',
          title: status === APP_STATUS.SHORT_LISTED ? 'You were short-listed' : 'Application status updated',
          message: `${listing?.companyName || 'The company'} moved your ${listing?.title ?? ''} application to ${status}.`,
          link: '/student/applications',
        }
      })
    if (notes.length) await notify(notes)
  }
  return ids
}

/**
 * Close a posting (by the company or automatically at the deadline).
 * FR-SYS3: every Applied application moves to Under Review and the company is told how many.
 * Returns the updated listing, or null if it was not open.
 */
export async function closePosting(listingId, reason = 'Posting closed') {
  const listing = await Listing.findOneAndUpdate(
    { _id: listingId, status: POSTING_STATUS.OPEN },
    { status: POSTING_STATUS.CLOSED },
    { returnDocument: 'after' },
  )
  if (!listing) return null

  const applied = await Application.find({ listingId, status: APP_STATUS.APPLIED }).select('_id').lean()
  await setApplicationStatus(applied.map((a) => a._id), APP_STATUS.UNDER_REVIEW, reason)

  if (listing.companyId) {
    const n = applied.length
    await notify({
      userId: listing.companyId,
      type: 'system',
      title: 'Posting closed',
      message: `${listing.title} closed. ${n} applicant${n === 1 ? '' : 's'} moved to Under Review.`,
      link: `/company/postings/${listing.id}/applicants`,
    })
  }
  return listing
}

// keeps the copied company name on listings in sync after a company renames itself
export function syncCompanyName(companyId, name) {
  return Listing.updateMany({ companyId }, { companyName: name })
}
