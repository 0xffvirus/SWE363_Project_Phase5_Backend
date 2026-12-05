import { Router } from 'express'
import * as applications from '../controllers/applications.controller.js'
import { requireAuth, requireRole } from '../middleware/auth.js'
import { validate } from '../middleware/validate.js'
import { idParam } from '../validators/common.js'
import { applicationsQuerySchema, applySchema } from '../validators/student.validators.js'

// The student's own applications. Company-side review lives under /api/listings/:id/applicants.
const router = Router()
router.use(requireAuth, requireRole('student'))

router.post('/', validate({ body: applySchema }), applications.apply)
router.get('/', validate({ query: applicationsQuerySchema }), applications.listMine)
router.get('/:id', validate({ params: idParam }), applications.getMine)
router.post('/:id/withdraw', validate({ params: idParam }), applications.withdraw)
router.post('/:id/decline', validate({ params: idParam }), applications.declineOffer)

export default router
