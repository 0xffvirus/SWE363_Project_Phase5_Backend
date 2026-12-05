import { Router } from 'express'
import { listAuditLog } from '../controllers/admin/auditLog.js'
import * as requests from '../controllers/admin/companyRequests.js'
import * as sources from '../controllers/admin/externalSources.js'
import * as imports from '../controllers/admin/importedListings.js'
import * as listings from '../controllers/admin/listings.js'
import { getStats } from '../controllers/admin/stats.js'
import * as users from '../controllers/admin/users.js'
import { requireAuth, requireRole } from '../middleware/auth.js'
import { validate } from '../middleware/validate.js'
import {
  companyRequestsQuerySchema,
  importEditSchema,
  importsQuerySchema,
  listingsQuerySchema,
  pageQuerySchema,
  publishSchema,
  reasonSchema,
  sourceEditSchema,
  statsQuerySchema,
  usersQuerySchema,
} from '../validators/admin.validators.js'
import { idParam } from '../validators/common.js'

const router = Router()
router.use(requireAuth, requireRole('admin'))

const id = validate({ params: idParam })
const withReason = validate({ params: idParam, body: reasonSchema })

router.get('/company-requests', validate({ query: companyRequestsQuerySchema }), requests.listCompanyRequests)
router.post('/company-requests/:id/approve', id, requests.approveCompany)
router.post('/company-requests/:id/reject', withReason, requests.rejectCompany)

router.get('/users', validate({ query: usersQuerySchema }), users.listUsers)
router.post('/users/:id/suspend', withReason, users.suspendUser)
router.post('/users/:id/reactivate', id, users.reactivateUser)

router.get('/listings', validate({ query: listingsQuerySchema }), listings.listAllListings)
router.post('/listings/:id/remove', withReason, listings.removeListing)

router.get('/imported-listings', validate({ query: importsQuerySchema }), imports.listImports)
router.patch('/imported-listings/:id', validate({ params: idParam, body: importEditSchema }), imports.editImport)
router.post('/imported-listings/:id/publish', validate({ params: idParam, body: publishSchema }), imports.publishImport)
router.post('/imported-listings/:id/reject', id, imports.rejectImport)

router.get('/external-sources', sources.listSources)
router.patch('/external-sources/:id', validate({ params: idParam, body: sourceEditSchema }), sources.updateSource)

router.get('/stats', validate({ query: statsQuerySchema }), getStats)
router.get('/audit-log', validate({ query: pageQuerySchema }), listAuditLog)

export default router
