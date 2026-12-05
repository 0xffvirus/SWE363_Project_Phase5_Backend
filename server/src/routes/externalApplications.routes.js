import { Router } from 'express'
import * as external from '../controllers/externalApplications.controller.js'
import { requireAuth, requireRole } from '../middleware/auth.js'
import { validate } from '../middleware/validate.js'
import { idParam } from '../validators/common.js'
import { createExternalSchema, updateExternalSchema } from '../validators/student.validators.js'

// Applications the student made on other sites and tracks by hand (FR-S9)
const router = Router()
router.use(requireAuth, requireRole('student'))

router.get('/', external.list)
router.post('/', validate({ body: createExternalSchema }), external.create)
router.get('/:id', validate({ params: idParam }), external.get)
router.patch('/:id', validate({ params: idParam, body: updateExternalSchema }), external.update)
router.delete('/:id', validate({ params: idParam }), external.remove)

export default router
