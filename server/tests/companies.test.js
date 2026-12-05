import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'
import { api, clearDb, createListing, createUser, daysFromNow, startDb, stopDb } from './helpers.js'

const { default: Account } = await import('../src/models/Account.js')
const { default: Application } = await import('../src/models/Application.js')
const { default: Listing } = await import('../src/models/Listing.js')
const { default: Notification } = await import('../src/models/Notification.js')

before(startDb)
after(stopDb)
beforeEach(clearDb)

const PNG = 'data:image/png;base64,iVBORw0KGgo='

const apply = (listing, student, fields = {}) =>
  Application.create({ listingId: listing._id, studentId: student.account._id, ...fields })

describe('GET /api/companies/me (FR-C1)', () => {
  test('returns the profile, also for a pending company', async () => {
    const { auth, profile } = await createUser('company', { account: { status: 'pending' } })
    const res = await api.get('/api/companies/me').set(auth).expect(200)
    assert.equal(res.body.id, String(profile._id))
    assert.equal(res.body.crNumber, profile.crNumber)
  })

  test('needs a token (401) and the company role (403)', async () => {
    await api.get('/api/companies/me').expect(401)
    const { auth } = await createUser('student')
    await api.get('/api/companies/me').set(auth).expect(403)
  })
})

describe('PATCH /api/companies/me (FR-C1)', () => {
  test('saves the editable fields and ignores name and CR number', async () => {
    const { auth, profile } = await createUser('company')
    const res = await api
      .patch('/api/companies/me')
      .set(auth)
      .send({ website: 'https://aramco.com', phone: '+966 500000000', size: '500+', description: 'Energy', logo: PNG, name: 'X', crNumber: '9999999999' })
      .expect(200)
    assert.equal(res.body.website, 'https://aramco.com')
    assert.equal(res.body.logo, PNG)
    assert.equal(res.body.name, profile.name)
    assert.equal(res.body.crNumber, profile.crNumber)

    const cleared = await api.patch('/api/companies/me').set(auth).send({ logo: null }).expect(200)
    assert.equal(cleared.body.logo, null)
  })

  test('validates website, phone, contact person and logo', async () => {
    const { auth } = await createUser('company')
    const res = await api
      .patch('/api/companies/me')
      .set(auth)
      .send({ website: 'ftp://x', phone: '12', contactPerson: '', logo: 'data:image/gif;base64,AAAA' })
      .expect(400)
    assert.deepEqual(res.body.error.details.map((d) => d.field).sort(), ['contactPerson', 'logo', 'phone', 'website'])

    const big = `data:image/png;base64,${'A'.repeat(3 * 1024 * 1024)}`
    const tooBig = await api.patch('/api/companies/me').set(auth).send({ logo: big }).expect(400)
    assert.match(tooBig.body.error.details[0].message, /2 MB/)
  })
})

describe('POST /api/companies/me/resubmit (FR-A2)', () => {
  const details = { name: 'New Name Co', crNumber: '2051234567', industry: 'Energy', city: 'Dammam', contactPerson: 'Sara' }

  test('a rejected company goes back to pending, renames everywhere and admins are told', async () => {
    const admin = await createUser('admin')
    const { auth, account, profile } = await createUser('company', { account: { status: 'rejected', rejectReason: 'Wrong CR' } })
    const listing = await createListing(profile)

    const res = await api.post('/api/companies/me/resubmit').set(auth).send(details).expect(200)
    assert.equal(res.body.user.status, 'pending')
    assert.equal(res.body.user.rejectReason, '')
    assert.equal(res.body.profile.crNumber, details.crNumber)
    assert.equal(res.body.profile.city, 'Dammam')
    assert.ok(new Date(res.body.profile.submittedAt) > profile.submittedAt)

    assert.equal((await Account.findById(account._id)).name, 'New Name Co')
    assert.equal((await Listing.findById(listing._id)).companyName, 'New Name Co')
    assert.equal(await Notification.countDocuments({ userId: admin.account._id }), 1)
  })

  test('only a rejected company can resubmit (409)', async () => {
    const { auth } = await createUser('company', { account: { status: 'pending' } })
    await api.post('/api/companies/me/resubmit').set(auth).send(details).expect(409)
  })

  test('rejects a CR number used by another company and bad fields', async () => {
    const { profile: other } = await createUser('company')
    const { auth } = await createUser('company', { account: { status: 'rejected' } })
    const dup = await api.post('/api/companies/me/resubmit').set(auth).send({ ...details, crNumber: other.crNumber }).expect(409)
    assert.equal(dup.body.error.details[0].field, 'crNumber')
    const bad = await api.post('/api/companies/me/resubmit').set(auth).send({ ...details, crNumber: '12', name: '' }).expect(400)
    assert.deepEqual(bad.body.error.details.map((d) => d.field).sort(), ['crNumber', 'name'])
  })
})

