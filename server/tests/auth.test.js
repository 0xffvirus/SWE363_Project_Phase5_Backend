import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'
import { api, clearDb, createUser, startDb, stopDb } from './helpers.js'

const { default: Account } = await import('../src/models/Account.js')
const { default: Notification } = await import('../src/models/Notification.js')

before(startDb)
after(stopDb)
beforeEach(clearDb)

const student = { name: 'Nora Alqahtani', email: 'Nora@IAU.edu.sa', password: 'Student123', university: 'IAU', major: 'Computer Science' }
const company = {
  companyName: 'Aramco Digital',
  crNumber: '2051234567',
  industry: 'Technology',
  city: 'Riyadh',
  email: 'hr@aramcodigital.sa',
  contactPerson: 'Sara',
  phone: '+966500000000',
  password: 'Company123',
}

describe('student registration and email verification (FR-A1)', () => {
  test('registers an unverified student, blocks login until verified, then logs in', async () => {
    const res = await api.post('/api/auth/register/student').send(student).expect(201)
    assert.equal(res.body.user.status, 'unverified')
    assert.equal(res.body.user.email, 'nora@iau.edu.sa', 'email is stored lower-case')
    assert.equal(res.body.user.passwordHash, undefined, 'password hash never leaves the server')
    assert.match(res.body.verifyToken, /^[a-f\d]{64}$/)

    const blocked = await api.post('/api/auth/login').send({ email: student.email, password: student.password }).expect(403)
    assert.match(blocked.body.error.message, /verify your email/)

    const verified = await api.post('/api/auth/verify-email').send({ token: res.body.verifyToken }).expect(200)
    assert.equal(verified.body.user.status, 'active')
    assert.equal(verified.body.profile.university, 'IAU')

    // the token works only once
    await api.post('/api/auth/verify-email').send({ token: res.body.verifyToken }).expect(400)

    const login = await api.post('/api/auth/login').send({ email: student.email, password: student.password }).expect(200)
    assert.ok(login.body.token)
  })

  test('rejects a duplicate email with 409', async () => {
    await api.post('/api/auth/register/student').send(student).expect(201)
    const res = await api.post('/api/auth/register/student').send(student).expect(409)
    assert.equal(res.body.error.details[0].field, 'email')
  })

  test('validates every field and reports each problem', async () => {
    const res = await api
      .post('/api/auth/register/student')
      .send({ name: '', email: 'not-an-email', password: 'short', university: 'IAU' })
      .expect(400)
    const fields = res.body.error.details.map((d) => d.field).sort()
    assert.deepEqual(fields, ['email', 'major', 'name', 'password'])
  })
})

describe('company registration (FR-A2)', () => {
  test('creates a pending company that can log in and notifies admins', async () => {
    const admin = await createUser('admin')
    const res = await api.post('/api/auth/register/company').send(company).expect(201)
    assert.equal(res.body.user.status, 'pending')
    assert.equal(res.body.profile.crNumber, company.crNumber)
    assert.ok(res.body.token)
    assert.equal(await Notification.countDocuments({ userId: admin.account._id }), 1)
  })

  test('rejects a CR number that is not 10 digits or already used', async () => {
    await api.post('/api/auth/register/company').send({ ...company, crNumber: '123' }).expect(400)
    await api.post('/api/auth/register/company').send(company).expect(201)
    const res = await api.post('/api/auth/register/company').send({ ...company, email: 'other@co.sa' }).expect(409)
    assert.equal(res.body.error.details[0].field, 'crNumber')
  })
})

