import { Router } from 'express'
import * as students from '../controllers/students.controller.js'
import { requireAuth, requireRole } from '../middleware/auth.js'
import { validate } from '../middleware/validate.js'
import { idParam } from '../validators/common.js'
import { resumeSchema, updateProfileSchema } from '../validators/student.validators.js'

const router = Router()
const student = [requireAuth, requireRole('student')]

router.get('/me', student, students.getMe)
router.patch('/me', student, validate({ body: updateProfileSchema }), students.updateMe)
router.put('/me/resume', student, validate({ body: resumeSchema }), students.uploadResume)
router.delete('/me/resume', student, students.deleteResume)
router.get('/me/recommendations', student, students.getRecommendations)
router.get('/:id/resume', requireAuth, validate({ params: idParam }), students.downloadResume)

export default router
