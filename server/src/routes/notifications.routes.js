import { Router } from 'express'
import * as notifications from '../controllers/notifications.controller.js'
import { requireAuth } from '../middleware/auth.js'
import { validate } from '../middleware/validate.js'
import { idParam } from '../validators/common.js'
import { notificationsQuerySchema } from '../validators/student.validators.js'

// In-app notifications for every role (FR-S10); each user sees only their own
const router = Router()
router.use(requireAuth)

router.get('/', validate({ query: notificationsQuerySchema }), notifications.list)
router.post('/read-all', notifications.readAll)
router.patch('/:id/read', validate({ params: idParam }), notifications.markRead)
router.delete('/:id', validate({ params: idParam }), notifications.remove)

export default router
