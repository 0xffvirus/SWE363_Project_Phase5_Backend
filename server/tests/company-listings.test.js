import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'
import { api, clearDb, createListing, createUser, daysFromNow, startDb, stopDb } from './helpers.js'

const { default: Application } = await import('../src/models/Application.js')
const { default: Notification } = await import('../src/models/Notification.js')

before(startDb)
after(stopDb)
beforeEach(clearDb)

// what formToPayload() in src/features/company/utils/postings.js sends
const posting = () => ({
  title: 'AI Engineer Trainee',
  trainingType: 'Internship',
  city: 'Riyadh',
  workMode: 'Hybrid',
  durationWeeks: 12,
  startDate: daysFromNow(60).toISOString(),
  deadline: daysFromNow(30).toISOString(),
  openings: 2,
  majors: ['Computer Science'],
  academicLevels: ['Senior'],
  paid: true,
  stipend: 3000,
  skills: ['Python'],
  summary: 'Build models.',
  description: 'Work with the AI team.',
  responsibilities: ['Train models'],
  requirements: [],
  screeningQuestions: [{ text: 'Do you know PyTorch?', type: 'yesno', required: true }],
})

describe('POST /api/listings (FR-C2)', () => {
  test('publishes an open internal posting with the company name', async () => {
    const { auth, profile } = await createUser('company', { profile: { name: 'Aramco Digital' } })
    const res = await api.post('/api/listings').set(auth).send({ ...posting(), status: 'closed', companyId: '0'.repeat(24) }).expect(201)
    assert.equal(res.body.source, 'internal')
    assert.equal(res.body.status, 'open')
    assert.equal(res.body.companyId, String(profile._id))
    assert.equal(res.body.companyName, 'Aramco Digital')
    assert.equal(res.body.screeningQuestions[0].type, 'yesno')
    assert.ok(res.body.screeningQuestions[0].id)

    // it is in public search straight away
    const search = await api.get('/api/listings').expect(200)
    assert.equal(search.body.total, 1)
  })

  test('unpaid postings never keep a stipend', async () => {
    const { auth } = await createUser('company')
    const res = await api.post('/api/listings').set(auth).send({ ...posting(), paid: false, stipend: 3000 }).expect(201)
    assert.equal(res.body.stipend, null)
  })

  test('reports every missing field like the form', async () => {
    const { auth } = await createUser('company')
    const res = await api.post('/api/listings').set(auth).send({}).expect(400)
    const fields = res.body.error.details.map((d) => d.field).sort()
    assert.deepEqual(fields, [
      'academicLevels', 'city', 'deadline', 'description', 'durationWeeks', 'majors', 'openings',
      'responsibilities', 'skills', 'startDate', 'title', 'trainingType', 'workMode',
    ])
  })

  test('deadline must be in the future and before the start date; enums and openings checked', async () => {
    const { auth } = await createUser('company')
    const past = await api.post('/api/listings').set(auth).send({ ...posting(), deadline: daysFromNow(-1).toISOString() }).expect(400)
    assert.deepEqual(past.body.error.details, [{ field: 'deadline', message: 'The application deadline must be in the future.' }])

    const late = await api.post('/api/listings').set(auth).send({ ...posting(), deadline: daysFromNow(70).toISOString() }).expect(400)
    assert.equal(late.body.error.details[0].message, 'The deadline must be before the start date.')

    const bad = await api
      .post('/api/listings')
      .set(auth)
      .send({ ...posting(), workMode: 'Mars', openings: 0, academicLevels: ['PhD'], screeningQuestions: [{ text: ' ', type: 'essay' }] })
      .expect(400)
    const fields = bad.body.error.details.map((d) => d.field).sort()
    assert.deepEqual(fields, ['academicLevels.0', 'openings', 'screeningQuestions.0.text', 'screeningQuestions.0.type', 'workMode'])
  })

  test('401 without a token, 403 for students and companies not approved yet', async () => {
    await api.post('/api/listings').send(posting()).expect(401)
    const student = await createUser('student')
    await api.post('/api/listings').set(student.auth).send(posting()).expect(403)
    const pending = await createUser('company', { account: { status: 'pending' } })
    await api.post('/api/listings').set(pending.auth).send(posting()).expect(403)
    const rejected = await createUser('company', { account: { status: 'rejected' } })
    await api.post('/api/listings').set(rejected.auth).send(posting()).expect(403)
  })
})

