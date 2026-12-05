import cors from 'cors'
import express from 'express'
import helmet from 'helmet'
import morgan from 'morgan'
import { env } from './config/env.js'
import { errorHandler, notFoundRoute } from './middleware/error.js'
import adminRoutes from './routes/admin.routes.js'
import applicationRoutes from './routes/applications.routes.js'
import authRoutes from './routes/auth.routes.js'
import companyRoutes from './routes/companies.routes.js'
import companyListingRoutes from './routes/companyListings.routes.js'
import externalApplicationRoutes from './routes/externalApplications.routes.js'
import listingRoutes from './routes/listings.routes.js'
import notificationRoutes from './routes/notifications.routes.js'
import savedRoutes from './routes/saved.routes.js'
import studentRoutes from './routes/students.routes.js'

const app = express()

// production runs behind exactly one HTTPS proxy (the host's); it sets X-Forwarded-For / -Proto
app.set('trust proxy', 1)
if (env.isProd) {
  app.use((req, res, next) =>
    req.secure || req.path === '/api/health' ? next() : res.redirect(308, `https://${req.get('host')}${req.originalUrl}`),
  )
}
app.use(helmet())
app.use(
  cors({
    origin: (origin, cb) => cb(null, !origin || env.clientOrigins.includes(origin)),
  }),
)
// resumes (5 MB) and logos (2 MB) arrive as base64 data URLs; every other body is small
app.use(['/api/students/me/resume', '/api/companies/me'], express.json({ limit: '8mb' }))
app.use(express.json({ limit: '100kb' }))
if (!env.isTest) app.use(morgan(env.isProd ? 'combined' : 'dev'))

app.get('/api/health', (req, res) => res.json({ status: 'ok', time: new Date().toISOString() }))

app.use('/api/auth', authRoutes)
app.use('/api/listings', listingRoutes, companyListingRoutes)
app.use('/api/companies', companyRoutes)
app.use('/api/students', studentRoutes)
app.use('/api/applications', applicationRoutes)
app.use('/api/saved', savedRoutes)
app.use('/api/external-applications', externalApplicationRoutes)
app.use('/api/notifications', notificationRoutes)
app.use('/api/admin', adminRoutes)

app.use(notFoundRoute)
app.use(errorHandler)

export default app
