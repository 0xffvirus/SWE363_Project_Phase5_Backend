import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { api, startDb, stopDb } from './helpers.js'

const { seedDatabase } = await import('../scripts/seed.js')
const { default: Application } = await import('../src/models/Application.js')
const { default: Listing } = await import('../src/models/Listing.js')

before(startDb)
after(stopDb)

test('the demo seed loads and its demo logins work', async () => {
  const counts = await seedDatabase()
  assert.ok(counts.listings > 0 && counts.applications > 0)

  for (const [email, password] of [
    ['nora@iau.edu.sa', 'Student123'],
    ['hr@aramcodigital.sa', 'Company123'],
    ['admin@internconnect.sa', 'Admin1234'],
  ]) {
    await api.post('/api/auth/login').send({ email, password }).expect(200)
  }

  // references were remapped to real ObjectIds
  const app = await Application.findOne().populate('listing student')
  assert.ok(app.listing && app.student)
  const withAnswers = await Application.findOne({ 'answers.0': { $exists: false }, answers: { $ne: {} } })
  if (withAnswers) {
    const listing = await Listing.findById(withAnswers.listingId)
    const questionIds = listing.screeningQuestions.map((q) => q.id)
    for (const key of withAnswers.answers.keys()) assert.ok(questionIds.includes(key), `answer key ${key} is a question id`)
  }
})
