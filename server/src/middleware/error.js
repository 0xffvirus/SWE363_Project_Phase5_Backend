import mongoose from 'mongoose'
import { env } from '../config/env.js'
import { HttpError } from '../utils/HttpError.js'

export function notFoundRoute(req, res, next) {
  next(new HttpError(404, `Route ${req.method} ${req.originalUrl} not found.`))
}

// Every error ends here and leaves as { error: { message, details? } }
// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  let status = err.status ?? err.statusCode ?? 500
  let message = err.message
  let details = err.details

  if (err instanceof mongoose.Error.ValidationError) {
    status = 400
    message = 'Some fields are not valid.'
    details = Object.values(err.errors).map((e) => ({ field: e.path, message: e.message }))
  } else if (err instanceof mongoose.Error.CastError) {
    status = 400
    message = `Invalid value for ${err.path}.`
  } else if (err.code === 11000) {
    status = 409
    const field = Object.keys(err.keyPattern ?? {})[0]
    message = field ? `A record with this ${field} already exists.` : 'This record already exists.'
  } else if (err.type === 'entity.parse.failed') {
    status = 400
    message = 'The request body is not valid JSON.'
  } else if (err.type === 'entity.too.large') {
    status = 413
    message = 'The request body is too large.'
  } else if (!(err instanceof HttpError) && status === 500) {
    if (!env.isTest) console.error(err)
    message = env.isDev ? err.message : 'Something went wrong. Try again later.'
  }

  res.status(status).json({ error: { message, ...(details ? { details } : {}) } })
}
