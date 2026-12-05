// Same values as the front-end (src/lib/constants.js), from the Phase 3 requirements.
export const ROLES = { STUDENT: 'student', COMPANY: 'company', ADMIN: 'admin' }

export const ACCOUNT_STATUS = {
  ACTIVE: 'active',
  UNVERIFIED: 'unverified',
  PENDING: 'pending',
  REJECTED: 'rejected',
  SUSPENDED: 'suspended',
}

export const APP_STATUS = {
  APPLIED: 'Applied',
  UNDER_REVIEW: 'Under Review',
  SHORT_LISTED: 'Short-Listed',
  ACCEPTED: 'Accepted',
  REJECTED: 'Rejected',
  WITHDRAWN: 'Withdrawn',
}

export const POSTING_STATUS = { OPEN: 'open', CLOSED: 'closed', REMOVED: 'removed' }
export const LISTING_SOURCE = { INTERNAL: 'internal', EXTERNAL: 'external' }
export const NOTIFICATION_TYPES = ['status', 'reminder', 'system']

export const TRAINING_TYPES = ['Co-op', 'Internship', 'Summer training']
export const WORK_MODES = ['On-site', 'Hybrid', 'Remote']
export const ACADEMIC_LEVELS = ['Freshman', 'Sophomore', 'Junior', 'Senior', 'Recent graduate']

// duration filter buckets in weeks
export const DURATIONS = {
  short: { min: 0, max: 8 },
  medium: { min: 9, max: 17 },
  long: { min: 18, max: 999 },
}

export const RULES = {
  RESUME_MAX_MB: 5,
  LOGO_MAX_MB: 2,
  REMINDER_DAYS_BEFORE: 2,
  MAX_LOGIN_ATTEMPTS: 5,
  LOCK_MINUTES: 15,
  MAX_RECOMMENDATIONS: 10,
  TABLE_NAME_MAX: 40,
  MAX_TABLES_PER_POSTING: 10,
  CHAT_MIN: 10,
  CHAT_MAX: 500,
  CHAT_PER_HOUR: 20,
  CHAT_HISTORY_MAX: 100,
  RESET_TOKEN_MINUTES: 30,
}
