import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'
import { api, clearDb, createListing, createUser, daysFromNow, startDb, stopDb } from './helpers.js'

const { default: Account } = await import('../src/models/Account.js')
const { default: Application } = await import('../src/models/Application.js')

before(startDb)
after(stopDb)
beforeEach(clearDb)

const PDF = Buffer.from('%PDF-1.4 resume')
const pdfUrl = `data:application/pdf;base64,${PDF.toString('base64')}`
const resume = { fileName: 'cv.pdf', dataUrl: pdfUrl, uploadedAt: new Date() }

describe('GET/PATCH /api/students/me (FR-S1)', () => {
  test('returns the profile; 401 without a token, 403 for other roles', async () => {
    const { auth } = await createUser('student', { profile: { skills: ['React'] } })
    const res = await api.get('/api/students/me').set(auth).expect(200)
    assert.deepEqual(res.body.skills, ['React'])
    await api.get('/api/students/me').expect(401)
    const company = await createUser('company')
    await api.get('/api/students/me').set(company.auth).expect(403)
  })

  test('updates the profile and copies a new name to the account', async () => {
    const { account, auth } = await createUser('student')
    const res = await api
      .patch('/api/students/me')
      .set(auth)
      .send({
        name: '  Nora A  ',
        phone: '+966 500000000',
        gpa: 4.5,
        gpaScale: 5,
        skills: ['SQL'],
        preferredCities: ['Riyadh'],
        preferredTypes: ['Internship'],
        graduationDate: '2027-06-01',
        notifyStatusUpdates: false,
        email: 'hacker@x.sa',
      })
      .expect(200)
    assert.equal(res.body.name, 'Nora A')
    assert.equal(res.body.gpa, 4.5)
    assert.equal(res.body.notifyStatusUpdates, false)
    assert.equal(res.body.email, account.email, 'email is not editable here')
    assert.equal(res.body.university, 'King Fahd University of Petroleum and Minerals', 'other fields are kept')
    assert.equal((await Account.findById(account._id)).name, 'Nora A')
  })

  test('GPA must fit its scale, even when only the scale changes', async () => {
    const { auth } = await createUser('student', { profile: { gpa: 4.5, gpaScale: 5 } })
    const res = await api.patch('/api/students/me').set(auth).send({ gpaScale: 4 }).expect(400)
    assert.deepEqual(res.body.error.details, [{ field: 'gpa', message: 'GPA must be between 0 and 4.' }])
    await api.patch('/api/students/me').set(auth).send({ gpa: 3.9, gpaScale: 4 }).expect(200)
  })

  test('rejects invalid fields with details', async () => {
    const { auth } = await createUser('student')
    const res = await api
      .patch('/api/students/me')
      .set(auth)
      .send({ name: ' ', phone: 'abc', gpa: 7, gpaScale: 3, academicLevel: 'PhD', preferredTypes: ['Job'], skills: 'React' })
      .expect(400)
    const fields = res.body.error.details.map((d) => d.field.split('.')[0]).sort()
    assert.deepEqual([...new Set(fields)], ['academicLevel', 'gpa', 'gpaScale', 'name', 'phone', 'preferredTypes', 'skills'])
  })
})

