import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'
import { api, clearDb, createUser, daysFromNow, startDb, stopDb } from './helpers.js'

before(startDb)
after(stopDb)
beforeEach(clearDb)

const base = { company: 'Google', title: 'Business Analyst Intern', appliedAt: '2026-11-01' }

describe('external applications (FR-S9)', () => {
  test('creates with defaults and a first history entry; lists mine newest first', async () => {
    const { auth } = await createUser('student')
    const res = await api.post('/api/external-applications').set(auth).send(base).expect(201)
    assert.equal(res.body.status, 'Applied')
    assert.equal(res.body.link, '')
    assert.deepEqual(res.body.history.map((h) => h.status), ['Applied'])
    assert.equal(res.body.history[0].at, res.body.appliedAt)

    await api
      .post('/api/external-applications')
      .set(auth)
      .send({ ...base, title: 'Newer', appliedAt: daysFromNow(-1).toISOString(), status: 'Under Review', link: 'https://careers.google.com/1', notes: 'Referral' })
      .expect(201)
    const list = await api.get('/api/external-applications').set(auth).expect(200)
    assert.deepEqual(list.body.data.map((e) => e.title), ['Newer', base.title])
  })

  test('validates required fields, link, future dates and status', async () => {
    const { auth } = await createUser('student')
    const res = await api
      .post('/api/external-applications')
      .set(auth)
      .send({ company: ' ', link: 'ftp://x', appliedAt: daysFromNow(2).toISOString(), status: 'Hired' })
      .expect(400)
    const byField = Object.fromEntries(res.body.error.details.map((d) => [d.field, d.message]))
    assert.equal(byField.company, 'Company is required.')
    assert.equal(byField.title, 'Role title is required.')
    assert.equal(byField.link, 'Enter a valid link starting with https://')
    assert.equal(byField.appliedAt, 'Date cannot be in the future.')
    assert.ok(byField.status)
  })

  test('PATCH updates fields; a status change is added to the history', async () => {
    const { auth } = await createUser('student')
    const { body: ext } = await api.post('/api/external-applications').set(auth).send(base).expect(201)
    const notes = await api.patch(`/api/external-applications/${ext.id}`).set(auth).send({ notes: 'Called HR', status: 'Applied' }).expect(200)
    assert.equal(notes.body.notes, 'Called HR')
    assert.equal(notes.body.history.length, 1, 'same status adds nothing')

    const res = await api.patch(`/api/external-applications/${ext.id}`).set(auth).send({ status: 'Short-Listed' }).expect(200)
    assert.equal(res.body.status, 'Short-Listed')
    assert.equal(res.body.notes, 'Called HR', 'other fields are kept')
    assert.deepEqual(res.body.history.map((h) => [h.status, h.note]), [['Applied', ''], ['Short-Listed', 'Updated by you']])
    await api.patch(`/api/external-applications/${ext.id}`).set(auth).send({ appliedAt: daysFromNow(3).toISOString() }).expect(400)
  })

  test('GET/PATCH/DELETE someone else\'s record is 404', async () => {
    const owner = await createUser('student')
    const other = await createUser('student')
    const { body: ext } = await api.post('/api/external-applications').set(owner.auth).send(base).expect(201)
    await api.get(`/api/external-applications/${ext.id}`).set(other.auth).expect(404)
    await api.patch(`/api/external-applications/${ext.id}`).set(other.auth).send({ notes: 'x' }).expect(404)
    await api.delete(`/api/external-applications/${ext.id}`).set(other.auth).expect(404)
    assert.deepEqual((await api.get('/api/external-applications').set(other.auth)).body.data, [])

    await api.get(`/api/external-applications/${ext.id}`).set(owner.auth).expect(200)
    await api.delete(`/api/external-applications/${ext.id}`).set(owner.auth).expect(204)
    await api.get(`/api/external-applications/${ext.id}`).set(owner.auth).expect(404)
  })

  test('401 without a token, 403 for companies', async () => {
    const company = await createUser('company')
    await api.get('/api/external-applications').expect(401)
    await api.post('/api/external-applications').set(company.auth).send(base).expect(403)
  })
})
