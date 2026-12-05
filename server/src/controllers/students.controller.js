import Account from '../models/Account.js'
import Application from '../models/Application.js'
import Listing from '../models/Listing.js'
import Student from '../models/Student.js'
import { recommendListings } from '../services/match.js'
import { APP_STATUS, POSTING_STATUS, ROLES, RULES } from '../utils/constants.js'
import { badRequest, notFound } from '../utils/HttpError.js'
import { COMPANY_CARD_FIELDS } from './listings.controller.js'

// GET /api/students/me (FR-S1)
export async function getMe(req, res) {
  res.json(await Student.findById(req.user._id))
}

// PATCH /api/students/me (FR-S1) - a name change is copied to the account too
export async function updateMe(req, res) {
  const student = await Student.findById(req.user._id)
  student.set(req.body)
  // checked here because either field may change alone
  if (student.gpa != null && student.gpa > student.gpaScale) {
    const message = `GPA must be between 0 and ${student.gpaScale}.`
    throw badRequest('Some fields are not valid.', [{ field: 'gpa', message }])
  }
  await student.save()
  if (req.body.name) await Account.updateOne({ _id: req.user._id }, { name: req.body.name })
  res.json(student)
}

// PUT /api/students/me/resume (FR-S1) - PDF data URL, max 5 MB; replaces the old one
export async function uploadResume(req, res) {
  const student = await Student.findByIdAndUpdate(
    req.user._id,
    { resume: { fileName: req.body.fileName, dataUrl: req.body.dataUrl, uploadedAt: new Date() } },
    { returnDocument: 'after' },
  )
  res.json(student)
}

// DELETE /api/students/me/resume
export async function deleteResume(req, res) {
  res.json(await Student.findByIdAndUpdate(req.user._id, { resume: null }, { returnDocument: 'after' }))
}

// GET /api/students/:id/resume - the PDF itself, for the student, an admin, or a company the student applied to
export async function downloadResume(req, res) {
  const { id } = req.params
  const { role, _id } = req.user
  let allowed = role === ROLES.ADMIN || (role === ROLES.STUDENT && _id.equals(id))
  if (role === ROLES.COMPANY) {
    const listingIds = await Listing.distinct('_id', { companyId: _id })
    // only while the student still has a live application with this company
    allowed = Boolean(
      await Application.exists({
        studentId: id,
        listingId: { $in: listingIds },
        status: { $ne: APP_STATUS.WITHDRAWN },
        archived: { $ne: true },
      }),
    )
  }
  const student = allowed && (await Student.findById(id).select('+resume.dataUrl').lean())
  const match = student?.resume?.dataUrl?.match(/^data:application\/pdf;base64,(.+)$/)
  if (!match) throw notFound('Resume')

  // filename* keeps Arabic and other non-ASCII names working
  res
    .type('application/pdf')
    .set('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(student.resume.fileName)}`)
    .send(Buffer.from(match[1], 'base64'))
}

// GET /api/students/me/recommendations (FR-S3, FR-AI2) - labels only, never the score
export async function getRecommendations(req, res) {
  const student = await Student.findById(req.user._id).lean()
  if (!student.resume) return res.json({ data: [] })

  const applied = await Application.distinct('listingId', { studentId: student._id })
  const open = await Listing.find({ status: POSTING_STATUS.OPEN, deadline: { $gt: new Date() }, _id: { $nin: applied } })
    .select('majors skills city trainingType academicLevels')
    .lean()
  const top = recommendListings(student, open, RULES.MAX_RECOMMENDATIONS)
  // score on the slim rows above, then load only the winners in full
  const full = await Listing.find({ _id: { $in: top.map((r) => r.listing._id) } }).populate('company', COMPANY_CARD_FIELDS)
  const byId = new Map(full.map((l) => [l.id, l]))
  res.json({ data: top.map((r) => ({ listing: byId.get(String(r.listing._id)), label: r.label })) })
}
