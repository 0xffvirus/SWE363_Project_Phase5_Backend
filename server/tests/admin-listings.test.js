import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'
import { api, clearDb, createListing, createUser, daysFromNow, startDb, stopDb } from './helpers.js'

const { default: AuditLog } = await import('../src/models/AuditLog.js')
const { default: ImportedListing } = await import('../src/models/ImportedListing.js')
const { default: Listing } = await import('../src/models/Listing.js')
const { default: Notification } = await import('../src/models/Notification.js')

before(startDb)
after(stopDb)
beforeEach(clearDb)

const missingId = '64b000000000000000000000'
let admin
beforeEach(async () => {
  admin = await createUser('admin')
})

const importFields = (fields = {}) => ({
  title: 'Cloud Intern',
  companyName: 'Elm',
  city: 'Riyadh',
  trainingType: 'Internship',
  majors: ['Computer Science'],
  deadline: daysFromNow(15),
  externalUrl: 'https://jobs.example.com/1',
  ...fields,
})

describe('postings moderation (FR-AD3)', () => {
  test('lists every status with the company, filtered and searched', async () => {
    const { profile } = await createUser('company', { profile: { name: 'Aramco Digital' } })
    await createListing(profile, { title: 'Open One', postedAt: daysFromNow(-2) })
    await createListing(profile, { title: 'Closed One', status: 'closed', postedAt: daysFromNow(-1) })
    await createListing(null, { title: 'External One', source: 'external', companyName: 'Elm', status: 'removed', trainingType: 'Internship' })

    const all = await api.get('/api/admin/listings').set(admin.auth).expect(200)
    assert.deepEqual(all.body.data.map((l) => l.title), ['External One', 'Closed One', 'Open One'])
    assert.equal(all.body.data[1].company.name, 'Aramco Digital')
    assert.equal(all.body.total, 3)

    const closed = await api.get('/api/admin/listings?status=closed').set(admin.auth).expect(200)
    assert.deepEqual(closed.body.data.map((l) => l.title), ['Closed One'])
    const external = await api.get('/api/admin/listings?source=external&type=Internship').set(admin.auth).expect(200)
    assert.equal(external.body.total, 1)
    const byCompany = await api.get('/api/admin/listings?q=aramco').set(admin.auth).expect(200)
    assert.equal(byCompany.body.total, 2)
    await api.get('/api/admin/listings?status=deleted').set(admin.auth).expect(400)
  })

  test('remove needs a reason, hides the posting, notifies the company and logs it', async () => {
    const { account, profile } = await createUser('company', { profile: { name: 'STC' } })
    const listing = await createListing(profile, { title: 'Data Intern' })

    await api.post(`/api/admin/listings/${listing.id}/remove`).set(admin.auth).send({ reason: '' }).expect(400)
    const res = await api.post(`/api/admin/listings/${listing.id}/remove`).set(admin.auth).send({ reason: 'Misleading pay' }).expect(200)
    assert.equal(res.body.status, 'removed')
    assert.equal(res.body.removedReason, 'Misleading pay')
    assert.equal((await Notification.findOne({ userId: account._id })).message, 'Your posting "Data Intern" was removed. Reason: Misleading pay')
    assert.equal((await AuditLog.findOne({ action: 'Posting removed' })).details, 'Data Intern (STC) - Misleading pay')
    await api.get(`/api/listings/${listing.id}`).expect(404)

    await api.post(`/api/admin/listings/${listing.id}/remove`).set(admin.auth).send({ reason: 'Again' }).expect(409)
    await api.post(`/api/admin/listings/${missingId}/remove`).set(admin.auth).send({ reason: 'x' }).expect(404)
  })

  test('removing an external listing sends no notification', async () => {
    const listing = await createListing(null, { source: 'external' })
    await api.post(`/api/admin/listings/${listing.id}/remove`).set(admin.auth).send({ reason: 'Expired link' }).expect(200)
    assert.equal(await Notification.countDocuments(), 0)
  })

  test('403 for a company token', async () => {
    const company = await createUser('company')
    const listing = await createListing(company.profile)
    await api.post(`/api/admin/listings/${listing.id}/remove`).set(company.auth).send({ reason: 'x' }).expect(403)
    await api.post(`/api/admin/listings/${listing.id}/remove`).send({ reason: 'x' }).expect(401)
  })
})

