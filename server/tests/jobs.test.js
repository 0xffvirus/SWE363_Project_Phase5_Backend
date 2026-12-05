import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'
import { clearDb, createListing, createUser, daysFromNow, startDb, stopDb } from './helpers.js'

const { default: Application } = await import('../src/models/Application.js')
const { default: Listing } = await import('../src/models/Listing.js')
const { default: Notification } = await import('../src/models/Notification.js')
const { default: SavedListing } = await import('../src/models/SavedListing.js')
const { default: Student } = await import('../src/models/Student.js')
const { runSystemJobs } = await import('../src/services/jobs.js')
const { setApplicationStatus } = await import('../src/services/applications.js')

before(startDb)
after(stopDb)
beforeEach(clearDb)

describe('system jobs', () => {
  test('FR-SYS1 + FR-SYS3: closes expired postings and moves Applied to Under Review', async () => {
    const { profile: company } = await createUser('company')
    const { profile: student } = await createUser('student')
    const expired = await createListing(company, { deadline: daysFromNow(-1) })
    const open = await createListing(company)
    const app = await Application.create({ listingId: expired._id, studentId: student._id, history: [{ status: 'Applied' }] })

    const result = await runSystemJobs()
    assert.equal(result.closed, 1)
    assert.equal((await Listing.findById(expired._id)).status, 'closed')
    assert.equal((await Listing.findById(open._id)).status, 'open')

    const updated = await Application.findById(app._id)
    assert.equal(updated.status, 'Under Review')
    assert.equal(updated.history.at(-1).note, 'Deadline passed')
    assert.equal(await Notification.countDocuments({ userId: student._id, type: 'status' }), 1)
    assert.equal(await Notification.countDocuments({ userId: company._id, title: 'Posting closed' }), 1)
  })

  test('FR-SYS2: one reminder 2 days before the deadline, not if applied or switched off', async () => {
    const { profile: company } = await createUser('company')
    const { profile: a } = await createUser('student')
    const { profile: b } = await createUser('student')
    const { profile: c } = await createUser('student')
    const soon = await createListing(company, { deadline: daysFromNow(1.5) })
    const later = await createListing(company, { deadline: daysFromNow(10) })

    await SavedListing.create([
      { studentId: a._id, listingId: soon._id, reminder: true },
      { studentId: a._id, listingId: later._id, reminder: true },
      { studentId: b._id, listingId: soon._id, reminder: true },
      { studentId: c._id, listingId: soon._id, reminder: false },
    ])
    await Application.create({ listingId: soon._id, studentId: b._id })

    assert.equal((await runSystemJobs()).reminders, 1)
    assert.equal(await Notification.countDocuments({ userId: a._id, type: 'reminder' }), 1)
    assert.equal(await Notification.countDocuments({ type: 'reminder' }), 1)

    // running again does not send it twice
    assert.equal((await runSystemJobs()).reminders, 0)
  })
})

describe('setApplicationStatus', () => {
  test('never changes withdrawn applications and respects the notification setting', async () => {
    const { profile: company } = await createUser('company')
    const { profile: quiet } = await createUser('student')
    const { profile: other } = await createUser('student')
    await Student.updateOne({ _id: quiet._id }, { notifyStatusUpdates: false })
    const listing = await createListing(company)
    const a1 = await Application.create({ listingId: listing._id, studentId: quiet._id })
    const a2 = await Application.create({ listingId: listing._id, studentId: other._id, status: 'Withdrawn' })

    const changed = await setApplicationStatus([a1._id, a2._id], 'Short-Listed')
    assert.deepEqual(changed.map(String), [String(a1._id)])
    assert.equal((await Application.findById(a2._id)).status, 'Withdrawn')
    assert.equal(await Notification.countDocuments(), 0, 'quiet student is not notified')
  })
})
