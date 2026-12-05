import Listing from '../models/Listing.js'
import SavedListing from '../models/SavedListing.js'
import { POSTING_STATUS } from '../utils/constants.js'
import { notFound } from '../utils/HttpError.js'
import { COMPANY_CARD_FIELDS } from './listings.controller.js'

const WITH_LISTING = { path: 'listing', populate: { path: 'company', select: COMPANY_CARD_FIELDS } }
const mine = (req) => ({ studentId: req.user._id, listingId: req.params.listingId })

// GET /api/saved (FR-S7) - newest first, with the listing and its company
export async function listSaved(req, res) {
  res.json({ data: await SavedListing.find({ studentId: req.user._id }).sort({ savedAt: -1 }).populate(WITH_LISTING) })
}

// PUT /api/saved/:listingId { reminder? } (FR-S7) - idempotent; the reminder is on by default
export async function save(req, res) {
  if (!(await Listing.exists({ _id: req.params.listingId, status: { $ne: POSTING_STATUS.REMOVED } }))) throw notFound('Listing')
  const update = req.body.reminder === undefined ? {} : { reminder: req.body.reminder }
  const saved = await SavedListing.findOneAndUpdate(mine(req), update, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true })
  res.json(await saved.populate(WITH_LISTING))
}

// PATCH /api/saved/:listingId { reminder } (FR-S7) - turn the 2-day deadline reminder on or off
export async function setReminder(req, res) {
  const saved = await SavedListing.findOneAndUpdate(mine(req), { reminder: req.body.reminder }, { returnDocument: 'after' })
  if (!saved) throw notFound('Saved listing')
  res.json(saved)
}

// DELETE /api/saved/:listingId (FR-S7)
export async function unsave(req, res) {
  const { deletedCount } = await SavedListing.deleteOne(mine(req))
  if (!deletedCount) throw notFound('Saved listing')
  res.status(204).end()
}
