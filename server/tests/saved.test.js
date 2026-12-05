import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'
import { api, clearDb, createListing, createUser, daysFromNow, startDb, stopDb } from './helpers.js'

const { default: SavedListing } = await import('../src/models/SavedListing.js')

before(startDb)
after(stopDb)
beforeEach(clearDb)

async function fixtures() {
  const student = await createUser('student')
  const company = await createUser('company')
  const listing = await createListing(company.profile)
  return { student, company, listing }
}

describe('saved listings (FR-S7)', () => {
  test('save is idempotent, reminder on by default, list shows the listing + company newest first', async () => {
    const { student, company, listing } = await fixtures()
    const older = await createListing(company.profile, { title: 'Older' })
    await SavedListing.create({ studentId: student.account._id, listingId: older._id, savedAt: daysFromNow(-1) })

    const first = await api.put(`/api/saved/${listing.id}`).set(student.auth).expect(200)
    assert.equal(first.body.reminder, true)
    assert.equal(first.body.listing.title, listing.title)
    const again = await api.put(`/api/saved/${listing.id}`).set(student.auth).expect(200)
    assert.equal(again.body.id, first.body.id)
    assert.equal(again.body.savedAt, first.body.savedAt)

    const res = await api.get('/api/saved').set(student.auth).expect(200)
    assert.deepEqual(res.body.data.map((s) => s.listing.title), [listing.title, 'Older'])
    assert.equal(res.body.data[0].listing.company.name, company.profile.name)
  })

  test('save can set the reminder; PATCH toggles it; DELETE unsaves', async () => {
    const { student, listing } = await fixtures()
    const saved = await api.put(`/api/saved/${listing.id}`).set(student.auth).send({ reminder: false }).expect(200)
    assert.equal(saved.body.reminder, false)
    const on = await api.patch(`/api/saved/${listing.id}`).set(student.auth).send({ reminder: true }).expect(200)
    assert.equal(on.body.reminder, true)
    await api.delete(`/api/saved/${listing.id}`).set(student.auth).expect(204)
    await api.delete(`/api/saved/${listing.id}`).set(student.auth).expect(404)
    await api.patch(`/api/saved/${listing.id}`).set(student.auth).send({ reminder: true }).expect(404)
  })

  test('only my own saved rows; others get 404 and do not see them', async () => {
    const { student, listing } = await fixtures()
    await api.put(`/api/saved/${listing.id}`).set(student.auth).expect(200)
    const other = await createUser('student')
    assert.deepEqual((await api.get('/api/saved').set(other.auth).expect(200)).body.data, [])
    await api.patch(`/api/saved/${listing.id}`).set(other.auth).send({ reminder: false }).expect(404)
    await api.delete(`/api/saved/${listing.id}`).set(other.auth).expect(404)
    assert.equal(await SavedListing.countDocuments(), 1)
  })

  test('missing or removed listings are 404; bad input is 400', async () => {
    const { student, company } = await fixtures()
    const removed = await createListing(company.profile, { status: 'removed' })
    await api.put(`/api/saved/${removed.id}`).set(student.auth).expect(404)
    await api.put('/api/saved/0123456789abcdef01234567').set(student.auth).expect(404)
    await api.put('/api/saved/bad').set(student.auth).expect(400)
    const { listing } = await fixtures()
    await api.put(`/api/saved/${listing.id}`).set(student.auth).expect(200)
    const res = await api.patch(`/api/saved/${listing.id}`).set(student.auth).send({ reminder: 'yes' }).expect(400)
    assert.equal(res.body.error.details[0].field, 'reminder')
  })

  test('401 without a token, 403 for companies', async () => {
    const { company } = await fixtures()
    await api.get('/api/saved').expect(401)
    await api.get('/api/saved').set(company.auth).expect(403)
  })
})
