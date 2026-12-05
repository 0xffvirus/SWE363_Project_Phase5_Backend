/*
  Fills MongoDB with the same demo data the front-end prototype uses (src/data/seed.js),
  so the demo logins in the README work against the API.
    npm run seed            wipes the database first, then inserts
  The demo data uses short string ids ("s_nora"); every one becomes a real ObjectId here.
*/
import { pathToFileURL } from 'node:url'
import mongoose from 'mongoose'
import { buildSeed } from '../../src/data/seed.js'
import { connectDB, disconnectDB } from '../src/config/db.js'
import { env } from '../src/config/env.js'
import Account from '../src/models/Account.js'
import Application from '../src/models/Application.js'
import AssistantChat from '../src/models/AssistantChat.js'
import AuditLog from '../src/models/AuditLog.js'
import Company from '../src/models/Company.js'
import ExternalApplication from '../src/models/ExternalApplication.js'
import ExternalSource from '../src/models/ExternalSource.js'
import ImportedListing from '../src/models/ImportedListing.js'
import Listing from '../src/models/Listing.js'
import Notification from '../src/models/Notification.js'
import SavedListing from '../src/models/SavedListing.js'
import ShortlistTable from '../src/models/ShortlistTable.js'
import Student from '../src/models/Student.js'

const MODELS = {
  accounts: Account,
  students: Student,
  companies: Company,
  listings: Listing,
  applications: Application,
  externalApplications: ExternalApplication,
  saved: SavedListing,
  notifications: Notification,
  shortlistTables: ShortlistTable,
  assistantChats: AssistantChat,
  importedListings: ImportedListing,
  externalSources: ExternalSource,
  auditLog: AuditLog,
}

// every demo id (records and screening questions) -> a new ObjectId
function buildIdMap(seed) {
  const ids = new Map()
  for (const rows of Object.values(seed)) {
    for (const row of rows) {
      ids.set(row.id, new mongoose.Types.ObjectId())
      for (const q of row.screeningQuestions ?? []) if (!ids.has(q.id)) ids.set(q.id, new mongoose.Types.ObjectId())
    }
  }
  return ids
}

// swaps demo ids for ObjectIds everywhere: values, object keys (answers) and links ("/listings/l_swe_coop")
function remap(value, ids) {
  if (Array.isArray(value)) return value.map((v) => remap(v, ids))
  if (typeof value === 'string') {
    if (ids.has(value)) return ids.get(value)
    if (value.startsWith('/')) return value.replace(/[\w-]+/g, (part) => (ids.has(part) ? String(ids.get(part)) : part))
    return value
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k === 'id' ? '_id' : ids.has(k) ? String(ids.get(k)) : k, remap(v, ids)]),
    )
  }
  return value
}

export async function seedDatabase() {
  const seed = buildSeed()
  const ids = buildIdMap(seed)
  const companyNames = new Map(seed.companies.map((c) => [c.id, c.name]))

  // internal listings keep a copy of the company name (used by search)
  for (const l of seed.listings) if (l.companyId) l.companyName = companyNames.get(l.companyId)

  // the demo admin password is public, so a production database gets its own
  if (env.isProd) {
    if (!process.env.SEED_ADMIN_PASSWORD) throw new Error('Set SEED_ADMIN_PASSWORD to seed a production database.')
    for (const a of seed.accounts) if (a.role === 'admin') a.password = process.env.SEED_ADMIN_PASSWORD
  }

  // passwords are hashed, never stored as given
  for (const a of seed.accounts) {
    const account = new Account()
    await account.setPassword(a.password)
    a.passwordHash = account.passwordHash
    delete a.password
  }

  const counts = {}
  for (const [name, Model] of Object.entries(MODELS)) {
    const rows = remap(seed[name] ?? [], ids)
    await Model.insertMany(rows)
    counts[name] = rows.length
  }
  await Promise.all(Object.values(MODELS).map((m) => m.syncIndexes()))
  return counts
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (env.isProd && !process.argv.includes('--force')) {
    console.error('Refusing to wipe a production database. Run with --force if you really mean it.')
    process.exit(1)
  }
  await connectDB(env.mongoUri)
  await mongoose.connection.dropDatabase()
  console.table(await seedDatabase())
  console.log('Seeded. Demo logins are listed in server/README.md.')
  await disconnectDB()
}
