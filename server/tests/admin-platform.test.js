import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'
import { api, clearDb, createListing, createUser, daysFromNow, startDb, stopDb } from './helpers.js'

const { default: Account } = await import('../src/models/Account.js')
const { default: Application } = await import('../src/models/Application.js')
const { default: AuditLog } = await import('../src/models/AuditLog.js')
const { default: ExternalSource } = await import('../src/models/ExternalSource.js')

before(startDb)
after(stopDb)
beforeEach(clearDb)

const missingId = '64b000000000000000000000'
let admin
beforeEach(async () => {
  admin = await createUser('admin')
})

describe('external sources (FR-AD5)', () => {
  test('lists sources and toggles / reschedules one with audit entries', async () => {
    const source = await ExternalSource.create({ name: 'LinkedIn Jobs', url: 'https://linkedin.com/jobs' })
    await ExternalSource.create({ name: 'Bayt', url: 'https://bayt.com', status: 'error', lastError: 'Timeout' })

    const list = await api.get('/api/admin/external-sources').set(admin.auth).expect(200)
    assert.deepEqual(list.body.data.map((s) => s.name), ['Bayt', 'LinkedIn Jobs'])

    const off = await api.patch(`/api/admin/external-sources/${source.id}`).set(admin.auth).send({ status: 'disabled' }).expect(200)
    assert.equal(off.body.status, 'disabled')
    assert.ok(await AuditLog.exists({ action: 'Source disabled', details: 'LinkedIn Jobs' }))

    const both = await api
      .patch(`/api/admin/external-sources/${source.id}`)
      .set(admin.auth)
      .send({ status: 'enabled', schedule: 'Every 6 hours' })
      .expect(200)
    assert.equal(both.body.status, 'enabled')
    assert.equal(both.body.schedule, 'Every 6 hours')
    assert.ok(await AuditLog.exists({ action: 'Source enabled' }))
    assert.ok(await AuditLog.exists({ action: 'Source schedule changed', details: 'LinkedIn Jobs - Every 6 hours' }))
  })

  test('validation, 404, 401 and 403', async () => {
    const source = await ExternalSource.create({ name: 'Bayt', url: 'https://bayt.com' })
    await api.patch(`/api/admin/external-sources/${source.id}`).set(admin.auth).send({ status: 'error' }).expect(400)
    await api.patch(`/api/admin/external-sources/${source.id}`).set(admin.auth).send({ schedule: 'Hourly' }).expect(400)
    await api.patch(`/api/admin/external-sources/${source.id}`).set(admin.auth).send({}).expect(400)
    await api.patch(`/api/admin/external-sources/${missingId}`).set(admin.auth).send({ status: 'disabled' }).expect(404)
    await api.get('/api/admin/external-sources').expect(401)
    const company = await createUser('company')
    await api.patch(`/api/admin/external-sources/${source.id}`).set(company.auth).send({ status: 'disabled' }).expect(403)
    assert.equal(await AuditLog.countDocuments(), 0)
  })
})

describe('statistics (FR-AD6)', () => {
  const backdate = (account, days) => Account.collection.updateOne({ _id: account._id }, { $set: { createdAt: daysFromNow(-days) } })

  test('counts for 7 days, 30 days and all time', async () => {
    const s1 = await createUser('student')
    const s2 = await createUser('student')
    const s3 = await createUser('student')
    await backdate(s2.account, 10)
    await backdate(s3.account, 100)
    const { profile: company } = await createUser('company')
    await createUser('company', { account: { status: 'pending' } })
    await createUser('company', { account: { status: 'pending' } })

    const open = await createListing(company)
    await createListing(company, { status: 'closed', postedAt: daysFromNow(-60) })
    await Application.create({ listingId: open._id, studentId: s1.account._id })
    await Application.create({ listingId: open._id, studentId: s2.account._id, status: 'Accepted' })
    await Application.create({ listingId: open._id, studentId: s3.account._id, status: 'Rejected', appliedAt: daysFromNow(-40) })

    const week = await api.get('/api/admin/stats?range=7').set(admin.auth).expect(200)
    assert.equal(week.body.students, 1)
    assert.equal(week.body.verifiedCompanies, 1)
    assert.equal(week.body.pendingCompanies, 2)
    assert.equal(week.body.activePostings, 1)
    assert.equal(week.body.newPostings, 1)
    assert.equal(week.body.applications, 2)
    assert.deepEqual(week.body.byStatus.find((b) => b.status === 'Accepted'), { status: 'Accepted', value: 1 })
    assert.equal(week.body.byStatus.length, 6)
    assert.equal(week.body.signups.length, 7)
    const today = week.body.signups.at(-1)
    assert.deepEqual([today.students, today.companies], [1, 3])

    const month = await api.get('/api/admin/stats').set(admin.auth).expect(200)
    assert.equal(month.body.range, '30')
    assert.equal(month.body.students, 2)
    assert.equal(month.body.signups.length, 30)
    assert.equal(month.body.signups.reduce((n, p) => n + p.students, 0), 2)

    const all = await api.get('/api/admin/stats?range=all').set(admin.auth).expect(200)
    assert.equal(all.body.students, 3)
    assert.equal(all.body.newPostings, 2)
    assert.equal(all.body.applications, 3)
    assert.ok(all.body.signups.length >= 15, 'weekly points back to the first sign-up')
    assert.equal(all.body.signups.reduce((n, p) => n + p.students + p.companies, 0), 6, 'admins are not counted')
  })

  test('empty platform, bad range, 401 and 403', async () => {
    const res = await api.get('/api/admin/stats?range=all').set(admin.auth).expect(200)
    assert.equal(res.body.applications, 0)
    assert.equal(res.body.signups.length, 1)
    await api.get('/api/admin/stats?range=90').set(admin.auth).expect(400)
    await api.get('/api/admin/stats').expect(401)
    await api.get('/api/admin/stats').set((await createUser('student')).auth).expect(403)
  })
})

describe('audit log', () => {
  test('newest first, paginated', async () => {
    for (const [i, action] of ['First', 'Second', 'Third'].entries()) {
      await AuditLog.create({ action, at: daysFromNow(i - 3) })
    }
    const res = await api.get('/api/admin/audit-log?limit=2').set(admin.auth).expect(200)
    assert.deepEqual(res.body.data.map((e) => e.action), ['Third', 'Second'])
    assert.deepEqual([res.body.total, res.body.totalPages], [3, 2])
    await api.get('/api/admin/audit-log?page=0').set(admin.auth).expect(400)
    await api.get('/api/admin/audit-log').set((await createUser('company')).auth).expect(403)
  })
})
