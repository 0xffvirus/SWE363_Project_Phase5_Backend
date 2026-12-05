import ImportedListing from '../../models/ImportedListing.js'
import Listing from '../../models/Listing.js'
import { audit } from '../../services/audit.js'
import { LISTING_SOURCE, POSTING_STATUS } from '../../utils/constants.js'
import { badRequest, conflict, notFound } from '../../utils/HttpError.js'
import { missingOrConflict } from './helpers.js'

const COMPARE_FIELDS = 'title companyName city trainingType durationWeeks deadline status summary'
const notNew = () => conflict('This imported listing was already published or rejected.')

// GET /api/admin/imported-listings?status=new|published|rejected|all&sort=newest|oldest (FR-AD4)
// duplicateOf comes populated with the published listing it may duplicate (CompareModal), or null if it is gone
export async function listImports(req, res) {
  const { status, sort } = req.query
  const filter = status === 'all' ? {} : { status }
  const [data, groups] = await Promise.all([
    ImportedListing.find(filter)
      .sort({ importedAt: sort === 'newest' ? -1 : 1 })
      .populate('duplicateOf', COMPARE_FIELDS),
    ImportedListing.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
  ])
  const counts = { new: 0, published: 0, rejected: 0 }
  for (const g of groups) counts[g._id] = g.n
  res.json({ data, counts })
}

// PATCH /api/admin/imported-listings/:id (FR-AD4) - fix details before publishing (ImportEditModal)
export async function editImport(req, res) {
  const item = await ImportedListing.findOneAndUpdate({ _id: req.params.id, status: 'new' }, req.body, {
    returnDocument: 'after',
    runValidators: true,
  })
  if (!item) await missingOrConflict(ImportedListing, { _id: req.params.id }, 'Imported listing', notNew())
  await audit(req.user, 'Imported listing edited', item.title)
  res.json(item)
}

const REQUIRED = { title: 'Title', companyName: 'Company', city: 'City', trainingType: 'Training type', externalUrl: 'Link', deadline: 'Deadline' }

// what the front-end checks before publishing, plus a future deadline (Listing needs one, search hides past ones)
function publishErrors(item) {
  const details = Object.entries(REQUIRED)
    .filter(([key]) => !String(item[key] ?? '').trim())
    .map(([field, label]) => ({ field, message: `${label} is required before publishing.` }))
  if (item.deadline && item.deadline <= new Date()) {
    details.push({ field: 'deadline', message: 'The deadline has passed. Set a future deadline before publishing.' })
  }
  return details
}

// POST /api/admin/imported-listings/:id/publish { replaceDuplicate? } (FR-AD4)
// replaceDuplicate = "keep imported" in CompareModal: the older listing it duplicates is removed
export async function publishImport(req, res) {
  const item = await ImportedListing.findById(req.params.id)
  if (!item) throw notFound('Imported listing')
  if (item.status !== 'new') throw notNew()
  const details = publishErrors(item)
  if (details.length) throw badRequest('Fill in the missing details before publishing.', details)

  // claim the import first so two clicks at once can't publish it twice
  const claimed = await ImportedListing.updateOne({ _id: item._id, status: 'new' }, { status: 'published' })
  if (!claimed.modifiedCount) throw notNew()

  const listing = await Listing.create({
    source: LISTING_SOURCE.EXTERNAL,
    companyName: item.companyName,
    externalUrl: item.externalUrl,
    title: item.title,
    description: 'This listing was imported from an external job board. Apply on the original website.',
    trainingType: item.trainingType,
    majors: item.majors,
    city: item.city,
    workMode: 'On-site',
    durationWeeks: 12,
    startDate: item.startDate,
    deadline: item.deadline,
    paid: true,
  }).catch(async (err) => {
    await ImportedListing.updateOne({ _id: item._id }, { status: 'new' })
    throw err
  })
  item.status = 'published'
  item.publishedListingId = listing._id
  await item.save()

  const replace = req.body.replaceDuplicate && item.duplicateOf
  if (replace) {
    await Listing.updateOne(
      { _id: item.duplicateOf, status: { $ne: POSTING_STATUS.REMOVED } },
      { status: POSTING_STATUS.REMOVED, removedReason: 'Duplicate listing' },
    )
    await audit(req.user, 'Duplicate resolved', `Kept imported "${item.title}", removed the older listing`)
  } else {
    await audit(req.user, 'Imported listing published', `${item.title} (${item.companyName})`)
  }
  res.status(201).json({ imported: item, listing })
}

// POST /api/admin/imported-listings/:id/reject (FR-AD4) - also "keep existing" in CompareModal
export async function rejectImport(req, res) {
  const item = await ImportedListing.findOneAndUpdate({ _id: req.params.id, status: 'new' }, { status: 'rejected' }, { returnDocument: 'after' })
  if (!item) await missingOrConflict(ImportedListing, { _id: req.params.id }, 'Imported listing', notNew())
  await audit(req.user, 'Imported listing rejected', item.title)
  res.json(item)
}
