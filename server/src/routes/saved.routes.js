import { Router } from 'express'
import * as saved from '../controllers/saved.controller.js'
import { requireAuth, requireRole } from '../middleware/auth.js'
import { validate } from '../middleware/validate.js'
import { listingIdParam, reminderSchema, saveSchema } from '../validators/student.validators.js'

// Saved listings (FR-S7), addressed by listing id because the front-end toggles by listing
const router = Router()
router.use(requireAuth, requireRole('student'))

router.get('/', saved.listSaved)
router.put('/:listingId', validate({ params: listingIdParam, body: saveSchema }), saved.save)
router.patch('/:listingId', validate({ params: listingIdParam, body: reminderSchema }), saved.setReminder)
router.delete('/:listingId', validate({ params: listingIdParam }), saved.unsave)

export default router
