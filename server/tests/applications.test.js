import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'
import { api, clearDb, createListing, createUser, daysFromNow, startDb, stopDb } from './helpers.js'

const { default: Application } = await import('../src/models/Application.js')
const { default: Notification } = await import('../src/models/Notification.js')

before(startDb)
after(stopDb)
beforeEach(clearDb)

const resume = { fileName: 'cv.pdf', dataUrl: 'data:application/pdf;base64,AAAA', uploadedAt: new Date() }
const readyProfile = { resume, graduationDate: new Date('2027-06-01') }

async function fixtures() {
  const student = await createUser('student', { profile: readyProfile })
  const company = await createUser('company')
  const listing = await createListing(company.profile, {
    screeningQuestions: [
      { text: 'Are you available full time?', type: 'yesno', required: true },
      { text: 'Why us?', type: 'text', required: false },
    ],
  })
  const [yesno, why] = listing.screeningQuestions.map((q) => q.id)
  return { student, company, listing, yesno, why }
}

const apply = (auth, body) => api.post('/api/applications').set(auth).send(body)

describe('POST /api/applications (FR-S4)', () => {
  test('applies with answers; history starts with Applied; empty answers are dropped', async () => {
    const { student, listing, yesno, why } = await fixtures()
    const res = await apply(student.auth, { listingId: listing.id, answers: { [yesno]: 'Yes', [why]: '  ' } }).expect(201)
    assert.equal(res.body.status, 'Applied')
    assert.equal(res.body.studentId, student.account.id)
    assert.deepEqual(res.body.answers, { [yesno]: 'Yes' })
    assert.equal(res.body.history.length, 1)
    assert.equal(res.body.history[0].status, 'Applied')
  })

  test('401 without a token, 403 for companies', async () => {
    const { company, listing } = await fixtures()
    await api.post('/api/applications').send({ listingId: listing.id }).expect(401)
    await apply(company.auth, { listingId: listing.id }).expect(403)
  })

  test('one application per listing, even after withdrawing (409)', async () => {
    const { student, listing, yesno } = await fixtures()
    const body = { listingId: listing.id, answers: { [yesno]: 'No' } }
    const { body: app } = await apply(student.auth, body).expect(201)
    await apply(student.auth, body).expect(409)
    await api.post(`/api/applications/${app.id}/withdraw`).set(student.auth).expect(200)
    const res = await apply(student.auth, body).expect(409)
    assert.match(res.body.error.message, /already applied/)
  })

  test('external listings: apply on the original site (400)', async () => {
    const { student } = await fixtures()
    const ext = await createListing(null, { source: 'external', externalUrl: 'https://jobs.example.com/1' })
    const res = await apply(student.auth, { listingId: ext.id }).expect(400)
    assert.match(res.body.error.message, /original website/)
  })

  test('closed, expired and removed listings', async () => {
    const { student, company } = await fixtures()
    const closed = await createListing(company.profile, { status: 'closed' })
    const expired = await createListing(company.profile, { deadline: daysFromNow(-1) })
    const removed = await createListing(company.profile, { status: 'removed' })
    await apply(student.auth, { listingId: closed.id }).expect(409)
    await apply(student.auth, { listingId: expired.id }).expect(409)
    await apply(student.auth, { listingId: removed.id }).expect(404)
    await apply(student.auth, { listingId: '0123456789abcdef01234567' }).expect(404)
  })

  test('needs university, major, expected graduation and a resume', async () => {
    const { listing, yesno } = await fixtures()
    const student = await createUser('student', { profile: { major: '' } })
    const res = await apply(student.auth, { listingId: listing.id, answers: { [yesno]: 'Yes' } }).expect(400)
    assert.deepEqual(res.body.error.details.map((d) => d.field), ['major', 'graduationDate', 'resume'])
    assert.equal(await Application.countDocuments(), 0)
  })

  test('screening answers: required, Yes/No only, no unknown questions', async () => {
    const { student, listing, yesno } = await fixtures()
    const missing = await apply(student.auth, { listingId: listing.id }).expect(400)
    assert.deepEqual(missing.body.error.details, [{ field: `answers.${yesno}`, message: 'This question is required.' }])

    const notYesNo = await apply(student.auth, { listingId: listing.id, answers: { [yesno]: 'Maybe' } }).expect(400)
    assert.equal(notYesNo.body.error.details[0].message, 'Answer Yes or No.')

    const unknown = await apply(student.auth, { listingId: listing.id, answers: { [yesno]: 'Yes', abc: 'hi' } }).expect(400)
    assert.deepEqual(unknown.body.error.details, [{ field: 'answers.abc', message: 'Unknown question.' }])

    const long = await apply(student.auth, { listingId: listing.id, answers: { [yesno]: 'x'.repeat(501) } }).expect(400)
    assert.match(long.body.error.details[0].message, /500/)
  })

  test('validates the body', async () => {
    const { student } = await fixtures()
    const res = await apply(student.auth, { listingId: 'nope', answers: 'Yes' }).expect(400)
    assert.deepEqual(res.body.error.details.map((d) => d.field).sort(), ['answers', 'listingId'])
  })
})

