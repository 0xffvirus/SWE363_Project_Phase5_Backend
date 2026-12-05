/*
  Shortlist workspace (FR-C7..FR-C10, FR-AI3): tables, approve, export, finalize and the assistant chat.
  Same rules as src/features/company/shortlist/* in the front-end.
*/
import mongoose from 'mongoose'
import Application from '../models/Application.js'
import AssistantChat from '../models/AssistantChat.js'
import Listing from '../models/Listing.js'
import ShortlistTable from '../models/ShortlistTable.js'
import { setApplicationStatus } from '../services/applications.js'
import { audit } from '../services/audit.js'
import { APP_STATUS, POSTING_STATUS, RULES } from '../utils/constants.js'
import { HttpError, badRequest, conflict, notFound } from '../utils/HttpError.js'
import { ownListing } from './companyListings.controller.js'

const HOUR = 60 * 60 * 1000
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

// tables and the assistant work only while the posting is closed and the shortlist not approved yet
async function workspaceListing(req) {
  const listing = await ownListing(req)
  if (listing.status !== POSTING_STATUS.CLOSED) throw conflict('Applicants can be shortlisted after the posting closes.')
  if (listing.shortlistApprovedAt) throw conflict('The shortlist is already approved. Tables are read-only.')
  return listing
}

async function ownTable(listing, tableId) {
  const table = await ShortlistTable.findOne({ _id: tableId, listingId: listing._id })
  if (!table) throw notFound('Table')
  return table
}

