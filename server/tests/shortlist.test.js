import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'
import { api, clearDb, createListing, createUser, startDb, stopDb } from './helpers.js'

const { default: Application } = await import('../src/models/Application.js')
const { default: AssistantChat } = await import('../src/models/AssistantChat.js')
const { default: AuditLog } = await import('../src/models/AuditLog.js')
const { default: Listing } = await import('../src/models/Listing.js')
const { default: Notification } = await import('../src/models/Notification.js')
const { default: ShortlistTable } = await import('../src/models/ShortlistTable.js')

before(startDb)
after(stopDb)
beforeEach(clearDb)

// a closed posting with 4 Under Review applicants (A..D) and 1 Withdrawn (W)
async function fixtures(listingFields = {}) {
  const me = await createUser('company')
  const other = await createUser('company')
  const listing = await createListing(me.profile, { status: 'closed', openings: 2, ...listingFields })
  const theirs = await createListing(other.profile, { status: 'closed' })
  const apps = {}
  for (const name of ['A', 'B', 'C', 'D', 'W']) {
    const student = await createUser('student', { profile: { name, email: `${name.toLowerCase()}@uni.sa`, gpa: 3.5 } })
    apps[name] = await Application.create({
      listingId: listing._id,
      studentId: student.account._id,
      status: name === 'W' ? 'Withdrawn' : 'Under Review',
    })
  }
  const student = await createUser('student')
  const theirApp = await Application.create({ listingId: theirs._id, studentId: student.account._id, status: 'Under Review' })
  const url = `/api/listings/${listing.id}`
  return { me, other, listing, theirs, apps, theirApp, url }
}

const statusOf = async (app) => (await Application.findById(app._id)).status

