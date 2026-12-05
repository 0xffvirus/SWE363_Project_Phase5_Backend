// Races, abuse cases and limits found in review: each test pins one fix.
import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'
import { api, clearDb, createListing, createUser, daysFromNow, startDb, stopDb } from './helpers.js'

const { default: Account } = await import('../src/models/Account.js')
const { default: Application } = await import('../src/models/Application.js')
const { default: Notification } = await import('../src/models/Notification.js')
const { default: SavedListing } = await import('../src/models/SavedListing.js')
const { default: ShortlistTable } = await import('../src/models/ShortlistTable.js')
const { runSystemJobs } = await import('../src/services/jobs.js')

before(startDb)
after(stopDb)
beforeEach(clearDb)

const pdf = `data:application/pdf;base64,${Buffer.from('%PDF-1.4 cv').toString('base64')}`
const readyStudent = () =>
  createUser('student', {
    profile: { graduationDate: daysFromNow(365), resume: { fileName: 'cv.pdf', dataUrl: pdf } },
  })

describe('races', () => {
  test('applying while the company closes the posting never leaves an Applied application behind', async () => {
    const company = await createUser('company')
    for (let i = 0; i < 8; i++) {
      const student = await readyStudent()
      const listing = await createListing(company.profile)
      await Promise.all([
        api.post('/api/applications').set(student.auth).send({ listingId: listing.id, answers: {} }),
        api.post(`/api/listings/${listing.id}/close`).set(company.auth),
      ])
    }
    assert.ok((await Application.countDocuments()) > 0, 'some applications went through')
    assert.equal(await Application.countDocuments({ status: 'Applied' }), 0)
  })

  test('approving a shortlist twice at once succeeds only once', async () => {
    const company = await createUser('company')
    const listing = await createListing(company.profile, { status: 'closed' })
    const student = await createUser('student')
    const app = await Application.create({ listingId: listing._id, studentId: student.account._id, status: 'Under Review' })
    const table = await ShortlistTable.create({ listingId: listing._id, name: 'Final', applicationIds: [app._id] })

    const results = await Promise.all(
      [1, 2].map(() => api.post(`/api/listings/${listing.id}/shortlist/approve`).set(company.auth).send({ tableId: table.id })),
    )
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409])
  })
})

describe('account state', () => {
  test('reactivating a suspended pending company does not approve it', async () => {
    const admin = await createUser('admin')
    const company = await createUser('company', { account: { status: 'pending' } })
    const url = `/api/admin/users/${company.account.id}`
    await api.post(`${url}/suspend`).set(admin.auth).send({ reason: 'Checking documents' }).expect(200)
    await api.post(`${url}/reactivate`).set(admin.auth).expect(200)
    assert.equal((await Account.findById(company.account._id)).status, 'pending')
  })
})

describe('privacy', () => {
  test('a company loses access to a resume once the student withdraws', async () => {
    const company = await createUser('company')
    const student = await readyStudent()
    const listing = await createListing(company.profile)
    const app = await Application.create({ listingId: listing._id, studentId: student.account._id })

    await api.get(`/api/students/${student.account.id}/resume`).set(company.auth).expect(200)
    await Application.updateOne({ _id: app._id }, { status: 'Withdrawn' })
    await api.get(`/api/students/${student.account.id}/resume`).set(company.auth).expect(404)
    await api.get(`/api/listings/${listing.id}/applications/${app.id}/resume`).set(company.auth).expect(404)
  })

  test('CSV export neutralises spreadsheet formulas', async () => {
    const company = await createUser('company')
    const listing = await createListing(company.profile, { status: 'closed' })
    const student = await createUser('student', { profile: { name: '=HYPERLINK("http://evil","x")' } })
    const app = await Application.create({ listingId: listing._id, studentId: student.account._id, status: 'Under Review' })
    const table = await ShortlistTable.create({ listingId: listing._id, name: 'Final', applicationIds: [app._id] })
    await api.post(`/api/listings/${listing.id}/shortlist/approve`).set(company.auth).send({ tableId: table.id }).expect(200)

    const res = await api.get(`/api/listings/${listing.id}/shortlist/export?columns=name`).set(company.auth).expect(200)
    assert.equal(res.text.replace('﻿', '').split('\n')[1], `"'=HYPERLINK(""http://evil"",""x"")"`)
  })

  test('listing lists leave logos out; the logo has its own route', async () => {
    const company = await createUser('company')
    const png = `data:image/png;base64,${Buffer.from('fake-png').toString('base64')}`
    await api.patch('/api/companies/me').set(company.auth).send({ logo: png }).expect(200)
    await createListing(company.profile)

    const search = await api.get('/api/listings').expect(200)
    assert.equal(search.body.data[0].company.logo, undefined)
    const logo = await api.get(`/api/companies/${company.account.id}/logo`).expect(200)
    assert.equal(logo.headers['content-type'], 'image/png')
    assert.equal(logo.body.toString(), 'fake-png')
  })
})

describe('input limits', () => {
  test('a resume that is not really a PDF is refused', async () => {
    const student = await createUser('student')
    const fake = `data:application/pdf;base64,${Buffer.from('<html>hi</html>').toString('base64')}`
    await api.put('/api/students/me/resume').set(student.auth).send({ fileName: 'cv.pdf', dataUrl: fake }).expect(400)
  })

  test('null dates are refused instead of becoming 1970', async () => {
    const student = await createUser('student')
    await api.patch('/api/students/me').set(student.auth).send({ graduationDate: null }).expect(400)
    const res = await api
      .post('/api/external-applications')
      .set(student.auth)
      .send({ company: 'STC', title: 'Intern', link: '', appliedAt: null, status: 'Applied', notes: '', fromListingId: null })
      .expect(400)
    assert.equal(res.body.error.details[0].field, 'appliedAt')
  })

  test('bodies over 100 kB are refused outside the upload routes', async () => {
    const res = await api.post('/api/auth/login').send({ email: 'a@b.sa', password: 'x'.repeat(200 * 1024) }).expect(413)
    assert.match(res.body.error.message, /too large/)
  })
})

describe('reminders', () => {
  test('a new reminder is sent when the company moves the deadline', async () => {
    const company = await createUser('company')
    const student = await createUser('student')
    const listing = await createListing(company.profile, { deadline: daysFromNow(1) })
    await SavedListing.create({ studentId: student.account._id, listingId: listing._id, reminder: true })

    assert.equal((await runSystemJobs()).reminders, 1)
    listing.deadline = daysFromNow(1.5)
    await listing.save()
    assert.equal((await runSystemJobs()).reminders, 1)
    assert.equal(await Notification.countDocuments({ userId: student.account._id, type: 'reminder' }), 2)
  })
})