const nameTaken = (listingId, name, ignoreId) =>
  ShortlistTable.exists({
    listingId,
    _id: { $ne: ignoreId },
    name: { $regex: `^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' },
  })

async function checkName(listingId, name, ignoreId = null) {
  if (await nameTaken(listingId, name, ignoreId)) {
    const message = 'A table with this name already exists for this posting.'
    throw conflict(message, [{ field: 'name', message }])
  }
}

// newly added ids must be applications of this posting that are not withdrawn
async function checkApplicationIds(listingId, ids) {
  const unique = [...new Set(ids)]
  if (!unique.length) return
  const found = await Application.countDocuments({ _id: { $in: unique }, listingId, status: { $ne: APP_STATUS.WITHDRAWN } })
  if (found !== unique.length) {
    throw badRequest('Some fields are not valid.', [
      { field: 'applicationIds', message: 'Only applicants of this posting who have not withdrawn can be added.' },
    ])
  }
}

// GET /api/listings/:id/shortlist-tables (FR-C7)
export async function listTables(req, res) {
  const listing = await ownListing(req)
  res.json({ data: await ShortlistTable.find({ listingId: listing._id }).sort({ createdAt: 1 }) })
}

// POST /api/listings/:id/shortlist-tables (FR-C7) { name, applicationIds?, createdBy? }
export async function createTable(req, res) {
  const listing = await workspaceListing(req)
  const { name, createdBy } = req.body
  const applicationIds = [...new Set(req.body.applicationIds)]
  if ((await ShortlistTable.countDocuments({ listingId: listing._id })) >= RULES.MAX_TABLES_PER_POSTING) {
    throw conflict(`You can have up to ${RULES.MAX_TABLES_PER_POSTING} tables for one posting.`)
  }
  await checkName(listing._id, name)
  await checkApplicationIds(listing._id, applicationIds)
  const table = await ShortlistTable.create({ listingId: listing._id, name, applicationIds, createdBy, columns: ['major'], sortBy: null })
  res.status(201).json(table)
}

// PATCH /api/listings/:id/shortlist-tables/:tableId (FR-C7) rename, rows (in order), columns, sortBy
export async function updateTable(req, res) {
  const listing = await workspaceListing(req)
  const table = await ownTable(listing, req.params.tableId)
  const body = { ...req.body }
  if (body.name) await checkName(listing._id, body.name, table._id)
  if (body.applicationIds) {
    body.applicationIds = [...new Set(body.applicationIds)]
    const current = new Set(table.applicationIds.map(String))
    // rows already in the table may have withdrawn since; only new rows are checked
    await checkApplicationIds(listing._id, body.applicationIds.filter((id) => !current.has(id)))
  }
  table.set(body)
  await table.save()
  res.json(table)
}

// DELETE /api/listings/:id/shortlist-tables/:tableId (FR-C7) - the applicants stay in the posting
export async function deleteTable(req, res) {
  const listing = await workspaceListing(req)
  const table = await ownTable(listing, req.params.tableId)
  await table.deleteOne()
  res.status(204).end()
}

// POST /api/listings/:id/shortlist/approve (FR-C8) { tableId }
// Under Review members -> Short-Listed, every other Under Review applicant -> Rejected. Once per posting.
export async function approveShortlist(req, res) {
  const listing = await workspaceListing(req)
  req.params.tableId = req.body.tableId
  const table = await ownTable(listing, req.params.tableId)

  const underReview = await Application.find({ listingId: listing._id, status: APP_STATUS.UNDER_REVIEW }).select('_id').lean()
  const members = new Set(table.applicationIds.map(String))
  const shortlisted = underReview.filter((a) => members.has(String(a._id))).map((a) => a._id)
  const others = underReview.filter((a) => !members.has(String(a._id))).map((a) => a._id)
  if (!shortlisted.length) throw badRequest('This table has no Under Review applicants.')

  // claim first so two clicks can't approve twice
  const approved = await Listing.findOneAndUpdate(
    { _id: listing._id, shortlistApprovedAt: null },
    { shortlistApprovedAt: new Date() },
    { returnDocument: 'after' },
  )
  if (!approved) throw conflict('The shortlist is already approved.')

  await setApplicationStatus(shortlisted, APP_STATUS.SHORT_LISTED, 'Added to the shortlist')
  await setApplicationStatus(others, APP_STATUS.REJECTED, 'Not short-listed')
  table.isShortlist = true
  await table.save()
  await audit(req.user, 'Shortlist approved', `${listing.title} - ${shortlisted.length} short-listed`)
  res.json({ listing: approved, table, shortlisted: shortlisted.length, rejected: others.length })
}

const requireApproved = (listing) => {
  if (!listing.shortlistApprovedAt) throw conflict('Export and finalize are available after you approve a shortlist.')
}

const COLUMN_LABELS = {
  name: 'Name',
  university: 'University',
  major: 'Major',
  gpa: 'GPA',
  graduation: 'Graduation date',
  skills: 'Skills',
  email: 'Email',
  resume: 'Resume link',
}

const cell = {
  name: (s) => s.name,
  university: (s) => s.university,
  major: (s) => s.major,
  gpa: (s) => (s.gpa == null ? '' : `${s.gpa} / ${s.gpaScale ?? 4}`),
  graduation: (s) => s.graduationDate?.toISOString().slice(0, 10) ?? '',
  skills: (s) => (s.skills ?? []).join('; '),
  email: (s) => s.email,
  resume: (s) => (s.resume ? 'Uploaded on InternConnect' : ''),
}

const escapeCsv = (value) => {
  let text = String(value ?? '')
  // a cell starting with = + - @ runs as a formula in Excel; the leading ' makes it plain text
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

// GET /api/listings/:id/shortlist/export?format=csv&columns=name,email (FR-C9)
// everyone who reached the shortlist (still Short-Listed, or Accepted / Rejected / Withdrawn after it)
export async function exportShortlist(req, res) {
  const listing = await ownListing(req)
  requireApproved(listing)
  const { columns } = req.query
  const apps = await Application.find({
    listingId: listing._id,
    archived: { $ne: true },
    $or: [{ status: { $in: [APP_STATUS.SHORT_LISTED, APP_STATUS.ACCEPTED] } }, { 'history.status': APP_STATUS.SHORT_LISTED }],
  }).populate('student', 'name university major gpa gpaScale graduationDate skills email resume.fileName')
  const rows = apps.map((a) => a.student ?? {}).sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''))

  const csv = [
    columns.map((c) => COLUMN_LABELS[c]).join(','),
    ...rows.map((s) => columns.map((c) => escapeCsv(cell[c](s))).join(',')),
  ].join('\n')

  await audit(req.user, 'Shortlist exported', `${listing.title} - CSV, ${plural(rows.length, 'applicant')}`)
  const fileName = `${listing.title} shortlist ${new Date().toISOString().slice(0, 10)}.csv`.replace(/[^\w .-]/g, '')
  res.attachment(fileName).type('text/csv; charset=utf-8').send('﻿' + csv) // BOM so Excel opens Arabic names
}

// POST /api/listings/:id/finalize (FR-C10) { applicationIds } - ticked -> Accepted, rest of the shortlist -> Rejected, once
export async function finalize(req, res) {
  const listing = await ownListing(req)
  requireApproved(listing)
  if (listing.finalizedAt) throw conflict('The applicants of this posting are already finalized.')

  const ticked = [...new Set(req.body.applicationIds)]
  if (ticked.length > listing.openings) {
    throw badRequest(`You have ${listing.openings} openings. Untick some applicants or add openings.`, [
      { field: 'applicationIds', message: `You have ${listing.openings} openings. Untick some applicants or add openings.` },
    ])
  }
  const selectable = await Application.find({ listingId: listing._id, status: APP_STATUS.SHORT_LISTED }).select('_id').lean()
  const selectableIds = new Set(selectable.map((a) => String(a._id)))
  if (!ticked.every((id) => selectableIds.has(id))) {
    throw badRequest('Some fields are not valid.', [{ field: 'applicationIds', message: 'Only Short-Listed applicants of this posting can be accepted.' }])
  }

  const finalized = await Listing.findOneAndUpdate({ _id: listing._id, finalizedAt: null }, { finalizedAt: new Date() }, { returnDocument: 'after' })
  if (!finalized) throw conflict('The applicants of this posting are already finalized.')

  const tickedSet = new Set(ticked)
  const rejected = [...selectableIds].filter((id) => !tickedSet.has(id))
  await setApplicationStatus(ticked, APP_STATUS.ACCEPTED, 'Accepted by the company')
  await setApplicationStatus(rejected, APP_STATUS.REJECTED, 'Not selected after the shortlist')
  await audit(req.user, 'Applicants finalized', `${listing.title} - ${ticked.length} accepted, ${rejected.length} rejected`)
  res.json({ listing: finalized, accepted: ticked.length, rejected: rejected.length })
}

// GET /api/listings/:id/assistant-chat (FR-AI3)
export async function getChat(req, res) {
  const listing = await ownListing(req)
  const chat = await AssistantChat.findOne({ listingId: listing._id })
  res.json(chat ?? { listingId: listing.id, messages: [] })
}

// POST /api/listings/:id/assistant-chat/messages (FR-AI3) - stores one message; the parsing stays in the front-end
export async function addChatMessage(req, res) {
  const listing = await workspaceListing(req)
  if (req.body.from === 'company') {
    const [recent] = await AssistantChat.aggregate([
      { $match: { listingId: listing._id } },
      { $unwind: '$messages' },
      { $match: { 'messages.from': 'company', 'messages.at': { $gt: new Date(Date.now() - HOUR) } } },
      { $count: 'n' },
    ])
    if ((recent?.n ?? 0) >= RULES.CHAT_PER_HOUR) throw new HttpError(429, 'Please wait a few minutes before sending another message.')
  }
  const message = { _id: new mongoose.Types.ObjectId(), ...req.body, at: new Date() }
  const chat = await AssistantChat.findOneAndUpdate(
    { listingId: listing._id },
    { $push: { messages: { $each: [message], $slice: -RULES.CHAT_HISTORY_MAX } } }, // keeps the doc far below 16 MB
    { upsert: true, returnDocument: 'after', runValidators: true },
  )
  res.status(201).json(chat.messages.id(message._id))
}

// PATCH /api/listings/:id/assistant-chat/messages/:messageId/changes/:changeId (FR-AI3) - marks a change as undone
export async function undoChatChange(req, res) {
  const listing = await workspaceListing(req)
  const chat = await AssistantChat.findOne({ listingId: listing._id })
  const change = chat?.messages.id(req.params.messageId)?.changes.find((c) => c.id === req.params.changeId)
  if (!change) throw notFound('Change')
  change.undone = true
  chat.markModified('messages')
  await chat.save()
  res.json(chat.messages.id(req.params.messageId))
}