describe('resume upload and download (FR-S1)', () => {
  test('uploads, never returns the file in JSON, deletes', async () => {
    const { auth } = await createUser('student')
    const res = await api.put('/api/students/me/resume').set(auth).send({ fileName: 'cv.pdf', dataUrl: pdfUrl }).expect(200)
    assert.equal(res.body.resume.fileName, 'cv.pdf')
    assert.equal(res.body.resume.dataUrl, undefined)
    assert.ok(res.body.resume.uploadedAt)
    assert.equal((await api.get('/api/students/me').set(auth)).body.resume.dataUrl, undefined)

    const del = await api.delete('/api/students/me/resume').set(auth).expect(200)
    assert.equal(del.body.resume, null)
  })

  test('accepts only PDF data URLs up to 5 MB', async () => {
    const { auth } = await createUser('student')
    const png = await api.put('/api/students/me/resume').set(auth).send({ fileName: 'a.png', dataUrl: 'data:image/png;base64,AAAA' }).expect(400)
    assert.equal(png.body.error.details[0].message, 'Unsupported file type.')
    const big = `data:application/pdf;base64,${'A'.repeat(7 * 1024 * 1024)}`
    const res = await api.put('/api/students/me/resume').set(auth).send({ fileName: 'big.pdf', dataUrl: big }).expect(400)
    assert.match(res.body.error.details[0].message, /5 MB/)
    await api.put('/api/students/me/resume').set(auth).send({ dataUrl: pdfUrl }).expect(400)
  })

  test('the student, an admin and a company they applied to can download the PDF; others get 404', async () => {
    const { profile, auth } = await createUser('student', { profile: { resume } })
    const company = await createUser('company')
    const other = await createUser('company')
    const otherStudent = await createUser('student')
    const admin = await createUser('admin')
    const listing = await createListing(company.profile)
    await Application.create({ listingId: listing._id, studentId: profile._id })
    const url = `/api/students/${profile.id}/resume`

    for (const who of [auth, admin.auth, company.auth]) {
      const res = await api.get(url).set(who).buffer(true).expect(200)
      assert.equal(res.headers['content-type'], 'application/pdf')
      assert.match(res.headers['content-disposition'], /cv\.pdf/)
      assert.deepEqual(Buffer.from(res.body), PDF)
    }
    await api.get(url).set(other.auth).expect(404)
    await api.get(url).set(otherStudent.auth).expect(404)
    await api.get(url).expect(401)
    await api.get('/api/students/not-an-id/resume').set(auth).expect(400)
  })

  test('404 when the student has no resume', async () => {
    const { profile, auth } = await createUser('student')
    await api.get(`/api/students/${profile.id}/resume`).set(auth).expect(404)
  })
})

describe('GET /api/students/me/recommendations (FR-S3, FR-AI2)', () => {
  test('empty without a resume', async () => {
    const { auth } = await createUser('student')
    const company = await createUser('company')
    await createListing(company.profile)
    const res = await api.get('/api/students/me/recommendations').set(auth).expect(200)
    assert.deepEqual(res.body.data, [])
  })

  test('labels only, best first, skips applied/closed/expired listings, max 10', async () => {
    const { profile, auth } = await createUser('student', {
      profile: { resume, skills: ['JavaScript', 'React'], preferredCities: ['Riyadh'], preferredTypes: ['Co-op'] },
    })
    const company = await createUser('company')
    const strong = await createListing(company.profile, { title: 'Strong' })
    await createListing(company.profile, { title: 'Good', skills: ['React'], city: 'Jeddah', trainingType: 'Internship', majors: [], academicLevels: [] })
    await createListing(company.profile, { title: 'Ineligible', majors: ['Medicine'], skills: [] })
    await createListing(company.profile, { title: 'Closed', status: 'closed' })
    await createListing(company.profile, { title: 'Expired', deadline: daysFromNow(-1) })
    const applied = await createListing(company.profile, { title: 'Applied' })
    await Application.create({ listingId: applied._id, studentId: profile._id })
    for (let i = 0; i < 12; i++) await createListing(company.profile, { title: `Filler ${i}`, skills: ['React'], majors: [], academicLevels: [] })

    const res = await api.get('/api/students/me/recommendations').set(auth).expect(200)
    assert.equal(res.body.data.length, 10)
    assert.equal(res.body.data[0].listing.id, strong.id)
    assert.equal(res.body.data[0].label, 'Strong match')
    assert.equal(res.body.data[0].listing.company.name, company.profile.name)
    assert.equal(res.body.data[0].score, undefined, 'the score is never sent')
    const titles = res.body.data.map((r) => r.listing.title)
    for (const t of ['Closed', 'Expired', 'Applied', 'Ineligible']) assert.ok(!titles.includes(t), t)
    assert.ok(res.body.data.slice(1).every((r) => r.label === 'Good match'))
  })

  test('students only', async () => {
    const company = await createUser('company')
    await api.get('/api/students/me/recommendations').set(company.auth).expect(403)
  })
})