describe('shortlist tables (FR-C7)', () => {
  test('create, list, rename, reorder, set columns and delete', async () => {
    const { me, apps, url } = await fixtures()
    const created = await api
      .post(`${url}/shortlist-tables`)
      .set(me.auth)
      .send({ name: ' Strong ML ', applicationIds: [apps.A.id, apps.B.id, apps.A.id] })
      .expect(201)
    assert.equal(created.body.name, 'Strong ML')
    assert.deepEqual(created.body.applicationIds, [apps.A.id, apps.B.id])
    assert.deepEqual(created.body.columns, ['major'])
    assert.equal(created.body.isShortlist, false)

    const tableUrl = `${url}/shortlist-tables/${created.body.id}`
    const updated = await api
      .patch(tableUrl)
      .set(me.auth)
      .send({ name: 'Top picks', applicationIds: [apps.C.id, apps.B.id, apps.A.id], columns: ['gpa', 'skills'], sortBy: 'gpa' })
      .expect(200)
    assert.equal(updated.body.name, 'Top picks')
    assert.deepEqual(updated.body.applicationIds, [apps.C.id, apps.B.id, apps.A.id])
    assert.deepEqual(updated.body.columns, ['gpa', 'skills'])
    assert.equal(updated.body.sortBy, 'gpa')

    const list = await api.get(`${url}/shortlist-tables`).set(me.auth).expect(200)
    assert.deepEqual(list.body.data.map((t) => t.name), ['Top picks'])

    await api.delete(tableUrl).set(me.auth).expect(204)
    assert.equal(await ShortlistTable.countDocuments(), 0)
    await api.delete(tableUrl).set(me.auth).expect(404)
  })

  test('tables are locked while the posting is open', async () => {
    const { me, listing, url } = await fixtures()
    await Listing.updateOne({ _id: listing._id }, { status: 'open' })
    const res = await api.post(`${url}/shortlist-tables`).set(me.auth).send({ name: 'Early' }).expect(409)
    assert.match(res.body.error.message, /after the posting closes/)
  })

  test('names: required, max 40, unique per posting ignoring case', async () => {
    const { me, url } = await fixtures()
    await api.post(`${url}/shortlist-tables`).set(me.auth).send({ name: '' }).expect(400)
    await api.post(`${url}/shortlist-tables`).set(me.auth).send({ name: 'x'.repeat(41) }).expect(400)
    const first = await api.post(`${url}/shortlist-tables`).set(me.auth).send({ name: 'Backend' }).expect(201)
    const dup = await api.post(`${url}/shortlist-tables`).set(me.auth).send({ name: 'backend' }).expect(409)
    assert.equal(dup.body.error.details[0].field, 'name')
    // renaming to its own name is fine; to another table's name is not
    await api.patch(`${url}/shortlist-tables/${first.body.id}`).set(me.auth).send({ name: 'BACKEND' }).expect(200)
    const second = await api.post(`${url}/shortlist-tables`).set(me.auth).send({ name: 'Frontend' }).expect(201)
    await api.patch(`${url}/shortlist-tables/${second.body.id}`).set(me.auth).send({ name: 'Backend' }).expect(409)
  })

  test('at most 10 tables per posting', async () => {
    const { me, listing, url } = await fixtures()
    await ShortlistTable.insertMany(Array.from({ length: 10 }, (_, i) => ({ listingId: listing._id, name: `T${i}` })))
    const res = await api.post(`${url}/shortlist-tables`).set(me.auth).send({ name: 'Eleventh' }).expect(409)
    assert.match(res.body.error.message, /up to 10 tables/)
  })

  test('only non-withdrawn applicants of this posting can be added', async () => {
    const { me, apps, theirApp, url } = await fixtures()
    await api.post(`${url}/shortlist-tables`).set(me.auth).send({ name: 'T', applicationIds: [apps.W.id] }).expect(400)
    const res = await api.post(`${url}/shortlist-tables`).set(me.auth).send({ name: 'T', applicationIds: [theirApp.id] }).expect(400)
    assert.equal(res.body.error.details[0].field, 'applicationIds')

    // someone already in a table who withdraws later doesn't block other edits
    const table = await api.post(`${url}/shortlist-tables`).set(me.auth).send({ name: 'T', applicationIds: [apps.A.id] }).expect(201)
    await Application.updateOne({ _id: apps.A._id }, { status: 'Withdrawn' })
    await api.patch(`${url}/shortlist-tables/${table.body.id}`).set(me.auth).send({ applicationIds: [apps.A.id, apps.B.id] }).expect(200)
    await api.patch(`${url}/shortlist-tables/${table.body.id}`).set(me.auth).send({ applicationIds: [apps.W.id] }).expect(400)
    await api.patch(`${url}/shortlist-tables/${table.body.id}`).set(me.auth).send({ columns: ['photo'] }).expect(400)
  })

  test("other company's posting or table is a 404; pending companies 403", async () => {
    const { me, other, theirs, url } = await fixtures()
    await api.get(`/api/listings/${theirs.id}/shortlist-tables`).set(me.auth).expect(404)
    const table = await api.post(`${url}/shortlist-tables`).set(me.auth).send({ name: 'Mine' }).expect(201)
    await api.patch(`/api/listings/${theirs.id}/shortlist-tables/${table.body.id}`).set(other.auth).send({ name: 'x' }).expect(404)
    const pending = await createUser('company', { account: { status: 'pending' } })
    await api.get(`${url}/shortlist-tables`).set(pending.auth).expect(403)
    await api.get(`${url}/shortlist-tables`).expect(401)
  })
})

describe('POST /api/listings/:id/shortlist/approve (FR-C8)', () => {
  test('members become Short-Listed, other Under Review applicants Rejected, once', async () => {
    const { me, listing, apps, url } = await fixtures()
    const table = await api.post(`${url}/shortlist-tables`).set(me.auth).send({ name: 'Final', applicationIds: [apps.A.id, apps.B.id] }).expect(201)

    const res = await api.post(`${url}/shortlist/approve`).set(me.auth).send({ tableId: table.body.id }).expect(200)
    assert.equal(res.body.shortlisted, 2)
    assert.equal(res.body.rejected, 2)
    assert.ok(res.body.listing.shortlistApprovedAt)
    assert.equal(res.body.table.isShortlist, true)

    assert.equal(await statusOf(apps.A), 'Short-Listed')
    assert.equal(await statusOf(apps.C), 'Rejected')
    assert.equal(await statusOf(apps.W), 'Withdrawn')
    const history = (await Application.findById(apps.A._id)).history.at(-1)
    assert.equal(history.note, 'Added to the shortlist')
    assert.equal(await Notification.countDocuments({ title: 'You were short-listed' }), 2)
    const log = await AuditLog.findOne({ action: 'Shortlist approved' })
    assert.equal(log.details, `${listing.title} - 2 short-listed`)
    assert.equal(String(log.by), String(me.account._id))

    await api.post(`${url}/shortlist/approve`).set(me.auth).send({ tableId: table.body.id }).expect(409)
    // tables are read-only now
    await api.post(`${url}/shortlist-tables`).set(me.auth).send({ name: 'Late' }).expect(409)
    await api.get(`${url}/shortlist-tables`).set(me.auth).expect(200)
  })

  test('a table without Under Review applicants is refused', async () => {
    const { me, url } = await fixtures()
    const table = await api.post(`${url}/shortlist-tables`).set(me.auth).send({ name: 'Empty' }).expect(201)
    const res = await api.post(`${url}/shortlist/approve`).set(me.auth).send({ tableId: table.body.id }).expect(400)
    assert.equal(res.body.error.message, 'This table has no Under Review applicants.')
  })

  test("another posting's table is a 404, open posting 409", async () => {
    const { me, listing, theirs, url } = await fixtures()
    const foreign = await ShortlistTable.create({ listingId: theirs._id, name: 'Theirs' })
    await api.post(`${url}/shortlist/approve`).set(me.auth).send({ tableId: foreign.id }).expect(404)
    await api.post(`${url}/shortlist/approve`).set(me.auth).send({}).expect(400)
    await Listing.updateOne({ _id: listing._id }, { status: 'open' })
    await api.post(`${url}/shortlist/approve`).set(me.auth).send({ tableId: foreign.id }).expect(409)
  })
})

