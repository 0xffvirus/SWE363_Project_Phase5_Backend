import { Router } from 'express'
import * as postings from '../controllers/companyListings.controller.js'
import * as shortlist from '../controllers/shortlist.controller.js'
import { requireActive, requireAuth, requireRole } from '../middleware/auth.js'
import { validate } from '../middleware/validate.js'
import { idParam } from '../validators/common.js'
import {
  applicantsQuerySchema,
  applicationParams,
  approveSchema,
  changeParams,
  chatMessageSchema,
  createListingSchema,
  createTableSchema,
  exportQuerySchema,
  finalizeSchema,
  reopenSchema,
  tableParams,
  updateListingSchema,
  updateTableSchema,
} from '../validators/company.validators.js'

// Company routes for its own postings, mounted at /api/listings after the public listings router.
const router = Router()
const company = [requireAuth, requireRole('company'), requireActive]
const id = { params: idParam }

router.post('/', company, validate({ body: createListingSchema }), postings.createListing)
router.patch('/:id', company, validate({ ...id, body: updateListingSchema }), postings.updateListing)
router.post('/:id/close', company, validate(id), postings.closeListing)
router.post('/:id/reopen', company, validate({ ...id, body: reopenSchema }), postings.reopenListing)

router.get('/:id/applications', company, validate({ ...id, query: applicantsQuerySchema }), postings.listApplicants)
router.get('/:id/applications/:applicationId', company, validate({ params: applicationParams }), postings.getApplicant)
router.get('/:id/applications/:applicationId/resume', company, validate({ params: applicationParams }), postings.getApplicantResume)

router.get('/:id/shortlist-tables', company, validate(id), shortlist.listTables)
router.post('/:id/shortlist-tables', company, validate({ ...id, body: createTableSchema }), shortlist.createTable)
router.patch('/:id/shortlist-tables/:tableId', company, validate({ params: tableParams, body: updateTableSchema }), shortlist.updateTable)
router.delete('/:id/shortlist-tables/:tableId', company, validate({ params: tableParams }), shortlist.deleteTable)
router.post('/:id/shortlist/approve', company, validate({ ...id, body: approveSchema }), shortlist.approveShortlist)
router.get('/:id/shortlist/export', company, validate({ ...id, query: exportQuerySchema }), shortlist.exportShortlist)
router.post('/:id/finalize', company, validate({ ...id, body: finalizeSchema }), shortlist.finalize)

router.get('/:id/assistant-chat', company, validate(id), shortlist.getChat)
router.post('/:id/assistant-chat/messages', company, validate({ ...id, body: chatMessageSchema }), shortlist.addChatMessage)
router.patch('/:id/assistant-chat/messages/:messageId/changes/:changeId', company, validate({ params: changeParams }), shortlist.undoChatChange)

export default router