describe('PATCH /api/listings/:id (FR-C3)', () => {
  test('edits own posting', async () => {
    const { auth, profile } = await createUser('company')
    const listing = await createListing(profile)
    const res = await api.patch(`/api/listings/${listing.id}`).set(auth).send({ title: 'New title', paid: false }).expect(200)
    assert.equal(res.body.title, 'New title')
    assert.equal(res.body.paid, false)
    assert.equal(res.body.stipend, null)
  })

  test("another company's posting is a 404", async () => {
    const { profile } = await createUser('company')
    const other = await createUser('company')
    const listing = await createListing(profile)
    await api.patch(`/api/listings/${listing.id}`).set(other.auth).send({ title: 'Mine now' }).expect(404)
  })

  test('screening questions are kept once someone applied', async () => {
    const { auth, profile } = await createUser('company')
    const student = await createUser('student')
    const listing = await createListing(profile, { screeningQuestions: [{ text: 'Old?', type: 'text' }] })
    await api.patch(`/api/listings/${listing.id}`).set(auth).send({ screeningQuestions: [{ text: 'Changed?' }] }).expect(200)

    await Application.create({ listingId: listing._id, studentId: student.account._id })
    const res = await api
      .patch(`/api/listings/${listing.id}`)
      .set(auth)
      .send({ screeningQuestions: [{ text: 'Locked?' }], title: 'Still edits' })
      .expect(200)
    assert.deepEqual(res.body.screeningQuestions.map((q) => q.text), ['Changed?'])
    assert.equal(res.body.title, 'Still edits')
  })

  test('a new deadline must be in the future and before the stored start date', async () => {
    const { auth, profile } = await createUser('company')
    const listing = await createListing(profile, { startDate: daysFromNow(40) })
    await api.patch(`/api/listings/${listing.id}`).set(auth).send({ deadline: daysFromNow(-2).toISOString() }).expect(400)
    const res = await api.patch(`/api/listings/${listing.id}`).set(auth).send({ deadline: daysFromNow(50).toISOString() }).expect(400)
    assert.equal(res.body.error.details[0].field, 'deadline')
    // moving the start date before the stored deadline is caught too
    await api.patch(`/api/listings/${listing.id}`).set(auth).send({ startDate: daysFromNow(10).toISOString() }).expect(400)
    await api.patch(`/api/listings/${listing.id}`).set(auth).send({ title: '' }).expect(400)
  })

  test('postings removed by an admin can still be edited and stay removed', async () => {
    const { auth, profile } = await createUser('company')
    const listing = await createListing(profile, { status: 'removed', removedReason: 'Misleading' })
    const res = await api.patch(`/api/listings/${listing.id}`).set(auth).send({ description: 'Fixed' }).expect(200)
    assert.equal(res.body.status, 'removed')
  })
})

describe('close and reopen (FR-C4, FR-SYS3)', () => {
  test('closing moves Applied to Under Review and tells the company', async () => {
    const { auth, profile, account } = await createUser('company')
    const [s1, s2] = await Promise.all([createUser('student'), createUser('student')])
    const listing = await createListing(profile)
    const a1 = await Application.create({ listingId: listing._id, studentId: s1.account._id })
    const a2 = await Application.create({ listingId: listing._id, studentId: s2.account._id, status: 'Withdrawn' })

    const res = await api.post(`/api/listings/${listing.id}/close`).set(auth).expect(200)
    assert.equal(res.body.status, 'closed')
    assert.equal((await Application.findById(a1._id)).status, 'Under Review')
    assert.equal((await Application.findById(a2._id)).status, 'Withdrawn')
    const note = await Notification.findOne({ userId: account._id })
    assert.match(note.message, /1 applicant moved to Under Review/)

    await api.post(`/api/listings/${listing.id}/close`).set(auth).expect(409)
  })

  test('reopen needs a closed posting and a valid new deadline', async () => {
    const { auth, profile } = await createUser('company')
    const listing = await createListing(profile, { status: 'closed', deadline: daysFromNow(-3), startDate: daysFromNow(40) })

    await api.post(`/api/listings/${listing.id}/reopen`).set(auth).send({}).expect(400)
    await api.post(`/api/listings/${listing.id}/reopen`).set(auth).send({ deadline: daysFromNow(-1).toISOString() }).expect(400)
    await api.post(`/api/listings/${listing.id}/reopen`).set(auth).send({ deadline: daysFromNow(45).toISOString() }).expect(400)

    const deadline = daysFromNow(20).toISOString()
    const res = await api.post(`/api/listings/${listing.id}/reopen`).set(auth).send({ deadline }).expect(200)
    assert.equal(res.body.status, 'open')
    assert.equal(res.body.deadline, deadline)
    await api.post(`/api/listings/${listing.id}/reopen`).set(auth).send({ deadline }).expect(409)
  })

  test('removed postings cannot be reopened; other companies get 404', async () => {
    const { auth, profile } = await createUser('company')
    const other = await createUser('company')
    const removed = await createListing(profile, { status: 'removed' })
    await api.post(`/api/listings/${removed.id}/reopen`).set(auth).send({ deadline: daysFromNow(5).toISOString() }).expect(409)
    const open = await createListing(profile)
    await api.post(`/api/listings/${open.id}/close`).set(other.auth).expect(404)
    await api.post(`/api/listings/${open.id}/close`).expect(401)
  })
})