async function approved() {
  const f = await fixtures()
  const table = await ShortlistTable.create({ listingId: f.listing._id, name: 'Final', applicationIds: [f.apps.A._id, f.apps.B._id, f.apps.C._id] })
  await api.post(`${f.url}/shortlist/approve`).set(f.me.auth).send({ tableId: table.id }).expect(200)
  return f
}

describe('GET /api/listings/:id/shortlist/export (FR-C9)', () => {
  test('CSV of everyone who reached the shortlist with the chosen columns, logged', async () => {
    const { me, apps, url, listing } = await approved()
    await Application.updateOne({ _id: apps.C._id }, { status: 'Withdrawn' }) // withdrew after the shortlist: still exported

    const res = await api.get(`${url}/shortlist/export?columns=name,email,gpa`).set(me.auth).expect(200)
    assert.match(res.headers['content-type'], /text\/csv/)
    assert.match(res.headers['content-disposition'], /attachment; filename=".*shortlist.*\.csv"/)
    assert.deepEqual(res.text.replace('﻿', '').split('\n'), ['Name,Email,GPA', 'A,a@uni.sa,3.5 / 4', 'B,b@uni.sa,3.5 / 4', 'C,c@uni.sa,3.5 / 4'])
    assert.equal((await AuditLog.findOne({ action: 'Shortlist exported' })).details, `${listing.title} - CSV, 3 applicants`)

    const all = await api.get(`${url}/shortlist/export`).set(me.auth).expect(200)
    assert.equal(all.text.replace('﻿', '').split('\n')[0], 'Name,University,Major,GPA,Graduation date,Skills,Email,Resume link')
    await api.get(`${url}/shortlist/export?columns=password`).set(me.auth).expect(400)
    await api.get(`${url}/shortlist/export?format=pdf`).set(me.auth).expect(400)
  })

  test('only after a shortlist is approved', async () => {
    const { me, url } = await fixtures()
    await api.get(`${url}/shortlist/export`).set(me.auth).expect(409)
  })
})

describe('POST /api/listings/:id/finalize (FR-C10)', () => {
  test('ticked -> Accepted, rest of the shortlist -> Rejected, once', async () => {
    const { me, apps, url, listing } = await approved()
    const res = await api.post(`${url}/finalize`).set(me.auth).send({ applicationIds: [apps.A.id] }).expect(200)
    assert.equal(res.body.accepted, 1)
    assert.equal(res.body.rejected, 2)
    assert.ok(res.body.listing.finalizedAt)
    assert.equal(await statusOf(apps.A), 'Accepted')
    assert.equal(await statusOf(apps.B), 'Rejected')
    assert.equal((await Application.findById(apps.B._id)).history.at(-1).note, 'Not selected after the shortlist')
    assert.equal(await statusOf(apps.D), 'Rejected', 'rejected at approval, untouched')
    assert.equal((await AuditLog.findOne({ action: 'Applicants finalized' })).details, `${listing.title} - 1 accepted, 2 rejected`)

    await api.post(`${url}/finalize`).set(me.auth).send({ applicationIds: [apps.B.id] }).expect(409)
  })

  test('needs 1..openings Short-Listed applicants of this posting', async () => {
    const { me, apps, theirApp, url } = await approved()
    const none = await api.post(`${url}/finalize`).set(me.auth).send({ applicationIds: [] }).expect(400)
    assert.equal(none.body.error.details[0].message, 'Select at least one applicant.')
    const many = await api.post(`${url}/finalize`).set(me.auth).send({ applicationIds: [apps.A.id, apps.B.id, apps.C.id] }).expect(400)
    assert.equal(many.body.error.message, 'You have 2 openings. Untick some applicants or add openings.')
    await api.post(`${url}/finalize`).set(me.auth).send({ applicationIds: [apps.D.id] }).expect(400)
    await api.post(`${url}/finalize`).set(me.auth).send({ applicationIds: [theirApp.id] }).expect(400)
  })

  test('only after the shortlist is approved; other company 404', async () => {
    const { me, other, apps, url } = await fixtures()
    await api.post(`${url}/finalize`).set(me.auth).send({ applicationIds: [apps.A.id] }).expect(409)
    await api.post(`${url}/finalize`).set(other.auth).send({ applicationIds: [apps.A.id] }).expect(404)
  })
})

