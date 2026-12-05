import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'
import { api, clearDb, createListing, createUser, daysFromNow, startDb, stopDb } from './helpers.js'

const { default: Application } = await import('../src/models/Application.js')

before(startDb)
after(stopDb)
beforeEach(clearDb)

const PDF = 'data:application/pdf;base64,JVBERi0='

async function fixtures() {
  const me = await createUser('company')
  const other = await createUser('company')
  const listing = await createListing(me.profile, {
    screeningQuestions: [{ text: 'Why us?' }, { text: 'Can you start in June?', type: 'yesno', required: true }],
  })
  const theirs = await createListing(other.profile)
  const [nora, omar, reem] = await Promise.all([
    createUser('student', {
      profile: { name: 'Nora', gpa: 4.5, gpaScale: 5, resume: { fileName: 'nora.pdf', dataUrl: PDF } },
    }),
    createUser('student', { profile: { name: 'Omar', gpa: 3.9 } }),
    createUser('student', { profile: { name: 'Reem', gpa: 3.0 } }),
  ])
  const [q1, q2] = listing.screeningQuestions
  const noraApp = await Application.create({
    listingId: listing._id,
    studentId: nora.account._id,
    appliedAt: daysFromNow(-3),
    answers: { [q1.id]: 'Great team', [q2.id]: 'Yes' },
  })
  const omarApp = await Application.create({ listingId: listing._id, studentId: omar.account._id, appliedAt: daysFromNow(-1), status: 'Withdrawn' })
  await Application.create({ listingId: listing._id, studentId: reem.account._id, archived: true })
  const theirApp = await Application.create({ listingId: theirs._id, studentId: omar.account._id })
  return { me, other, listing, theirs, noraApp, omarApp, theirApp }
}

describe('GET /api/listings/:id/applications (FR-C5)', () => {
  test('lists the applicants with their profile, newest first, without resume data or suspended students', async () => {
    const { me, listing } = await fixtures()
    const res = await api.get(`/api/listings/${listing.id}/applications`).set(me.auth).expect(200)
    assert.deepEqual(res.body.data.map((a) => a.student.name), ['Omar', 'Nora'])
    const nora = res.body.data[1]
    assert.equal(nora.student.resume, undefined)
    assert.equal(nora.student.email, undefined)
    assert.equal(nora.student.major, 'Software Engineering')
    assert.equal(nora.score, undefined)
  })

  test('filters by status and sorts by name or GPA', async () => {
    const { me, listing } = await fixtures()
    const withdrawn = await api.get(`/api/listings/${listing.id}/applications?status=Withdrawn`).set(me.auth).expect(200)
    assert.deepEqual(withdrawn.body.data.map((a) => a.student.name), ['Omar'])
    const byName = await api.get(`/api/listings/${listing.id}/applications?sort=name`).set(me.auth).expect(200)
    assert.deepEqual(byName.body.data.map((a) => a.student.name), ['Nora', 'Omar'])
    // 4.5 / 5 is 3.6 on a 4 scale, below Omar's 3.9
    const byGpa = await api.get(`/api/listings/${listing.id}/applications?sort=gpa`).set(me.auth).expect(200)
    assert.deepEqual(byGpa.body.data.map((a) => a.student.name), ['Omar', 'Nora'])
    await api.get(`/api/listings/${listing.id}/applications?sort=score`).set(me.auth).expect(400)
  })

  test("another company's posting is a 404; students 403; no token 401", async () => {
    const { me, theirs, listing } = await fixtures()
    await api.get(`/api/listings/${theirs.id}/applications`).set(me.auth).expect(404)
    const student = await createUser('student')
    await api.get(`/api/listings/${listing.id}/applications`).set(student.auth).expect(403)
    await api.get(`/api/listings/${listing.id}/applications`).expect(401)
  })
})

describe('GET /api/listings/:id/applications/:applicationId (FR-C6)', () => {
  test('shows the profile and each answer next to its question, without changing the status', async () => {
    const { me, listing, noraApp } = await fixtures()
    const res = await api.get(`/api/listings/${listing.id}/applications/${noraApp.id}`).set(me.auth).expect(200)
    assert.equal(res.body.student.name, 'Nora')
    assert.match(res.body.student.email, /@test.sa$/)
    assert.equal(res.body.student.resume.fileName, 'nora.pdf')
    assert.equal(res.body.student.resume.dataUrl, undefined)
    assert.deepEqual(
      res.body.questions.map((q) => [q.text, q.answer]),
      [['Why us?', 'Great team'], ['Can you start in June?', 'Yes']],
    )
    assert.equal(res.body.listing.title, listing.title)
    assert.equal((await Application.findById(noraApp._id)).status, 'Applied')
  })

  test('unanswered questions come back as null', async () => {
    const { me, listing, omarApp } = await fixtures()
    const res = await api.get(`/api/listings/${listing.id}/applications/${omarApp.id}`).set(me.auth).expect(200)
    assert.deepEqual(res.body.questions.map((q) => q.answer), [null, null])
  })

  test('an application of another posting is a 404', async () => {
    const { me, other, listing, theirs, theirApp } = await fixtures()
    await api.get(`/api/listings/${listing.id}/applications/${theirApp.id}`).set(me.auth).expect(404)
    await api.get(`/api/listings/${theirs.id}/applications/${theirApp.id}`).set(me.auth).expect(404)
    await api.get(`/api/listings/${theirs.id}/applications/${theirApp.id}`).set(other.auth).expect(200)
  })

  test('resume download returns the PDF data URL, 404 when there is none', async () => {
    const { me, listing, noraApp, omarApp } = await fixtures()
    const res = await api.get(`/api/listings/${listing.id}/applications/${noraApp.id}/resume`).set(me.auth).expect(200)
    assert.deepEqual(res.body, { fileName: 'nora.pdf', dataUrl: PDF })
    await api.get(`/api/listings/${listing.id}/applications/${omarApp.id}/resume`).set(me.auth).expect(404)
  })
})
