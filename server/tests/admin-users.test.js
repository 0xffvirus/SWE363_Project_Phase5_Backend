import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'
import { api, clearDb, createListing, createUser, startDb, stopDb } from './helpers.js'

const { default: Account } = await import('../src/models/Account.js')
const { default: Application } = await import('../src/models/Application.js')
const { default: AuditLog } = await import('../src/models/AuditLog.js')
const { default: Listing } = await import('../src/models/Listing.js')
const { default: Notification } = await import('../src/models/Notification.js')

before(startDb)
after(stopDb)
beforeEach(clearDb)

const missingId = '64b000000000000000000000'
let admin
beforeEach(async () => {
  admin = await createUser('admin', { account: { name: 'Admin One' } })
})

describe('admin access', () => {
  test('401 without a token, 403 for students and companies', async () => {
    const student = await createUser('student')
    const company = await createUser('company')
    for (const path of ['/api/admin/company-requests', '/api/admin/users', '/api/admin/listings', '/api/admin/stats', '/api/admin/audit-log']) {
      await api.get(path).expect(401)
      await api.get(path).set(student.auth).expect(403)
      await api.get(path).set(company.auth).expect(403)
    }
    await api.post(`/api/admin/users/${student.account.id}/suspend`).set(company.auth).send({ reason: 'x' }).expect(403)
  })
})

describe('company requests (FR-AD1)', () => {
  test('lists pending companies with their account, newest first, plus summary counts', async () => {
    const older = await createUser('company', { account: { status: 'pending' }, profile: { submittedAt: new Date('2026-01-01') } })
    const newer = await createUser('company', { account: { status: 'pending' }, profile: { submittedAt: new Date('2026-02-01') } })
    await createUser('company', { account: { status: 'rejected', rejectReason: 'Bad CR' } })
    await createUser('company')

    const res = await api.get('/api/admin/company-requests').set(admin.auth).expect(200)
    assert.deepEqual(res.body.data.map((r) => r.company.id), [newer.account.id, older.account.id])
    assert.equal(res.body.data[0].account.status, 'pending')
    assert.equal(res.body.data[0].account.passwordHash, undefined)
    assert.deepEqual(res.body.summary, { pending: 2, approvedThisMonth: 0, rejectedThisMonth: 0 })

    const rejected = await api.get('/api/admin/company-requests?status=rejected').set(admin.auth).expect(200)
    assert.equal(rejected.body.data.length, 1)
    assert.equal(rejected.body.data[0].account.rejectReason, 'Bad CR')

    const all = await api.get('/api/admin/company-requests?status=all').set(admin.auth).expect(200)
    assert.equal(all.body.data.length, 4)

    await api.get('/api/admin/company-requests?status=active').set(admin.auth).expect(400)
  })

  test('approve activates the company, notifies it and writes the audit log', async () => {
    const { account } = await createUser('company', { account: { status: 'pending', name: 'Aramco Digital' } })
    const res = await api.post(`/api/admin/company-requests/${account.id}/approve`).set(admin.auth).expect(200)
    assert.equal(res.body.status, 'active')

    const note = await Notification.findOne({ userId: account._id })
    assert.equal(note.title, 'Your company was approved')
    const log = await AuditLog.findOne({ action: 'Company approved' })
    assert.equal(log.details, 'Aramco Digital')
    assert.equal(log.byName, 'Admin One')

    const list = await api.get('/api/admin/company-requests').set(admin.auth).expect(200)
    assert.equal(list.body.summary.approvedThisMonth, 1)

    // already active
    await api.post(`/api/admin/company-requests/${account.id}/approve`).set(admin.auth).expect(409)
  })

  test('reject needs a reason, stores it and notifies the company', async () => {
    const { account } = await createUser('company', { account: { status: 'pending', name: 'Fake Co' } })
    const bad = await api.post(`/api/admin/company-requests/${account.id}/reject`).set(admin.auth).send({ reason: '  ' }).expect(400)
    assert.equal(bad.body.error.details[0].field, 'reason')

    const res = await api
      .post(`/api/admin/company-requests/${account.id}/reject`)
      .set(admin.auth)
      .send({ reason: 'CR number does not match' })
      .expect(200)
    assert.equal(res.body.status, 'rejected')
    assert.equal(res.body.rejectReason, 'CR number does not match')
    assert.equal((await Notification.findOne({ userId: account._id })).message, 'CR number does not match')
    assert.equal((await AuditLog.findOne({ action: 'Company rejected' })).details, 'Fake Co - CR number does not match')

    // rejecting twice is a conflict, but a rejected company can still be approved later
    await api.post(`/api/admin/company-requests/${account.id}/reject`).set(admin.auth).send({ reason: 'Again' }).expect(409)
    const approved = await api.post(`/api/admin/company-requests/${account.id}/approve`).set(admin.auth).expect(200)
    assert.equal(approved.body.rejectReason, '')
  })

  test('404 for unknown ids and non-company accounts, 400 for bad ids', async () => {
    const student = await createUser('student', { account: { status: 'pending' } })
    await api.post(`/api/admin/company-requests/${missingId}/approve`).set(admin.auth).expect(404)
    await api.post(`/api/admin/company-requests/${student.account.id}/approve`).set(admin.auth).expect(404)
    await api.post(`/api/admin/company-requests/${missingId}/reject`).set(admin.auth).send({ reason: 'x' }).expect(404)
    await api.post('/api/admin/company-requests/nope/approve').set(admin.auth).expect(400)
  })
})