describe('login (FR-A3)', () => {
  test('5 wrong passwords lock the account for 15 minutes', async () => {
    const { account } = await createUser('student', { account: { email: 'lock@test.sa' } })
    for (let i = 0; i < 4; i++) {
      await api.post('/api/auth/login').send({ email: 'lock@test.sa', password: 'Wrong1234' }).expect(401)
    }
    await api.post('/api/auth/login').send({ email: 'lock@test.sa', password: 'Wrong1234' }).expect(423)
    // even the right password is refused while locked
    await api.post('/api/auth/login').send({ email: 'lock@test.sa', password: 'Password123' }).expect(423)
    const locked = await Account.findById(account._id)
    assert.ok(locked.lockedUntil > new Date())
  })

  test('parallel wrong guesses still lock the account', async () => {
    const { account } = await createUser('student', { account: { email: 'burst@test.sa' } })
    await Promise.all(
      Array.from({ length: 8 }, () => api.post('/api/auth/login').send({ email: 'burst@test.sa', password: 'Wrong1234' })),
    )
    assert.ok((await Account.findById(account._id)).lockedUntil > new Date())
  })

  test('unknown email gives the same message as a wrong password', async () => {
    await createUser('student', { account: { email: 'real@test.sa' } })
    const unknown = await api.post('/api/auth/login').send({ email: 'nobody@test.sa', password: 'Password123' }).expect(401)
    const wrong = await api.post('/api/auth/login').send({ email: 'real@test.sa', password: 'Wrong1234' }).expect(401)
    assert.deepEqual(unknown.body, wrong.body)
  })

  test('suspended accounts cannot log in and their old tokens stop working', async () => {
    const { account, auth } = await createUser('student', { account: { email: 'sus@test.sa' } })
    await api.get('/api/auth/me').set(auth).expect(200)
    await Account.updateOne({ _id: account._id }, { status: 'suspended' })
    await api.post('/api/auth/login').send({ email: 'sus@test.sa', password: 'Password123' }).expect(403)
    await api.get('/api/auth/me').set(auth).expect(403)
  })
})

describe('session', () => {
  test('GET /me needs a valid token', async () => {
    await api.get('/api/auth/me').expect(401)
    await api.get('/api/auth/me').set('Authorization', 'Bearer not-a-jwt').expect(401)
  })

  test('GET /me returns the account and its profile', async () => {
    const { auth } = await createUser('company')
    const res = await api.get('/api/auth/me').set(auth).expect(200)
    assert.equal(res.body.user.role, 'company')
    assert.ok(res.body.profile.crNumber)
  })
})

describe('password reset and change (FR-A4)', () => {
  test('reset link works once and old sessions are signed out', async () => {
    const { auth } = await createUser('student', { account: { email: 'reset@test.sa' } })
    const forgot = await api.post('/api/auth/forgot-password').send({ email: 'reset@test.sa' }).expect(200)
    assert.ok(forgot.body.resetToken)

    await api.post('/api/auth/reset-password').send({ token: forgot.body.resetToken, password: 'weak' }).expect(400)
    await api.post('/api/auth/reset-password').send({ token: forgot.body.resetToken, password: 'NewPass123' }).expect(200)
    await api.post('/api/auth/reset-password').send({ token: forgot.body.resetToken, password: 'NewPass123' }).expect(400)

    await api.get('/api/auth/me').set(auth).expect(401)
    await api.post('/api/auth/login').send({ email: 'reset@test.sa', password: 'NewPass123' }).expect(200)
  })

  test('forgot-password does not reveal whether an email exists', async () => {
    const res = await api.post('/api/auth/forgot-password').send({ email: 'ghost@test.sa' }).expect(200)
    assert.equal(res.body.resetToken, undefined)
    assert.match(res.body.message, /If an account exists/)
  })

  test('change password needs the current password', async () => {
    const { auth } = await createUser('student', { account: { email: 'change@test.sa' } })
    await api.patch('/api/auth/password').set(auth).send({ currentPassword: 'Wrong1234', newPassword: 'NewPass123' }).expect(400)
    const res = await api.patch('/api/auth/password').set(auth).send({ currentPassword: 'Password123', newPassword: 'NewPass123' }).expect(200)
    await api.get('/api/auth/me').set({ Authorization: `Bearer ${res.body.token}` }).expect(200)
  })
})
