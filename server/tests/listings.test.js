import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'
import { api, clearDb, createListing, createUser, daysFromNow, startDb, stopDb } from './helpers.js'

before(startDb)
after(stopDb)
beforeEach(clearDb)

async function fixtures() {
  const { profile: aramco } = await createUser('company', { profile: { name: 'Aramco Digital' } })
  const { profile: stc } = await createUser('company', { profile: { name: 'STC' } })
  const swe = await createListing(aramco, { title: 'Software Engineering Co-op', skills: ['React', 'Node.js'], postedAt: daysFromNow(-1) })
  const data = await createListing(stc, {
    title: 'Data Analyst Intern',
    trainingType: 'Internship',
    city: 'Jeddah',
    workMode: 'Remote',
    majors: ['Data Science'],
    skills: ['SQL', 'Python'],
    durationWeeks: 8,
    paid: false,
    startDate: daysFromNow(20),
    deadline: daysFromNow(5),
    postedAt: daysFromNow(-3),
  })
  await createListing(aramco, { title: 'Closed Posting', status: 'closed' })
  await createListing(aramco, { title: 'Removed Posting', status: 'removed' })
  await createListing(aramco, { title: 'Expired Posting', deadline: daysFromNow(-1) })
  return { aramco, swe, data }
}

describe('GET /api/listings (FR-G1, FR-S2)', () => {
  test('lists only open listings before their deadline, newest first, with the company', async () => {
    await fixtures()
    const res = await api.get('/api/listings').expect(200)
    assert.deepEqual(res.body.data.map((l) => l.title), ['Software Engineering Co-op', 'Data Analyst Intern'])
    assert.equal(res.body.total, 2)
    assert.equal(res.body.data[0].company.name, 'Aramco Digital')
    assert.ok(res.body.data[0].id)
    assert.equal(res.body.data[0]._id, undefined)
  })

  test('keyword search matches title, skills and company name', async () => {
    await fixtures()
    const bySkill = await api.get('/api/listings').query({ q: 'python' }).expect(200)
    assert.deepEqual(bySkill.body.data.map((l) => l.title), ['Data Analyst Intern'])
    const byCompany = await api.get('/api/listings').query({ q: 'aramco' }).expect(200)
    assert.deepEqual(byCompany.body.data.map((l) => l.title), ['Software Engineering Co-op'])
  })

  test('each filter narrows the results', async () => {
    await fixtures()
    const cases = [
      [{ type: 'Internship' }, 'Data Analyst Intern'],
      [{ city: 'Riyadh' }, 'Software Engineering Co-op'],
      [{ mode: 'Remote' }, 'Data Analyst Intern'],
      [{ major: 'Data Science' }, 'Data Analyst Intern'],
      [{ pay: 'Paid' }, 'Software Engineering Co-op'],
      [{ pay: 'Unpaid' }, 'Data Analyst Intern'],
      [{ duration: 'short' }, 'Data Analyst Intern'],
      [{ duration: 'long' }, 'Software Engineering Co-op'],
      [{ start: '30' }, 'Data Analyst Intern'],
    ]
    for (const [query, title] of cases) {
      const res = await api.get('/api/listings').query(query).expect(200)
      assert.deepEqual(res.body.data.map((l) => l.title), [title], JSON.stringify(query))
    }
  })

  test('sorts by closest deadline and paginates', async () => {
    await fixtures()
    const res = await api.get('/api/listings').query({ sort: 'deadline', limit: 1, page: 1 }).expect(200)
    assert.equal(res.body.data[0].title, 'Data Analyst Intern')
    assert.equal(res.body.totalPages, 2)
    const page2 = await api.get('/api/listings').query({ sort: 'deadline', limit: 1, page: 2 }).expect(200)
    assert.equal(page2.body.data[0].title, 'Software Engineering Co-op')
  })

  test('rejects bad query values', async () => {
    const res = await api.get('/api/listings').query({ duration: 'forever', limit: 500, sort: 'random' }).expect(400)
    assert.deepEqual(res.body.error.details.map((d) => d.field).sort(), ['duration', 'limit', 'sort'])
  })
})

describe('GET /api/listings/:id', () => {
  test('returns a listing with its company, including closed ones', async () => {
    const { swe } = await fixtures()
    const res = await api.get(`/api/listings/${swe.id}`).expect(200)
    assert.equal(res.body.title, 'Software Engineering Co-op')
    assert.equal(res.body.company.name, 'Aramco Digital')
  })

  test('404 for removed or unknown listings, 400 for a malformed id', async () => {
    const { aramco } = await fixtures()
    const removed = await createListing(aramco, { status: 'removed' })
    await api.get(`/api/listings/${removed.id}`).expect(404)
    await api.get('/api/listings/64b000000000000000000000').expect(404)
    await api.get('/api/listings/not-an-id').expect(400)
  })
})

describe('app-level errors', () => {
  test('unknown routes return a JSON 404', async () => {
    const res = await api.get('/api/nope').expect(404)
    assert.match(res.body.error.message, /not found/)
  })

  test('malformed JSON returns 400', async () => {
    const res = await api.post('/api/auth/login').set('Content-Type', 'application/json').send('{"email":').expect(400)
    assert.match(res.body.error.message, /not valid JSON/)
  })

  test('health check', async () => {
    const res = await api.get('/api/health').expect(200)
    assert.equal(res.body.status, 'ok')
  })
})