describe('users (FR-AD2)', () => {
  test('lists students and companies (never admins), filtered, searched and paginated', async () => {
    await createUser('student', { account: { name: 'Nora Alqahtani', email: 'nora@iau.edu.sa' } })
    await createUser('student', { account: { name: 'Omar', status: 'suspended' } })
    await createUser('company', { account: { name: 'STC (Saudi Telecom)' } })

    const all = await api.get('/api/admin/users').set(admin.auth).expect(200)
    assert.equal(all.body.total, 3)
    assert.ok(all.body.data.every((u) => u.role !== 'admin'))
    assert.equal(all.body.data[0].name, 'STC (Saudi Telecom)', 'newest first')

    const students = await api.get('/api/admin/users?role=student&status=active').set(admin.auth).expect(200)
    assert.deepEqual(students.body.data.map((u) => u.name), ['Nora Alqahtani'])

    const byEmail = await api.get('/api/admin/users?q=IAU.EDU').set(admin.auth).expect(200)
    assert.equal(byEmail.body.total, 1)

    // regex characters are matched literally
    const literal = await api.get(`/api/admin/users?q=${encodeURIComponent('(Saudi')}`).set(admin.auth).expect(200)
    assert.equal(literal.body.total, 1)
    const wildcard = await api.get('/api/admin/users?q=.*').set(admin.auth).expect(200)
    assert.equal(wildcard.body.total, 0)

    const page = await api.get('/api/admin/users?limit=2&page=2').set(admin.auth).expect(200)
    assert.deepEqual([page.body.data.length, page.body.page, page.body.limit, page.body.totalPages], [1, 2, 2, 2])

    await api.get('/api/admin/users?role=admin').set(admin.auth).expect(400)
    await api.get('/api/admin/users?limit=500').set(admin.auth).expect(400)
  })

  test('suspending a student archives their applications and locks them out; reactivating restores', async () => {
    const student = await createUser('student', { account: { name: 'Nora' } })
    const { profile: company } = await createUser('company')
    const listing = await createListing(company)
    await Application.create({ listingId: listing._id, studentId: student.account._id })

    await api.post(`/api/admin/users/${student.account.id}/suspend`).set(admin.auth).send({}).expect(400)
    const res = await api.post(`/api/admin/users/${student.account.id}/suspend`).set(admin.auth).send({ reason: 'Spam' }).expect(200)
    assert.equal(res.body.status, 'suspended')
    assert.equal(res.body.suspendReason, 'Spam')
    assert.equal((await Application.findOne()).archived, true)
    assert.equal((await AuditLog.findOne({ action: 'Account suspended' })).details, 'Nora (Student) - Spam')
    await api.get('/api/auth/me').set(student.auth).expect(403)

    await api.post(`/api/admin/users/${student.account.id}/suspend`).set(admin.auth).send({ reason: 'Again' }).expect(409)

    const back = await api.post(`/api/admin/users/${student.account.id}/reactivate`).set(admin.auth).expect(200)
    assert.equal(back.body.status, 'active')
    assert.equal(back.body.suspendReason, '')
    assert.equal((await Application.findOne()).archived, false)
    assert.ok(await AuditLog.exists({ action: 'Account reactivated' }))
    await api.get('/api/auth/me').set(student.auth).expect(200)

    await api.post(`/api/admin/users/${student.account.id}/reactivate`).set(admin.auth).expect(409)
  })

  test('suspending a company removes its open and closed postings; reactivating puts each status back', async () => {
    const { account, profile } = await createUser('company')
    const open = await createListing(profile)
    const closed = await createListing(profile, { status: 'closed' })
    const removed = await createListing(profile, { status: 'removed', removedReason: 'Spam' })

    await api.post(`/api/admin/users/${account.id}/suspend`).set(admin.auth).send({ reason: 'Fraud' }).expect(200)
    for (const l of await Listing.find({ _id: { $in: [open._id, closed._id] } })) {
      assert.equal(l.status, 'removed')
      assert.equal(l.removedReason, 'Account suspended')
    }
    assert.equal((await Listing.findById(removed._id)).removedReason, 'Spam')

    await api.post(`/api/admin/users/${account.id}/reactivate`).set(admin.auth).expect(200)
    const after = new Map((await Listing.find()).map((l) => [l.id, l]))
    assert.equal(after.get(open.id).status, 'open')
    assert.equal(after.get(closed.id).status, 'closed')
    assert.equal(after.get(closed.id).removedReason, '')
    assert.equal(after.get(closed.id).suspendedFrom, null)
    assert.equal(after.get(removed.id).status, 'removed', 'postings removed before the suspension stay removed')
  })

  test('admins cannot be suspended (including yourself); unknown ids are 404', async () => {
    const other = await createUser('admin')
    await api.post(`/api/admin/users/${admin.account.id}/suspend`).set(admin.auth).send({ reason: 'x' }).expect(403)
    await api.post(`/api/admin/users/${other.account.id}/suspend`).set(admin.auth).send({ reason: 'x' }).expect(403)
    await api.post(`/api/admin/users/${other.account.id}/reactivate`).set(admin.auth).expect(403)
    assert.equal((await Account.findById(other.account._id)).status, 'active')
    await api.post(`/api/admin/users/${missingId}/suspend`).set(admin.auth).send({ reason: 'x' }).expect(404)
    await api.post(`/api/admin/users/${missingId}/reactivate`).set(admin.auth).expect(404)
  })
})