describe('GET /api/applications (FR-S5)', () => {
  test('lists only mine, newest first, with listing + company, filtered by status', async () => {
    const { student, company, listing } = await fixtures()
    const other = await createListing(company.profile, { title: 'Second' })
    await Application.create({ listingId: listing._id, studentId: student.account._id, appliedAt: daysFromNow(-2) })
    await Application.create({ listingId: other._id, studentId: student.account._id, status: 'Accepted', appliedAt: daysFromNow(-1) })
    const someone = await createUser('student')
    await Application.create({ listingId: listing._id, studentId: someone.account._id })

    const res = await api.get('/api/applications').set(student.auth).expect(200)
    assert.deepEqual(res.body.data.map((a) => a.listing.title), ['Second', 'Software Engineering Co-op'])
    assert.equal(res.body.data[0].listing.company.name, company.profile.name)
    assert.equal(res.body.data[0].listing.screeningQuestions.length, 0)

    const accepted = await api.get('/api/applications?status=Accepted').set(student.auth).expect(200)
    assert.equal(accepted.body.data.length, 1)
    await api.get('/api/applications?status=Hired').set(student.auth).expect(400)
  })

  test('GET /:id returns mine and 404 for someone else\'s', async () => {
    const { student, listing } = await fixtures()
    const app = await Application.create({ listingId: listing._id, studentId: student.account._id })
    const res = await api.get(`/api/applications/${app.id}`).set(student.auth).expect(200)
    assert.equal(res.body.listing.title, listing.title)
    const someone = await createUser('student')
    await api.get(`/api/applications/${app.id}`).set(someone.auth).expect(404)
    await api.get('/api/applications/bad-id').set(student.auth).expect(400)
  })
})

describe('withdraw and decline offer (FR-S8)', () => {
  test('withdraws Applied / Under Review / Short-Listed without notifying anyone', async () => {
    const { student, company, listing } = await fixtures()
    for (const status of ['Applied', 'Under Review', 'Short-Listed']) {
      await Application.deleteMany({})
      const app = await Application.create({ listingId: listing._id, studentId: student.account._id, status })
      const res = await api.post(`/api/applications/${app.id}/withdraw`).set(student.auth).expect(200)
      assert.equal(res.body.status, 'Withdrawn')
      assert.equal(res.body.history.at(-1).note, 'Withdrawn by student')
    }
    assert.equal(await Notification.countDocuments({ userId: { $in: [student.account._id, company.account._id] } }), 0)
  })

  test('cannot withdraw a decided application; someone else\'s is 404', async () => {
    const { student, listing } = await fixtures()
    for (const status of ['Accepted', 'Rejected', 'Withdrawn']) {
      await Application.deleteMany({})
      const app = await Application.create({ listingId: listing._id, studentId: student.account._id, status })
      await api.post(`/api/applications/${app.id}/withdraw`).set(student.auth).expect(409)
    }
    const app = await Application.findOne()
    const someone = await createUser('student')
    await api.post(`/api/applications/${app.id}/withdraw`).set(someone.auth).expect(404)
  })

  test('declines an accepted offer and notifies the company', async () => {
    const { student, company, listing } = await fixtures()
    const app = await Application.create({ listingId: listing._id, studentId: student.account._id, status: 'Accepted' })
    const someone = await createUser('student')
    await api.post(`/api/applications/${app.id}/decline`).set(someone.auth).expect(404)

    const res = await api.post(`/api/applications/${app.id}/decline`).set(student.auth).expect(200)
    assert.equal(res.body.status, 'Withdrawn')
    assert.equal(res.body.history.at(-1).note, 'Offer declined')
    const note = await Notification.findOne({ userId: company.account._id })
    assert.equal(note.title, 'Offer declined')
    assert.equal(note.message, `${student.account.name} declined the offer for ${listing.title}.`)
    assert.equal(note.link, `/company/postings/${listing.id}/applicants`)

    await api.post(`/api/applications/${app.id}/decline`).set(student.auth).expect(409)
  })

  test('only accepted offers can be declined', async () => {
    const { student, listing } = await fixtures()
    const app = await Application.create({ listingId: listing._id, studentId: student.account._id })
    await api.post(`/api/applications/${app.id}/decline`).set(student.auth).expect(409)
  })
})
