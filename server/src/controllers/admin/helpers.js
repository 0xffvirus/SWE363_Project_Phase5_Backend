// Shared by the admin controllers.
import { notFound } from '../../utils/HttpError.js'

// user text inside a RegExp must match literally (no ReDoS, no wildcard tricks)
export const containsText = (text) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')

// { data, page, limit, total, totalPages } for a filtered, sorted find
export async function paginate(Model, filter, { page, limit, sort, populate }) {
  let query = Model.find(filter).sort(sort).skip((page - 1) * limit).limit(limit)
  if (populate) query = query.populate(...populate)
  const [data, total] = await Promise.all([query, Model.countDocuments(filter)])
  return { data, page, limit, total, totalPages: Math.ceil(total / limit) }
}

// a conditional update matched nothing: unknown id -> 404, otherwise the record is in the wrong state -> 409
export async function missingOrConflict(Model, filter, what, conflictError) {
  if (!(await Model.exists(filter))) throw notFound(what)
  throw conflictError
}
