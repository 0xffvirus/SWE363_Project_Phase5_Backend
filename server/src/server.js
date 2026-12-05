import app from './app.js'
import { env } from './config/env.js'
import { connectDB, disconnectDB } from './config/db.js'
import { startSystemJobs } from './services/jobs.js'

await connectDB(env.mongoUri)
startSystemJobs()

const server = app.listen(env.port, () => console.log(`InternConnect API listening on http://localhost:${env.port}/api`))

// finish open requests and close the db connection on Ctrl+C / platform shutdown
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(async () => {
      await disconnectDB()
      process.exit(0)
    })
  })
}
