import { Router } from 'express'
import * as companies from '../controllers/companies.controller.js'
import { requireActive, requireAuth, requireRole } from '../middleware/auth.js'
import { validate } from '../middleware/validate.js'
import { idParam } from '../validators/common.js'
import { myApplicationsQuerySchema, myListingsQuerySchema, resubmitSchema, updateProfileSchema } from '../validators/company.validators.js'

const router = Router()
const company = [requireAuth, requireRole('company')]
// pending / rejected companies can only see and edit their profile (and resubmit)
const activeCompany = [...company, requireActive]

router.get('/me', company, companies.getMe)
router.patch('/me', company, validate({ body: updateProfileSchema }), companies.updateMe)
router.post('/me/resubmit', company, validate({ body: resubmitSchema }), companies.resubmit)
router.get('/me/listings', activeCompany, validate({ query: myListingsQuerySchema }), companies.myListings)
router.get('/me/dashboard', activeCompany, companies.dashboard)
router.get('/me/applications', activeCompany, validate({ query: myApplicationsQuerySchema }), companies.myApplications)
router.get('/:id', validate({ params: idParam }), companies.getPublicProfile)
router.get('/:id/logo', validate({ params: idParam }), companies.getLogo)

export default router
