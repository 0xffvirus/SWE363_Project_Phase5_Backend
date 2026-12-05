/*
  Test setup: an in-memory MongoDB per test file and helpers to create users and listings.
    import { api, startDb, stopDb, clearDb, createUser, createListing } from './helpers.js'
*/
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import supertest from 'supertest'

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET ??= 'test-secret'
process.env.EXPOSE_DEV_TOKENS = 'true'

const { default: app } = await import('../src/app.js')
const { default: Account } = await import('../src/models/Account.js')
const { default: Company } = await import('../src/models/Company.js')
const { default: Listing } = await import('../src/models/Listing.js')
const { default: Student } = await import('../src/models/Student.js')
const { signToken } = await import('../src/utils/tokens.js')

export const api = supertest(app)
export { app }

let mongo

export async function startDb() {
  mongo = await MongoMemoryServer.create()
  await mongoose.connect(mongo.getUri())
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()))
}

export async function stopDb() {
  await mongoose.disconnect()
  await mongo?.stop()
}

export async function clearDb() {
  await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})))
}

let counter = 0
const nextCr = () => String(1000000000 + ++counter)

/**
 * createUser('student' | 'company' | 'admin', { account: {...}, profile: {...} })
 * Returns { account, profile, token, auth } where auth is the Authorization header object.
 */
export async function createUser(role, { account: accountFields = {}, profile: profileFields = {} } = {}) {
  const n = ++counter
  const account = new Account({
    role,
    email: `${role}${n}@test.sa`,
    name: `${role} ${n}`,
    status: 'active',
    ...accountFields,
  })
  await account.setPassword(accountFields.password ?? 'Password123')
  await account.save()

  let profile = null
  if (role === 'student') {
    profile = await Student.create({
      _id: account._id,
      name: account.name,
      email: account.email,
      university: 'King Fahd University of Petroleum and Minerals',
      major: 'Software Engineering',
      academicLevel: 'Senior',
      ...profileFields,
    })
  } else if (role === 'company') {
    profile = await Company.create({
      _id: account._id,
      name: account.name,
      crNumber: nextCr(),
      email: account.email,
      industry: 'Technology',
      city: 'Riyadh',
      ...profileFields,
    })
  }

  const token = signToken(account)
  return { account, profile, token, auth: { Authorization: `Bearer ${token}` } }
}

const DAY = 24 * 60 * 60 * 1000
export const daysFromNow = (d) => new Date(Date.now() + d * DAY)

// an open internal listing for a company (pass the company profile or account)
export function createListing(company, fields = {}) {
  return Listing.create({
    source: 'internal',
    companyId: company?._id ?? null,
    companyName: company?.name ?? 'External Co',
    title: 'Software Engineering Co-op',
    summary: 'Build web apps.',
    description: 'Work with the engineering team.',
    skills: ['JavaScript', 'React'],
    trainingType: 'Co-op',
    majors: ['Software Engineering'],
    academicLevels: ['Senior'],
    city: 'Riyadh',
    workMode: 'On-site',
    durationWeeks: 24,
    startDate: daysFromNow(60),
    deadline: daysFromNow(20),
    openings: 2,
    paid: true,
    ...fields,
  })
}
