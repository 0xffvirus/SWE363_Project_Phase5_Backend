import crypto from 'node:crypto'
import jwt from 'jsonwebtoken'
import { env } from '../config/env.js'

export const signToken = (account) =>
  jwt.sign({ sub: account.id, role: account.role, v: account.sessionVersion }, env.jwtSecret, { expiresIn: env.jwtExpiresIn })

export const verifyToken = (token) => jwt.verify(token, env.jwtSecret)

// one-time tokens (email verification, password reset): the user gets the raw token, the db only keeps its hash
export const randomToken = () => crypto.randomBytes(32).toString('hex')
export const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex')