describe('assistant chat storage (FR-AI3)', () => {
  test('stores the conversation and marks changes undone', async () => {
    const { me, url } = await fixtures()
    const empty = await api.get(`${url}/assistant-chat`).set(me.auth).expect(200)
    assert.deepEqual(empty.body.messages, [])

    const mine = await api.post(`${url}/assistant-chat/messages`).set(me.auth).send({ from: 'company', text: '  Make a table of the 5 strongest  ' }).expect(201)
    assert.equal(mine.body.text, 'Make a table of the 5 strongest')
    assert.ok(mine.body.id && mine.body.at)

    const reply = await api
      .post(`${url}/assistant-chat/messages`)
      .set(me.auth)
      .send({ from: 'assistant', text: 'Done. I made these changes:', changes: [{ id: 'chg1', label: 'Created table Top 5', undo: { type: 'createTable', tableId: 't1' } }] })
      .expect(201)
    assert.equal(reply.body.changes[0].undone, false)

    const undone = await api.patch(`${url}/assistant-chat/messages/${reply.body.id}/changes/chg1`).set(me.auth).expect(200)
    assert.equal(undone.body.changes[0].undone, true)
    await api.patch(`${url}/assistant-chat/messages/${reply.body.id}/changes/nope`).set(me.auth).expect(404)

    const chat = await api.get(`${url}/assistant-chat`).set(me.auth).expect(200)
    assert.deepEqual(chat.body.messages.map((m) => m.from), ['company', 'assistant'])
    assert.equal(chat.body.messages[1].changes[0].undone, true)
  })

  test('company messages are 10..500 characters and 20 per hour', async () => {
    const { me, listing, url } = await fixtures()
    const short = await api.post(`${url}/assistant-chat/messages`).set(me.auth).send({ from: 'company', text: 'hi' }).expect(400)
    assert.equal(short.body.error.details[0].message, 'Messages must be between 10 and 500 characters.')
    await api.post(`${url}/assistant-chat/messages`).set(me.auth).send({ from: 'company', text: 'x'.repeat(501) }).expect(400)
    await api.post(`${url}/assistant-chat/messages`).set(me.auth).send({ from: 'admin', text: 'hello there friend' }).expect(400)

    const old = { from: 'company', text: 'an old message', at: new Date(Date.now() - 2 * 60 * 60 * 1000) }
    const recent = { from: 'company', text: 'a recent message', at: new Date() }
    await AssistantChat.create({ listingId: listing._id, messages: [old, ...Array.from({ length: 19 }, () => recent)] })
    await api.post(`${url}/assistant-chat/messages`).set(me.auth).send({ from: 'company', text: 'the twentieth one' }).expect(201)
    const limited = await api.post(`${url}/assistant-chat/messages`).set(me.auth).send({ from: 'company', text: 'one more please' }).expect(429)
    assert.match(limited.body.error.message, /wait a few minutes/)
    // the assistant's replies are not limited
    await api.post(`${url}/assistant-chat/messages`).set(me.auth).send({ from: 'assistant', text: 'Sure.' }).expect(201)
  })

  test('only in the workspace (closed, not approved) and only for the owner', async () => {
    const { me, other, listing, url } = await fixtures()
    await api.get(`${url}/assistant-chat`).set(other.auth).expect(404)
    await Listing.updateOne({ _id: listing._id }, { status: 'open' })
    await api.post(`${url}/assistant-chat/messages`).set(me.auth).send({ from: 'company', text: 'organise them please' }).expect(409)
  })
})
