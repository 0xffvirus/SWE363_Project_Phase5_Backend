import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'
import { api, clearDb, createUser, startDb, stopDb } from './helpers.js'

const { default: Notification } = await import('../src/models/Notification.js')

before(startDb)
after(stopDb)
beforeEach(clearDb)

const note = (userId, i, fields = {}) => ({ userId, title: `Note ${i}`, createdAt: new Date(Date.UTC(2026, 0, i + 1)), ...fields })

describe('notifications (FR-S10), every role', () => {
  test('lists mine newest first, paginated, with the unread count', async () => {
    const { account, auth } = await createUser('company')
    const other = await createUser('student')
    await Notification.insertMany([note(account._id, 1), note(account._id, 2, { read: true }), note(account._id, 3), note(other.account._id, 4)])

    const res = await api.get('/api/notifications?limit=2').set(auth).expect(200)
    assert.deepEqual(res.body.data.map((n) => n.title), ['Note 3', 'Note 2'])
    assert.equal(res.body.total, 3)
    assert.equal(res.body.totalPages, 2)
    assert.equal(res.body.unreadCount, 2)

    const unread = await api.get('/api/notifications?unread=true').set(auth).expect(200)
    assert.deepEqual(unread.body.data.map((n) => n.title), ['Note 3', 'Note 1'])
    await api.get('/api/notifications?limit=500').set(auth).expect(400)
  })

  test('marks one read, marks all read, deletes; only my own', async () => {
    const { account, auth } = await createUser('student')
    const admin = await createUser('admin')
    const [a, b] = await Notification.insertMany([note(account._id, 1), note(account._id, 2)])
    const [theirs] = await Notification.insertMany([note(admin.account._id, 3)])

    const read = await api.patch(`/api/notifications/${a.id}/read`).set(auth).expect(200)
    assert.equal(read.body.read, true)
    await api.patch(`/api/notifications/${theirs.id}/read`).set(auth).expect(404)
    await api.delete(`/api/notifications/${theirs.id}`).set(auth).expect(404)

    const all = await api.post('/api/notifications/read-all').set(auth).expect(200)
    assert.equal(all.body.updated, 1)
    assert.equal((await Notification.findById(theirs._id)).read, false, "other users' notes are untouched")

    await api.delete(`/api/notifications/${b.id}`).set(auth).expect(204)
    await api.delete(`/api/notifications/${b.id}`).set(auth).expect(404)
    await api.patch('/api/notifications/bad/read').set(auth).expect(400)
    const res = await api.get('/api/notifications').set(admin.auth).expect(200)
    assert.equal(res.body.unreadCount, 1)
  })

  test('401 without a token', async () => {
    await api.get('/api/notifications').expect(401)
    await api.post('/api/notifications/read-all').expect(401)
  })
})
