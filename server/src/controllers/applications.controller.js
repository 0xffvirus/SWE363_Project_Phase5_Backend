import Application from '../models/Application.js'
import Listing from '../models/Listing.js'
import Student from '../models/Student.js'
import { setApplicationStatus } from '../services/applications.js'
import { notify } from '../services/notify.js'
import { APP_STATUS, LISTING_SOURCE, POSTING_STATUS } from '../utils/constants.js'
import { badRequest, conflict, notFound } from '../utils/HttpError.js'

const WITHDRAWABLE = [APP_STATUS.APPLIED, APP_STATUS.UNDER_REVIEW, APP_STATUS.SHORT_LISTED]
const WITH_LISTING = { path: 'listing', populate: { path: 'company', select: 'name' } }

const findMine = (req) => Application.findOne({ _id: req.params.id, studentId: req.user._id })

// the profile fields a company needs to review an application (same list as ApplyPage)
const PROFILE_REQUIRED = [
  ['university', 'university'],
  ['major', 'major'],
  ['graduationDate', 'expected graduation'],
  ['resume', 'resume'],
]

// screening answers: unknown ids rejected, required ones answered, yes/no ones 'Yes' or 'No'; empty answers dropped
function checkAnswers(questions, answers) {
  const byId = new Map(questions.map((q) => [q.id, q]))
  const details = []
  for (const id of Object.keys(answers)) {
    if (!byId.has(id)) details.push({ field: `answers.${id}`, message: 'Unknown question.' })
  }
  for (const q of questions) {
    const answer = answers[q.id] ?? ''
    if (q.required && !answer) details.push({ field: `answers.${q.id}`, message: 'This question is required.' })
    else if (answer && q.type === 'yesno' && !['Yes', 'No'].includes(answer)) {
      details.push({ field: `answers.${q.id}`, message: 'Answer Yes or No.' })
    }
  }
  if (details.length) throw badRequest('Please answer the screening questions.', details)
  return Object.fromEntries(Object.entries(answers).filter(([, v]) => v))
}

// POST /api/applications (FR-S4) - checks in the same order as ApplyPage
export async function apply(req, res) {
  const { listingId, answers } = req.body
  const studentId = req.user._id
  const listing = await Listing.findOne({ _id: listingId, status: { $ne: POSTING_STATUS.REMOVED } })
  if (!listing) throw notFound('Listing')
  if (listing.source === LISTING_SOURCE.EXTERNAL) {
    throw badRequest('This listing was imported from another site. Apply on the original website, then add it to your tracker.')
  }
  if (await Application.exists({ listingId, studentId })) throw conflict('You already applied to this posting.')
  if (listing.status !== POSTING_STATUS.OPEN || listing.deadline <= new Date()) {
    throw conflict('This posting is no longer accepting applications.')
  }

  const student = await Student.findById(studentId).lean()
  const missing = PROFILE_REQUIRED.filter(([field]) => !student[field])
  if (missing.length) {
    throw badRequest(
      `Complete your profile before applying. Add your ${missing.map(([, label]) => label).join(', ')}.`,
      missing.map(([field, label]) => ({ field, message: `Add your ${label}.` })),
    )
  }

  const application = await Application.create({
    listingId,
    studentId,
    answers: checkAnswers(listing.screeningQuestions, answers),
    history: [{ status: APP_STATUS.APPLIED }],
  })
  // the posting may have closed while we were checking; closePosting would then have missed this application
  if (!(await Listing.exists({ _id: listingId, status: POSTING_STATUS.OPEN }))) {
    await setApplicationStatus([application._id], APP_STATUS.UNDER_REVIEW, 'Posting closed')
    return res.status(201).json(await Application.findById(application._id))
  }
  res.status(201).json(application)
}

// GET /api/applications?status= (FR-S5) - newest first, with the listing and company name/logo
export async function listMine(req, res) {
  const filter = { studentId: req.user._id }
  if (req.query.status) filter.status = req.query.status
  res.json({ data: await Application.find(filter).sort({ appliedAt: -1 }).populate(WITH_LISTING) })
}

// GET /api/applications/:id (FR-S5)
export async function getMine(req, res) {
  const application = await findMine(req).populate(WITH_LISTING)
  if (!application) throw notFound('Application')
  res.json(application)
}

// POST /api/applications/:id/withdraw (FR-S8) - only while the company hasn't decided; can't re-apply afterwards
export async function withdraw(req, res) {
  const application = await findMine(req)
  if (!application) throw notFound('Application')
  if (!WITHDRAWABLE.includes(application.status)) throw conflict(`An application that is ${application.status} can't be withdrawn.`)

  await setApplicationStatus([application._id], APP_STATUS.WITHDRAWN, 'Withdrawn by student', { notify: false })
  res.json(await findMine(req).populate(WITH_LISTING))
}

// POST /api/applications/:id/decline (FR-S8) - turn down an accepted offer; the company is told
export async function declineOffer(req, res) {
  const application = await findMine(req).populate('listing', 'title companyId')
  if (!application) throw notFound('Application')
  if (application.status !== APP_STATUS.ACCEPTED) throw conflict('Only an accepted offer can be declined.')

  await setApplicationStatus([application._id], APP_STATUS.WITHDRAWN, 'Offer declined', { notify: false })
  const { listing } = application
  if (listing?.companyId) {
    await notify({
      userId: listing.companyId,
      type: 'status',
      title: 'Offer declined',
      message: `${req.user.name} declined the offer for ${listing.title}.`,
      link: `/company/postings/${listing.id}/applicants`,
    })
  }
  res.json(await findMine(req).populate(WITH_LISTING))
}