describe('GET /api/companies/:id', () => {
  test('shows an approved company with its open listings only, to guests', async () => {
    const { profile } = await createUser('company', { profile: { description: 'About us' } })
    await createListing(profile, { title: 'Open one' })
    await createListing(profile, { title: 'Closed one', status: 'closed' })
    await createListing(profile, { title: 'Expired', deadline: daysFromNow(-1) })

    const res = await api.get(`/api/companies/${profile._id}`).expect(200)
    assert.equal(res.body.company.description, 'About us')
    assert.equal(res.body.company.crNumber, undefined)
    assert.deepEqual(res.body.listings.map((l) => l.title), ['Open one'])
  })

  test('is a 404 for pending companies, students and bad ids', async () => {
    const { profile } = await createUser('company', { account: { status: 'pending' } })
    const student = await createUser('student')
    await api.get(`/api/companies/${profile._id}`).expect(404)
    await api.get(`/api/companies/${student.account._id}`).expect(404)
    await api.get('/api/companies/nope').expect(400)
  })
})

describe('company lists (FR-C3, FR-C4, FR-C5)', () => {
  async function fixtures() {
    const me = await createUser('company')
    const other = await createUser('company')
    const [s1, s2, s3] = await Promise.all([
      createUser('student', { profile: { name: 'Nora Ali' } }),
      createUser('student', { profile: { name: 'Omar Saad' } }),
      createUser('student', { profile: { name: 'Reem Nasser' } }),
    ])
    const open = await createListing(me.profile, { title: 'Open', postedAt: daysFromNow(-1) })
    const closed = await createListing(me.profile, { title: 'Closed', status: 'closed', postedAt: daysFromNow(-60) })
    await createListing(me.profile, { title: 'Removed', status: 'removed', postedAt: daysFromNow(-90) })
    const theirs = await createListing(other.profile, { title: 'Theirs' })

    await apply(open, s1)
    await apply(open, s2, { status: 'Withdrawn' })
    await apply(closed, s1, { status: 'Under Review', appliedAt: daysFromNow(-30) })
    await apply(closed, s2, { status: 'Short-Listed', appliedAt: daysFromNow(-30) })
    await apply(closed, s3, { status: 'Under Review', archived: true })
    await apply(theirs, s3)
    return { me, open, closed }
  }

  test('my listings: every status, active applicant counts, tab counts, filter and sort', async () => {
    const { me } = await fixtures()
    const res = await api.get('/api/companies/me/listings').set(me.auth).expect(200)
    assert.deepEqual(res.body.data.map((l) => l.title), ['Open', 'Closed', 'Removed'])
    assert.deepEqual(res.body.counts, { all: 3, open: 1, closed: 1, removed: 1 })
    const closed = res.body.data[1]
    assert.equal(closed.applicants, 3, 'withdrawn not counted')
    assert.equal(closed.shortlisted, 1)
    assert.equal(closed.byStatus['Under Review'], 1, 'archived hidden from the status counts')
    assert.equal(res.body.data[0].applicants, 1)

    const filtered = await api.get('/api/companies/me/listings?status=closed').set(me.auth).expect(200)
    assert.deepEqual(filtered.body.data.map((l) => l.title), ['Closed'])
    const sorted = await api.get('/api/companies/me/listings?sort=applicants').set(me.auth).expect(200)
    assert.equal(sorted.body.data[0].title, 'Closed')
    await api.get('/api/companies/me/listings?status=nope').set(me.auth).expect(400)
  })

  test('dashboard numbers match companyStats()', async () => {
    const { me } = await fixtures()
    const res = await api.get('/api/companies/me/dashboard').set(me.auth).expect(200)
    assert.deepEqual(res.body.stats, {
      activePostings: 1,
      totalApplicants: 3,
      awaitingReview: 1,
      shortlisted: 1,
      recentlyPosted: 1,
      recentlyApplied: 2,
      shortlistedRoles: 1,
    })
    assert.equal(res.body.recentApplicants.length, 3)
    assert.equal(res.body.recentApplicants[0].student.name, 'Nora Ali')
    assert.ok(res.body.recentApplicants[0].listing.title)
    assert.deepEqual(res.body.performance.map((p) => [p.listing.title, p.count]), [['Open', 2], ['Closed', 2], ['Removed', 0]])
    assert.equal(res.body.latestPostings.length, 3)
  })

  test('all applicants: own postings only, no archived, search by name, status and posting filters', async () => {
    const { me, closed } = await fixtures()
    const all = await api.get('/api/companies/me/applications').set(me.auth).expect(200)
    assert.equal(all.body.total, 4)
    assert.equal(all.body.data[0].student.resume, undefined)

    const byName = await api.get('/api/companies/me/applications?q=nora').set(me.auth).expect(200)
    assert.equal(byName.body.total, 2)
    assert.ok(byName.body.data.every((a) => a.student.name === 'Nora Ali'))

    const byStatus = await api.get('/api/companies/me/applications?status=Short-Listed').set(me.auth).expect(200)
    assert.equal(byStatus.body.total, 1)
    const byListing = await api.get(`/api/companies/me/applications?listingId=${closed._id}&limit=1`).set(me.auth).expect(200)
    assert.equal(byListing.body.total, 2)
    assert.equal(byListing.body.totalPages, 2)
  })

  test('pending companies cannot see postings or applicants (403)', async () => {
    const { auth } = await createUser('company', { account: { status: 'pending' } })
    await api.get('/api/companies/me/listings').set(auth).expect(403)
    await api.get('/api/companies/me/dashboard').set(auth).expect(403)
    await api.get('/api/companies/me/applications').set(auth).expect(403)
  })
})
