import { badRequest } from '../utils/HttpError.js'

/**
 * Validates req.params / req.query / req.body with zod schemas and replaces them with the parsed
 * (trimmed, coerced, defaulted) values. Unknown body fields are dropped by zod.
 *   router.post('/', validate({ body: createSchema }), controller.create)
 */
export const validate = (schemas) => (req, res, next) => {
  const details = []
  for (const part of ['params', 'query', 'body']) {
    if (!schemas[part]) continue
    const result = schemas[part].safeParse(req[part] ?? {})
    if (!result.success) {
      for (const issue of result.error.issues) {
        details.push({ field: issue.path.join('.') || part, message: issue.message })
      }
      continue
    }
    // Express 5 makes req.query a getter, so redefine instead of assigning
    Object.defineProperty(req, part, { value: result.data, writable: true, enumerable: true, configurable: true })
  }
  if (details.length) throw badRequest('Some fields are not valid.', details)
  next()
}
