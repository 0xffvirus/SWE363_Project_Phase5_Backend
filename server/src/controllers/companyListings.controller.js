import Application from '../models/Application.js'
import Company from '../models/Company.js'
import Listing from '../models/Listing.js'
import Student from '../models/Student.js'
import { closePosting } from '../services/applications.js'
import { APP_STATUS, LISTING_SOURCE, POSTING_STATUS } from '../utils/constants.js'
import { badRequest, conflict, notFound } from '../utils/HttpError.js'
import { deadlineIssues } from '../validators/company.validators.js'
import { APPLICANT_FIELDS } from './companies.controller.js'

// a posting of the logged-in company; another company's posting is a 404, not a 403
export async function ownListing(req) {
  const listing = await Listing.findOne({ _id: req.params.id, companyId: req.user._id })
  if (!listing) throw notFound('Listing')
  return listing
}

function checkDates(dates, options) {
  const details = deadlineIssues(dates, options)
  if (details.length) throw badRequest('Some fields are not valid.', details)
}

// POST /api/listings (FR-C2)
export async function createListing(req, res) {
  const company = await Company.findById(req.user._id).select('name').lean()
  const body = { ...req.body, ...(req.body.paid === false ? { stipend: null } : {}) }
  const listing = await Listing.create({
    ...body,
    source: LISTING_SOURCE.INTERNAL,
    companyId: req.user._id,
    companyName: company?.name ?? req.user.name,
    status: POSTING_STATUS.OPEN,
    postedAt: new Date(),
  })
  res.status(201).json(listing)
}

// PATCH /api/listings/:id (FR-C3) - screening questions are kept once someone has applied
export async function updateListing(req, res) {
  const listing = await ownListing(req)
  const body = { ...req.body }
  if (body.paid === false) body.stipend = null
  if (body.screeningQuestions && (await Application.exists({ listingId: listing._id }))) delete body.screeningQuestions
  if (body.deadline || body.startDate) {
    checkDates(
      { deadline: body.deadline ?? listing.deadline, startDate: body.startDate ?? listing.startDate },
      { checkFuture: Boolean(body.deadline) },
    )
  }
  listing.set(body)
  await listing.save()
  res.json(listing)
}

// POST /api/listings/:id/close (FR-C4, FR-SYS3) - Applied applicants move to Under Review
export async function closeListing(req, res) {
  const listing = await ownListing(req)
  if (listing.status !== POSTING_STATUS.OPEN) throw conflict('Only an open posting can be closed.')
  const closed = await closePosting(listing._id, 'Closed by company')
  if (!closed) throw conflict('Only an open posting can be closed.') // closed by the deadline job a moment ago
  res.json(closed)
}

// POST /api/listings/:id/reopen (FR-C4) { deadline } - applicants keep their statuses
export async function reopenListing(req, res) {
  const listing = await ownListing(req)
  if (listing.status !== POSTING_STATUS.CLOSED) throw conflict('Only a closed posting can be reopened.')
  checkDates({ deadline: req.body.deadline, startDate: listing.startDate })
  listing.set({ status: POSTING_STATUS.OPEN, deadline: req.body.deadline })
  await listing.save()
  res.json(listing)
}

const gpa4 = (s) => (s?.gpa == null ? -1 : s.gpaScale === 5 ? (s.gpa / 5) * 4 : s.gpa)
const SORTS = {
  date: (a, b) => b.appliedAt - a.appliedAt,
  name: (a, b) => (a.student?.name ?? '').localeCompare(b.student?.name ?? ''),
  gpa: (a, b) => gpa4(b.student) - gpa4(a.student),
}

// GET /api/listings/:id/applications (FR-C5) - every applicant of one posting (suspended students hidden)
export async function listApplicants(req, res) {
  const listing = await ownListing(req)
  const filter = { listingId: listing._id, archived: { $ne: true } }
  if (req.query.status) filter.status = req.query.status
  // shortcut: sorts in memory, fine for one posting's applicants; move to an aggregation if postings get thousands
  const data = await Application.find(filter).populate('student', APPLICANT_FIELDS)
  res.json({ data: data.sort(SORTS[req.query.sort]) })
}

async function ownApplication(req) {
  const listing = await ownListing(req)
  const application = await Application.findOne({ _id: req.params.applicationId, listingId: listing._id, archived: { $ne: true } })
  if (!application) throw notFound('Application')
  return { listing, application }
}

// GET /api/listings/:id/applications/:applicationId (FR-C6) - viewing never changes the status
export async function getApplicant(req, res) {
  const { listing, application } = await ownApplication(req)
  const student = await Student.findById(application.studentId)
  const answers = application.answers ?? new Map()
  res.json({
    ...application.toJSON(),
    student,
    listing: { id: listing.id, title: listing.title, status: listing.status },
    questions: listing.screeningQuestions.map((q) => ({ ...q.toJSON(), answer: answers.get(q.id) ?? null })),
  })
}

// GET /api/listings/:id/applications/:applicationId/resume (FR-C6) - the PDF data URL for the viewer
export async function getApplicantResume(req, res) {
  const { application } = await ownApplication(req)
  if (application.status === APP_STATUS.WITHDRAWN) throw notFound('Resume') // the student took their application back
  const student = await Student.findById(application.studentId).select('+resume.dataUrl').lean()
  if (!student?.resume) throw notFound('Resume')
  res.json({ fileName: student.resume.fileName, dataUrl: student.resume.dataUrl ?? null })
}
