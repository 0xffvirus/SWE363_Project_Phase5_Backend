import { Router } from 'express'
import * as listings from '../controllers/listings.controller.js'
import { validate } from '../middleware/validate.js'
import { idParam } from '../validators/common.js'
import { searchQuerySchema } from '../validators/listing.validators.js'

// Public listing routes (guests can use them). Company routes for postings live in companyListings.routes.js.
const router = Router()

router.get('/', validate({ query: searchQuerySchema }), listings.searchListings)
router.get('/:id', validate({ params: idParam }), listings.getListing)

export default router