describe('imported listings (FR-AD4)', () => {
  test('lists by status with counts and the possible duplicate populated', async () => {
    const existing = await createListing(null, { title: 'Cloud Intern', source: 'external', companyName: 'Elm' })
    await ImportedListing.create(importFields({ importedAt: daysFromNow(-2) }))
    await ImportedListing.create(importFields({ title: 'Newer', duplicateOf: existing._id, importedAt: daysFromNow(-1) }))
    await ImportedListing.create(importFields({ title: 'Done', status: 'rejected' }))

    const res = await api.get('/api/admin/imported-listings').set(admin.auth).expect(200)
    assert.deepEqual(res.body.data.map((i) => i.title), ['Newer', 'Cloud Intern'])
    assert.equal(res.body.data[0].duplicateOf.title, 'Cloud Intern')
    assert.equal(res.body.data[0].duplicateOf.id, existing.id)
    assert.deepEqual(res.body.counts, { new: 2, published: 0, rejected: 1 })

    const oldest = await api.get('/api/admin/imported-listings?sort=oldest').set(admin.auth).expect(200)
    assert.equal(oldest.body.data[0].title, 'Cloud Intern')
    const rejected = await api.get('/api/admin/imported-listings?status=rejected').set(admin.auth).expect(200)
    assert.deepEqual(rejected.body.data.map((i) => i.title), ['Done'])
    const all = await api.get('/api/admin/imported-listings?status=all').set(admin.auth).expect(200)
    assert.equal(all.body.data.length, 3)
    await api.get('/api/admin/imported-listings?status=old').set(admin.auth).expect(400)
  })

  test('edit changes fields before publishing and validates them', async () => {
    const item = await ImportedListing.create(importFields({ city: '' }))
    const res = await api
      .patch(`/api/admin/imported-listings/${item.id}`)
      .set(admin.auth)
      .send({ city: 'Jeddah', majors: ['Software Engineering'], startDate: '2027-01-10', deadline: '' })
      .expect(200)
    assert.equal(res.body.city, 'Jeddah')
    assert.deepEqual(res.body.majors, ['Software Engineering'])
    assert.equal(res.body.deadline, null)
    assert.ok(await AuditLog.exists({ action: 'Imported listing edited' }))

    const bad = await api
      .patch(`/api/admin/imported-listings/${item.id}`)
      .set(admin.auth)
      .send({ externalUrl: 'ftp://x', trainingType: 'Job', title: ' ', deadline: 'soon' })
      .expect(400)
    assert.deepEqual(bad.body.error.details.map((d) => d.field).sort(), ['deadline', 'externalUrl', 'title', 'trainingType'])
    await api.patch(`/api/admin/imported-listings/${item.id}`).set(admin.auth).send({}).expect(400)
    await api.patch(`/api/admin/imported-listings/${missingId}`).set(admin.auth).send({ city: 'Dammam' }).expect(404)

    await ImportedListing.updateOne({ _id: item._id }, { status: 'rejected' })
    await api.patch(`/api/admin/imported-listings/${item.id}`).set(admin.auth).send({ city: 'Dammam' }).expect(409)
  })

  test('publish creates an open external listing that shows up in search', async () => {
    const item = await ImportedListing.create(importFields())
    const res = await api.post(`/api/admin/imported-listings/${item.id}/publish`).set(admin.auth).expect(201)
    assert.equal(res.body.imported.status, 'published')
    assert.equal(res.body.imported.publishedListingId, res.body.listing.id)
    assert.equal(res.body.listing.source, 'external')
    assert.equal(res.body.listing.companyName, 'Elm')
    assert.equal(res.body.listing.externalUrl, 'https://jobs.example.com/1')
    assert.equal(res.body.listing.status, 'open')
    assert.ok(await AuditLog.exists({ action: 'Imported listing published', details: 'Cloud Intern (Elm)' }))

    const search = await api.get('/api/listings').expect(200)
    assert.deepEqual(search.body.data.map((l) => l.title), ['Cloud Intern'])

    await api.post(`/api/admin/imported-listings/${item.id}/publish`).set(admin.auth).expect(409)
    await api.post(`/api/admin/imported-listings/${missingId}/publish`).set(admin.auth).expect(404)
  })

  test('publish refuses missing details and a past deadline', async () => {
    const item = await ImportedListing.create(importFields({ city: '', trainingType: '', externalUrl: '', deadline: null }))
    const res = await api.post(`/api/admin/imported-listings/${item.id}/publish`).set(admin.auth).expect(400)
    assert.deepEqual(res.body.error.details.map((d) => d.field), ['city', 'trainingType', 'externalUrl', 'deadline'])

    const past = await ImportedListing.create(importFields({ deadline: daysFromNow(-1) }))
    const pastRes = await api.post(`/api/admin/imported-listings/${past.id}/publish`).set(admin.auth).expect(400)
    assert.equal(pastRes.body.error.details[0].field, 'deadline')
    assert.equal(await Listing.countDocuments(), 0)

    await api.post(`/api/admin/imported-listings/${item.id}/publish`).set(admin.auth).send({ replaceDuplicate: 'yes' }).expect(400)
  })

  test('a duplicate: publish keeps the old listing unless replaceDuplicate, which removes it', async () => {
    const old1 = await createListing(null, { source: 'external', title: 'Old 1' })
    const old2 = await createListing(null, { source: 'external', title: 'Old 2' })
    const plain = await ImportedListing.create(importFields({ duplicateOf: old1._id }))
    const replace = await ImportedListing.create(importFields({ duplicateOf: old2._id }))

    await api.post(`/api/admin/imported-listings/${plain.id}/publish`).set(admin.auth).expect(201)
    assert.equal((await Listing.findById(old1._id)).status, 'open')

    await api.post(`/api/admin/imported-listings/${replace.id}/publish`).set(admin.auth).send({ replaceDuplicate: true }).expect(201)
    const removed = await Listing.findById(old2._id)
    assert.equal(removed.status, 'removed')
    assert.equal(removed.removedReason, 'Duplicate listing')
    assert.ok(await AuditLog.exists({ action: 'Duplicate resolved' }))
  })

  test('reject (also "keep existing") marks it rejected once', async () => {
    const item = await ImportedListing.create(importFields())
    const res = await api.post(`/api/admin/imported-listings/${item.id}/reject`).set(admin.auth).expect(200)
    assert.equal(res.body.status, 'rejected')
    assert.ok(await AuditLog.exists({ action: 'Imported listing rejected', details: 'Cloud Intern' }))
    await api.post(`/api/admin/imported-listings/${item.id}/reject`).set(admin.auth).expect(409)
    await api.post(`/api/admin/imported-listings/${item.id}/publish`).set(admin.auth).expect(409)
    await api.post(`/api/admin/imported-listings/${missingId}/reject`).set(admin.auth).expect(404)
  })

  test('401 and 403', async () => {
    const student = await createUser('student')
    const item = await ImportedListing.create(importFields())
    await api.get('/api/admin/imported-listings').expect(401)
    await api.get('/api/admin/imported-listings').set(student.auth).expect(403)
    await api.post(`/api/admin/imported-listings/${item.id}/publish`).set(student.auth).expect(403)
    await api.patch(`/api/admin/imported-listings/${item.id}`).set(student.auth).send({ city: 'Abha' }).expect(403)
  })
})
