# InternConnect API - Back-End (Phase 5)

REST API for **InternConnect**, the training and Co-op platform for students in Saudi Arabia.
Built with **Node.js, Express 5 and MongoDB (Mongoose)**. It replaces the demo data the Phase 4 front-end kept in the browser, with the same business rules (Phase 3 requirements FR-A, FR-S, FR-C, FR-AD, FR-SYS).

Team 14 · SWE 363-01 · KFUPM

---

## Contents

1. [Tech stack](#tech-stack)
2. [Project structure](#project-structure)
3. [Getting started](#getting-started)
4. [Environment variables](#environment-variables)
5. [Demo accounts](#demo-accounts)
6. [Testing](#testing)
7. [How the API works](#how-the-api-works) (auth, errors, validation, pagination)
8. [Database design](#database-design)
9. [Automatic system jobs](#automatic-system-jobs)
10. [Security](#security)
11. [API reference](#api-reference)

---

## Tech stack

| Concern | Choice |
| --- | --- |
| Runtime / framework | Node.js 22+, Express 5 (async errors reach the error handler without wrappers) |
| Database | MongoDB with Mongoose 9 schemas, indexes and population |
| Auth | JWT (`Authorization: Bearer <token>`), passwords hashed with bcrypt |
| Validation | zod schemas on every body, query string and URL parameter |
| Security middleware | helmet (security headers), CORS allow-list, express-rate-limit on auth routes |
| Logging | morgan |
| Tests | Node's built-in test runner + supertest + mongodb-memory-server (a real MongoDB in memory, no setup) |

## Project structure

```
server/
├── src/
│   ├── app.js              Express app: middleware, routers, 404 and error handler
│   ├── server.js           Connects to MongoDB, starts the system jobs, listens
│   ├── config/             env.js (reads .env), db.js (Mongoose connection)
│   ├── models/             One Mongoose schema per collection (+ indexes)
│   ├── routes/             URL -> middleware -> controller, one router per resource
│   ├── controllers/        Request handlers (read input, call models/services, send JSON)
│   ├── validators/         zod schemas for each route's params, query and body
│   ├── middleware/         auth (requireAuth / requireRole / requireActive), validate, error
│   ├── services/           Business rules shared by several routes (status changes, notifications,
│   │                       audit log, matching, scheduled jobs)
│   └── utils/              constants (same values as the front-end), HttpError, tokens
├── scripts/seed.js         Loads the front-end's demo data into MongoDB
├── tests/                  API tests (one file per area) + helpers.js
├── .env.example            Template for your .env
└── package.json
```

A request flows **route → middleware (auth, validation) → controller → model / service → JSON**. Any error thrown on the way ends in `middleware/error.js`, which sends one consistent JSON shape.

## Getting started

**Requirements:** Node.js 22 or newer, npm, and a MongoDB database (pick one):

- **MongoDB Atlas** (free cluster): copy its connection string.
- **Docker:** `docker run -d --name internconnect-mongo -p 27017:27017 mongo:7`
- **Local install:** [MongoDB Community Server](https://www.mongodb.com/try/download/community).

```bash
cd server
npm install
cp .env.example .env        # Windows: copy .env.example .env
# edit .env: set MONGODB_URI and a long random JWT_SECRET
npm run seed                # optional: load the demo data (wipes the database first)
npm run dev                 # http://localhost:5000/api  (restarts on file changes)
```

Check it is running: `curl http://localhost:5000/api/health` → `{"status":"ok", ...}`

| Script | What it does |
| --- | --- |
| `npm run dev` | Start with auto-restart on changes |
| `npm start` | Start for production |
| `npm run seed` | Wipe the database and load the demo data (refuses in production unless `--force`) |
| `npm test` | Run every API test against an in-memory MongoDB |

The front-end (repository root) runs separately with `npm run dev` on http://localhost:5173. That origin is allowed by CORS by default.

## Environment variables

Set in `server/.env` (git-ignored; never commit it). `.env.example` lists them all.

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `MONGODB_URI` | yes | - | MongoDB connection string |
| `JWT_SECRET` | yes | - | Secret used to sign login tokens. Use 32+ random characters (enforced in production): `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
| `JWT_EXPIRES_IN` | no | `1d` | How long a login lasts |
| `PORT` | no | `5000` | HTTP port |
| `NODE_ENV` | no | `development` | Internal error messages are shown only in `development`. Set `production` when deployed: it also turns on the HTTPS redirect |
| `EXPOSE_DEV_TOKENS` | no | off | `true` = return email-verification and reset tokens in responses (there is no email service yet). Local use only; ignored in production |
| `SEED_ADMIN_PASSWORD` | production seed only | - | Password for the seeded admin account, because the demo password is public |
| `CLIENT_ORIGIN` | no | `http://localhost:5173` | Front-end origin(s) allowed by CORS, comma separated |

The server refuses to start without `MONGODB_URI` or with a `JWT_SECRET` shorter than 32 characters.

## Demo accounts

After `npm run seed` (same accounts as the front-end prototype):

| Role | Email | Password | State |
| --- | --- | --- | --- |
| Student | `nora@iau.edu.sa` | `Student123` | Applications in every status, saved listings, resume |
| Company | `hr@aramcodigital.sa` | `Company123` | Open and closed postings, applicants, a shortlist |
| Company | `admin@naseej.sa` | `Company123` | Pending approval |
| Company | `careers@novaretail.sa` | `Company123` | Rejected (can resubmit) |
| Admin | `admin@internconnect.sa` | `Admin1234` | Admin console |
| Student | `new.student@ksu.edu.sa` | `Student123` | Not verified yet (login refused) |
| Student | `suspended@ksu.edu.sa` | `Student123` | Suspended (login refused) |

## Testing

```bash
cd server
npm test
```

151 tests in 17 files, running in about 6 seconds. Every test file starts its own in-memory MongoDB (downloaded once on the first run, ~100 MB), so no database setup is needed and tests never touch your real data. The tests call the real HTTP endpoints with supertest and check status codes, response bodies, database state, notifications and audit entries.

What is covered, per area: the happy path, missing/invalid token (401), wrong role or unapproved account (403), someone else's record (404), invalid input (400 with the failing fields), conflicts (409), and each business rule from the Phase 3 requirements (lockout after 5 wrong passwords, one application per posting, withdrawn applications never change, deadline reminders sent once, and so on). `tests/hardening.test.js` pins the fixes from our code review and security audit: races (applying while a posting closes, approving twice at once), account-state rules, resume privacy, CSV formula injection and input limits.

## How the API works

**Base URL:** `http://localhost:5000/api`. Bodies are JSON (`Content-Type: application/json`).

### Authentication

1. `POST /api/auth/login` returns `{ token, user, profile }`.
2. Send the token on every protected request: `Authorization: Bearer <token>`.
3. The server re-checks the account on every request, so a suspended account or a changed password signs old tokens out immediately. Logging out = the client deletes its token.

Roles: `student`, `company`, `admin`. Companies whose account is `pending` or `rejected` can log in and manage their profile, but cannot post or review applicants until an admin approves them.

There is no email service yet. With `EXPOSE_DEV_TOKENS=true` (local only), endpoints that would email a link (verify email, reset password) return the one-time token in the response (`verifyToken`, `resetToken`) so the flow can be tried. Otherwise, and always in production, they never do.

### Errors

Every error has the same shape:

```json
{
  "error": {
    "message": "Some fields are not valid.",
    "details": [{ "field": "email", "message": "Enter a valid email address." }]
  }
}
```

| Status | When |
| --- | --- |
| 400 | Invalid body / query / id, or a business rule refused the action (`details` lists the fields) |
| 401 | Missing, invalid or expired token; wrong email or password |
| 403 | Logged in, but the role or account state does not allow this |
| 404 | Not found, or it belongs to someone else (we don't reveal it exists) |
| 409 | Duplicate (email, CR number, applying twice) or the record is in the wrong state |
| 413 | Request body too large |
| 423 | Account locked after 5 wrong passwords (15 minutes) |
| 429 | Too many requests |
| 500 | Unexpected server error (details hidden in production) |

### Validation

Every route validates its URL parameters, query string and body with a zod schema before the controller runs. Strings are trimmed, numbers and booleans in query strings are converted, unknown body fields are dropped, and ids must be valid MongoDB ObjectIds. Messages use the same wording as the front-end forms. Mongoose schemas validate again before anything is saved.

### Lists and pagination

Paginated lists accept `page` (default 1) and `limit` (default 20, max 100) and return:

```json
{ "data": [ ... ], "page": 1, "limit": 20, "total": 42, "totalPages": 3 }
```

Short lists return `{ "data": [ ... ] }`. Every record has an `id` field. Dates are ISO 8601 strings.

## Database design

| Collection | Holds | Key indexes |
| --- | --- | --- |
| `accounts` | Login record for every role: email, bcrypt hash, role, status, lockout counters | `email` unique, `role + status`, `verifyTokenHash` (sparse) |
| `students` | Student profile; `_id` = account id. Resume PDF stored as a data URL, excluded from queries unless downloaded | - |
| `companies` | Company profile; `_id` = account id. Approval status lives on the account | `crNumber` unique |
| `listings` | Internal postings (`companyId`) and imported external ones (`externalUrl`), screening questions embedded | `status + deadline`, `companyId + status`, weighted text index for search |
| `applications` | Student → listing, answers, status history embedded | `listingId + studentId` unique (one application per posting), `studentId + appliedAt`, `listingId + status` |
| `externalapplications` | Applications a student tracks by hand | `studentId + appliedAt` |
| `saved` | Saved listings + reminder flag | `studentId + listingId` unique, `listingId + reminder` (reminder job) |
| `notifications` | In-app notifications | `userId + createdAt`, `userId + read` |
| `shortlisttables` | Company shortlist tables (application ids) | `listingId + createdAt` |
| `assistantchats` | Shortlist assistant conversation per posting | `listingId` unique |
| `importedlistings` | Listings fetched from external sources, waiting for review | `status + importedAt` |
| `externalsources` | External job feeds and their sync status | - |
| `auditlog` | Who did what and when (admin and shortlist actions) | `at` |
| `passwordresets` | Hashed reset tokens; MongoDB deletes them when they expire (TTL index) | `tokenHash` unique, `expiresAt` TTL |

Design choices:

- **Embedded vs referenced.** Data that is always read with its parent and never alone is embedded (screening questions in a listing, status history in an application). Data that grows without limit or is queried on its own is a separate collection with references (applications, notifications, saved listings).
- **Copied company name.** Each listing keeps a copy of its company's name so text search can match it without a join; it is updated when the company renames itself.
- **No N+1 queries.** Lists use `populate` (one extra query for all rows) or aggregation pipelines; counts and statistics are computed in MongoDB with `$group` / `$facet`, not in JavaScript.
- **Heavy fields excluded.** Resume files are `select: false`, so they are loaded only by the download route.

## Automatic system jobs

`src/services/jobs.js` runs once at start-up and then every hour (Phase 3 "automatic system actions"):

| Rule | What happens |
| --- | --- |
| FR-SYS1 | Internal postings past their deadline are closed |
| FR-SYS3 | When a posting closes (by the company or the deadline), its `Applied` applications move to `Under Review`, students are notified, and the company is told how many moved |
| FR-SYS2 | Students who saved a listing with reminders on get one reminder when it closes within 2 days, unless they already applied |

## Security

- Passwords hashed with bcrypt; hashes and one-time tokens are never returned by the API.
- Email-verification and reset tokens are random 256-bit values; only their SHA-256 hash is stored. Reset links expire after 30 minutes and work once.
- JWT secret and database URL come from environment variables only; `.env` is git-ignored.
- Account lockout after 5 wrong passwords (15 minutes) plus per-IP rate limiting on all auth routes.
- Role checks on every protected route; companies must be approved before posting or reviewing applicants; users only ever see their own records.
- Atomic lockout counter (parallel guesses can't bypass it); login gives the same answer and timing for unknown emails.
- Users only reach their own records; companies lose access to an applicant's resume once the student withdraws or is suspended.
- Uploads: resumes must be real PDFs (≤ 5 MB), logos PNG/JPEG (≤ 2 MB). Request bodies are limited to 100 kB except on the two upload routes.
- CSV export neutralises spreadsheet formulas (`=`, `+`, `-`, `@`).
- helmet security headers, CORS limited to the front-end origin, regex input escaped before searching.
- HTTPS: in production, plain HTTP requests are redirected to HTTPS (308). The app expects exactly one proxy in front of it (the host's), which `trust proxy` is set for.

---

# API reference

`Auth` column: **-** = public, **any** = any logged-in user, otherwise the role that may call it.

## Health

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/health` | - | `{ "status": "ok", "time": "..." }` |

## Auth (FR-A1 to FR-A5)

| Method | Path | Auth | Body | Success |
| --- | --- | --- | --- | --- |
| POST | `/api/auth/register/student` | - | `name, email, password, university, major` | 201 `{ user, message, verifyToken* }` - account is `unverified` |
| POST | `/api/auth/register/company` | - | `companyName, crNumber (10 digits), industry, city, email, contactPerson, phone, password` | 201 `{ token, user, profile }` - account is `pending`; admins are notified |
| POST | `/api/auth/verify-email` | - | `token` | 200 `{ token, user, profile }` - account becomes `active` |
| POST | `/api/auth/resend-verification` | - | `email` | 200 `{ message, verifyToken* }` |
| POST | `/api/auth/login` | - | `email, password` | 200 `{ token, user, profile }` |
| GET | `/api/auth/me` | any | - | 200 `{ user, profile }` |
| POST | `/api/auth/forgot-password` | - | `email` | 200 `{ message, resetToken* }` - same answer for unknown emails |
| POST | `/api/auth/reset-password` | - | `token, password` | 200 `{ message }` - signs out every old session |
| PATCH | `/api/auth/password` | any | `currentPassword, newPassword` | 200 `{ token, message }` - returns a fresh token |

\* only with `EXPOSE_DEV_TOKENS=true`, never in production (no email service yet).

Password rule: 8+ characters with at least one letter and one number.

Login errors: `401` wrong email or password (same answer whether or not the email exists), `403` not verified or suspended, `423` locked for 15 minutes after 5 wrong passwords.

**Example: log in**

```bash
curl -X POST http://localhost:5000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"nora@iau.edu.sa","password":"Student123"}'
```

```json
{
  "token": "eyJhbGciOiJIUzI1NiIs...",
  "user": { "id": "6b132105c2f6833cced295ff", "role": "student", "email": "nora@iau.edu.sa", "name": "Nora Alqahtani", "status": "active", "lastLoginAt": "2026-12-04T20:31:15.305Z" },
  "profile": {
    "id": "6b132105c2f6833cced295ff", "name": "Nora Alqahtani", "university": "Imam Abdulrahman Bin Faisal University",
    "major": "Computer Science", "academicLevel": "Senior", "gpa": 4.6, "gpaScale": 5,
    "skills": ["JavaScript", "React", "Python", "SQL"],
    "resume": { "fileName": "Nora_Resume.pdf", "uploadedAt": "2026-11-14T06:00:00.000Z", "status": "analysed" }
  }
}
```

**Example: validation error**

```bash
curl -X POST http://localhost:5000/api/auth/register/student \
  -H "Content-Type: application/json" -d '{"email":"bad","password":"short"}'
```

```json
{
  "error": {
    "message": "Some fields are not valid.",
    "details": [
      { "field": "name", "message": "Name is required." },
      { "field": "email", "message": "Enter a valid email address." },
      { "field": "password", "message": "Password is too weak. Use 8+ characters with a letter and a number." },
      { "field": "university", "message": "University is required." },
      { "field": "major", "message": "Major is required." }
    ]
  }
}
```

## Listings - public search (FR-G1, FR-S2)

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/listings` | - | Search open listings (before their deadline) |
| GET | `/api/listings/:id` | - | One listing with its company. Closed listings are returned (the page shows "closed"); removed ones are 404 |

Query parameters for `GET /api/listings` (same names as the front-end filters):

| Param | Values |
| --- | --- |
| `q` | Keywords; matched against title, company name, skills, majors, city and summary (MongoDB text index) |
| `major`, `city` | Exact value, e.g. `major=Software Engineering` |
| `type` | `Co-op`, `Internship`, `Summer training` |
| `mode` | `On-site`, `Hybrid`, `Remote` |
| `pay` | `Paid`, `Unpaid` |
| `duration` | `short` (≤ 8 weeks), `medium` (9-17), `long` (18+) |
| `start` | Starts within `30`, `90` or `180` days |
| `source` | `internal`, `external` |
| `companyId` | Only this company's listings |
| `sort` | `newest` (default), `deadline`, `relevance` (with `q`) |
| `page`, `limit` | Pagination |

**Example**

```bash
curl "http://localhost:5000/api/listings?q=software&city=Dhahran&sort=deadline&limit=10"
```

Response (shortened to the first result and the main fields):

```json
{
  "data": [
    {
      "id": "6b132105c2f6833cced29619",
      "source": "internal",
      "companyId": "6b132105c2f6833cced2960f",
      "companyName": "Aramco Digital",
      "title": "Software Engineering Co-op",
      "trainingType": "Co-op",
      "city": "Dhahran",
      "workMode": "On-site",
      "durationWeeks": 24,
      "deadline": "2026-12-06T20:00:00.000Z",
      "paid": true,
      "skills": ["JavaScript", "TypeScript", "React", "Git"],
      "screeningQuestions": [
        { "id": "6b132105c2f6833cced2961a", "text": "Are you able to start full time on the listed start date?", "type": "yesno", "required": true },
        { "id": "6b132105c2f6833cced2961b", "text": "Link to a project you are proud of (GitHub, portfolio, etc.)", "type": "text", "required": false }
      ],
      "status": "open",
      "company": { "id": "6b132105c2f6833cced2960f", "name": "Aramco Digital", "industry": "Technology", "city": "Dhahran", "size": "1,000+ employees", "website": "https://example.com/aramco-digital" }
    }
  ],
  "page": 1,
  "limit": 10,
  "total": 2,
  "totalPages": 1
}
```

## Student API

All routes need `Authorization: Bearer <token>`. Errors look like `{ "error": { "message", "details?": [{ field, message }] } }`.
Common codes: **401** no/expired token, **403** wrong role, **400** bad input (with `details`), **404** not found or not yours.

### Profile (`/api/students`)

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/api/students/me` | student | Own profile. `resume.dataUrl` is never included. |
| PATCH | `/api/students/me` | student | Partial update (FR-S1). |
| PUT | `/api/students/me/resume` | student | Upload or replace the resume. |
| DELETE | `/api/students/me/resume` | student | Remove the resume. Returns the profile with `resume: null`. |
| GET | `/api/students/:id/resume` | student (self), admin, company | Streams the PDF. |
| GET | `/api/students/me/recommendations` | student | Up to 10 matches (FR-S3, FR-AI2). |

**PATCH /me body** (all optional): `name`, `phone` (`''` or a valid phone), `university`, `major`, `academicLevel` (`Freshman`…`Recent graduate` or `''`), `graduationDate` (date), `gpa` (0-5 or `null`), `gpaScale` (`4` or `5`), `skills`, `preferredCities` (string lists), `preferredTypes` (`Co-op` / `Internship` / `Summer training`), `bio`, `notifyStatusUpdates` (boolean). The GPA must not exceed the scale (checked even when only one of them changes). A new `name` is copied to the account. `email` can't be changed here.

```json
{ "id": "665f…", "name": "Nora A", "university": "KFUPM", "major": "Software Engineering", "gpa": 3.6, "gpaScale": 4,
  "skills": ["React"], "resume": { "fileName": "cv.pdf", "uploadedAt": "2026-12-04T10:00:00.000Z", "status": "analysed" },
  "notifyStatusUpdates": true }
```

**PUT /me/resume body**: `{ fileName, dataUrl }`, where `dataUrl` is `data:application/pdf;base64,…` and at most 5 MB; the bytes must really be a PDF. Other types give 400. Returns the profile.

**GET /:id/resume**: `Content-Type: application/pdf` with the file bytes. Allowed for the student themself, any admin, or a company that has an application from this student on one of its listings. A company loses access once that application is withdrawn or archived. Everyone else, or a student with no resume, gets **404**.

**GET /me/recommendations**: open listings before their deadline that the student hasn't applied to, best first. Empty when the student has no resume. Only a label is sent, never the score.
```json
{ "data": [ { "listing": { "id": "…", "title": "Software Engineering Co-op", "company": { "name": "Aramco Digital" } }, "label": "Strong match" } ] }
```

### Applications (`/api/applications`), student only

| Method | Path | Notes |
|---|---|---|
| POST | `/api/applications` | Apply (FR-S4). **201** |
| GET | `/api/applications?status=` | Own applications, newest first, with `listing` and `listing.company { name }`. `status` is optional and must be one of the application statuses. |
| GET | `/api/applications/:id` | One of the student's own applications, populated like the list. |
| POST | `/api/applications/:id/withdraw` | Allowed from `Applied`, `Under Review` or `Short-Listed`. No one is notified. |
| POST | `/api/applications/:id/decline` | Decline an `Accepted` offer. The status becomes `Withdrawn` (note "Offer declined") and the company is notified. |

**POST body**: `{ listingId, answers?: { [questionId]: string } }`, with answers of at most 500 characters. The checks run in the same order as the front-end's ApplyPage:
1. Listing missing or removed: **404**.
2. External listing: **400** ("Apply on the original website…").
3. Already applied, even if withdrawn: **409**.
4. Posting closed or past its deadline: **409**.
5. Profile missing university, major, graduation date or resume: **400**, with `details` for each missing field.
6. Screening answers: a missing required answer, a yes/no answer that isn't `Yes`/`No`, or an unknown question id gives **400**, with `details[].field = "answers.<questionId>"`. Empty answers are dropped.

```json
{ "id": "…", "listingId": "…", "studentId": "…", "status": "Applied", "appliedAt": "…",
  "answers": { "6650…": "Yes" }, "history": [{ "status": "Applied", "at": "…", "note": "" }] }
```
Withdraw and decline return the updated application. They give **409** when the current status doesn't allow the action, and **404** when the application isn't the student's.

### Saved listings (`/api/saved`), student only (FR-S7)

| Method | Path | Body | Notes |
|---|---|---|---|
| GET | `/api/saved` | | `{ data: [ { id, listingId, savedAt, reminder, listing: { …, company } } ] }`, newest first. |
| PUT | `/api/saved/:listingId` | `{ reminder?: boolean }` | Idempotent save. The reminder is on by default. Returns the saved row with `listing`. **404** if the listing is missing or removed. |
| PATCH | `/api/saved/:listingId` | `{ reminder: boolean }` | Turns the 2-day deadline reminder on or off. **404** if the listing isn't saved. |
| DELETE | `/api/saved/:listingId` | | Unsave. **204**, or **404** if the listing isn't saved. |

### External applications (`/api/external-applications`), student only (FR-S9)

| Method | Path | Notes |
|---|---|---|
| GET | `/api/external-applications` | `{ data }`: the student's own records, newest `appliedAt` first. |
| POST | `/api/external-applications` | **201**. History starts with the chosen status on `appliedAt`. |
| GET | `/api/external-applications/:id` | |
| PATCH | `/api/external-applications/:id` | Partial update. A new `status` adds `{ status, note: "Updated by you" }` to `history`. |
| DELETE | `/api/external-applications/:id` | **204** |

Body fields: `company`* (≤120 characters), `title`* (≤150), `link` (empty or an http(s) URL), `appliedAt`* (a date, not in the future), `status` (an application status, default `Applied`), `notes` (≤500), `fromListingId` (on create only, or `null`). Fields marked * are required on POST. Someone else's record gives **404**.
```json
{ "id": "…", "company": "Google", "title": "BA Intern", "link": "", "appliedAt": "2026-11-01T00:00:00.000Z",
  "status": "Applied", "notes": "", "fromListingId": null, "history": [{ "status": "Applied", "at": "…", "note": "" }] }
```

### Notifications (`/api/notifications`), any logged-in role (FR-S10)

| Method | Path | Notes |
|---|---|---|
| GET | `/api/notifications?page=&limit=&unread=` | The user's own notifications, newest first. `limit` is at most 100. `unread=true` returns only unread ones. |
| PATCH | `/api/notifications/:id/read` | Returns the notification. |
| POST | `/api/notifications/read-all` | `{ "updated": 3 }` |
| DELETE | `/api/notifications/:id` | **204** |

```json
{ "data": [ { "id": "…", "type": "status", "title": "Application status updated", "message": "…", "link": "/student/applications", "read": false, "createdAt": "…" } ],
  "page": 1, "limit": 20, "total": 1, "totalPages": 1, "unreadCount": 1 }
```
Someone else's notification gives **404**.

## Company API

All routes need `Authorization: Bearer <token>` of a **company** account unless marked *public*.
"Active" = the company's account is approved (`status: active`); pending / rejected companies get **403** on those routes.

Common errors: **401** no / expired token · **403** wrong role or not approved · **404** not found, or a posting of another company · **400** bad input, with per-field `details` · **409** the action is not allowed in the posting's current state.

```json
{ "error": { "message": "Some fields are not valid.", "details": [{ "field": "deadline", "message": "The application deadline must be in the future." }] } }
```

### Profile (FR-C1, FR-A2)

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/api/companies/me` | company (any status) | Own profile. |
| PATCH | `/api/companies/me` | company (any status) | Any of `industry, city, size, website, description, contactPerson, phone, logo`. `website` http(s) or empty, `phone` 9-15 digits, `contactPerson` not empty, `logo` PNG/JPG data URL ≤ 2 MB or `null`. `name` and `crNumber` are ignored (admin only). |
| POST | `/api/companies/me/resubmit` | rejected company | `{ name, crNumber, industry, city, contactPerson }`. Account → `pending`, `rejectReason` cleared, `submittedAt` = now, new name copied to the account and its listings, admins notified. 409 if not rejected or CR taken. |
| GET | `/api/companies/:id` | *public* | Approved companies only (404 otherwise). |
| GET | `/api/companies/:id/logo` | *public* | The logo image (PNG/JPEG, cached for an hour), 404 if none. Lists of listings leave the logo out to stay small; load it from here. |

```json
// GET /api/companies/:id
{ "company": { "id": "…", "name": "Aramco Digital", "logo": null, "industry": "Technology", "city": "Riyadh", "size": "500+", "website": "https://…", "description": "…" },
  "listings": [{ "id": "…", "title": "Software Engineering Co-op", "deadline": "…" }] }
```

### Own postings and applicants overview (FR-C3, FR-C4, FR-C5) - active

| Method | Path | Query | Returns |
|---|---|---|---|
| GET | `/api/companies/me/listings` | `status` open\|closed\|removed, `sort` newest\|deadline\|applicants | `{ data, counts }`; every listing has `applicants` (non-withdrawn), `shortlisted`, `byStatus` (suspended students' applications hidden). `counts` = `{ all, open, closed, removed }` for the tabs. |
| GET | `/api/companies/me/dashboard` | - | `{ stats, recentApplicants, performance, latestPostings }` |
| GET | `/api/companies/me/applications` | `q` (student name), `status`, `listingId`, `page`, `limit` | Paginated applications of all own postings with `student` (profile, no resume or contact) and `listing { title, status }`. |

```json
// GET /api/companies/me/dashboard
{ "stats": { "activePostings": 1, "totalApplicants": 3, "awaitingReview": 1, "shortlisted": 1, "recentlyPosted": 1, "recentlyApplied": 2, "shortlistedRoles": 1 },
  "recentApplicants": [{ "id": "…", "status": "Applied", "student": { "name": "Nora" }, "listing": { "title": "…" } }],
  "performance": [{ "listing": { "id": "…", "title": "…", "status": "open" }, "count": 2 }],
  "latestPostings": [{ "id": "…", "title": "…", "applicants": 2, "shortlisted": 0 }] }
```

### Postings (FR-C2, FR-C3, FR-C4) - active

| Method | Path | Body | Rules |
|---|---|---|---|
| POST | `/api/listings` | `title, trainingType, city, workMode, durationWeeks, startDate, deadline, openings, majors[], academicLevels[], skills[], description, responsibilities[]` (required); `paid, stipend, summary, requirements[], screeningQuestions[{ text, type: text\|yesno, required }]` | Deadline in the future and before the start date; enums from the constants; ≥ 1 major / level / skill / responsibility; ≤ 10 questions. Unpaid → `stipend: null`. Saved `open`, `source: internal`, with `companyId` and `companyName`. → **201** listing |
| PATCH | `/api/listings/:id` | any of the fields above | Own posting. A new deadline must be in the future; deadline < start date is checked against the stored values. Screening questions are kept unchanged once anyone has applied. Removed postings can still be edited (they stay removed). |
| POST | `/api/listings/:id/close` | - | Open postings only (409). Applied → Under Review, students and the company notified (FR-SYS3). |
| POST | `/api/listings/:id/reopen` | `{ deadline }` | Closed postings only (409). New deadline in the future and before the start date. Applicants keep their statuses. |

### Applicants (FR-C5, FR-C6) - active, own posting

| Method | Path | Notes |
|---|---|---|
| GET | `/api/listings/:id/applications?status=&sort=date\|name\|gpa` | `{ data }`: applications with `student` (profile, no resume or contact). `gpa` compares 4 and 5 point scales. No match scores. |
| GET | `/api/listings/:id/applications/:applicationId` | Application + full `student` (resume metadata only), `listing`, and `questions[{ id, text, type, required, answer }]`. Never changes the status. |
| GET | `/api/listings/:id/applications/:applicationId/resume` | `{ fileName, dataUrl }` (dataUrl `null` = sample resume). 404 if none or the application was withdrawn. |

Statuses only change through close, approve shortlist and finalize (as in the front-end); there is no free status-edit endpoint.

### Shortlist (FR-C7 .. FR-C10) - active, own posting

Tables and the assistant work only while the posting is **closed and the shortlist not approved** (409 otherwise). Listing tables works at any time.

| Method | Path | Body | Rules |
|---|---|---|---|
| GET | `/api/listings/:id/shortlist-tables` | - | `{ data }` oldest first |
| POST | `/api/listings/:id/shortlist-tables` | `{ name, applicationIds?, createdBy?: company\|assistant }` | Max 10 tables (409), name 1-40 chars, unique per posting ignoring case (409). Ids must be non-withdrawn applications of this posting (400). → **201** |
| PATCH | `/api/listings/:id/shortlist-tables/:tableId` | any of `name, applicationIds` (full list, in display order), `columns[]` major\|gpa\|graduation\|skills, `sortBy` name\|gpa\|graduationDate\|appliedAt\|null | Same rules; only ids new to the table are checked. |
| DELETE | `/api/listings/:id/shortlist-tables/:tableId` | - | **204**. Applicants stay in the posting. |
| POST | `/api/listings/:id/shortlist/approve` | `{ tableId }` | Under Review members → Short-Listed, every other Under Review applicant → Rejected (students notified), `shortlistApprovedAt` set, table `isShortlist: true`, audit log. Once per posting (409). 400 if the table has no Under Review applicants. |
| GET | `/api/listings/:id/shortlist/export?format=csv&columns=name,email,…` | - | After approval (409). CSV download (UTF-8 with BOM) of everyone who reached the shortlist, sorted by name. Columns: `name, university, major, gpa, graduation, skills, email, resume` (default all). Audit log. |
| POST | `/api/listings/:id/finalize` | `{ applicationIds }` | After approval, once (409). 1..`openings` Short-Listed applicants of this posting (400). Ticked → Accepted, the other Short-Listed → Rejected, `finalizedAt` set, audit log. |

```json
// POST /api/listings/:id/shortlist/approve
{ "listing": { "id": "…", "shortlistApprovedAt": "2026-12-04T10:00:00.000Z" }, "table": { "id": "…", "isShortlist": true }, "shortlisted": 2, "rejected": 2 }
```

### Assistant chat (FR-AI3)

The front-end still runs the assistant; the API stores the conversation.

| Method | Path | Body | Rules |
|---|---|---|---|
| GET | `/api/listings/:id/assistant-chat` | - | `{ listingId, messages[{ id, from, text, at, changes }] }` (empty when new) |
| POST | `/api/listings/:id/assistant-chat/messages` | `{ from: 'company', text }` or `{ from: 'assistant', text, changes[{ id, label, undo, undone? }] }` | Company text 10-500 chars (400), max 20 company messages per hour (**429**). → **201** message |
| PATCH | `/api/listings/:id/assistant-chat/messages/:messageId/changes/:changeId` | - | Marks a change `undone: true` (the table change itself is undone through the table endpoints). |

## Admin API

All routes need `Authorization: Bearer <token>` of an **admin** account. No token / expired → `401`, student or company token → `403`. Bad ids, query or body → `400` with `error.details: [{ field, message }]`. Unknown id → `404`. Wrong state → `409`.
Every change writes an audit log entry (`action`, `details`, `byName`). Paginated lists return `{ data, page, limit, total, totalPages }` (`page` default 1, `limit` default 20, max 100).

### Company requests (FR-AD1)

#### `GET /api/admin/company-requests`
Query: `status` = `pending` (default) | `rejected` | `all`. Newest submission first.
```json
{
  "data": [{ "company": { "id": "…", "name": "Aramco Digital", "crNumber": "2051234567", "industry": "Technology", "city": "Riyadh", "submittedAt": "…" },
             "account": { "id": "…", "email": "hr@aramco.sa", "status": "pending", "rejectReason": "" } }],
  "summary": { "pending": 3, "approvedThisMonth": 5, "rejectedThisMonth": 1 }
}
```

#### `POST /api/admin/company-requests/:id/approve`
Pending or rejected company → `active`. Notifies the company. Returns the account. `409` if already active/suspended, `404` if not a company.

#### `POST /api/admin/company-requests/:id/reject`
Body: `{ "reason": "CR number does not match" }` (required). Pending company → `rejected` with `rejectReason`; the company is notified with the reason. Returns the account. `409` if not pending.

### Users (FR-AD2)

#### `GET /api/admin/users`
Query: `role` (`student` | `company`), `status` (`active` | `unverified` | `pending` | `rejected` | `suspended`), `q` (name or email, case-insensitive, literal text), `page`, `limit`. Admins are never listed. Newest first.
```json
{ "data": [{ "id": "…", "role": "student", "name": "Nora", "email": "nora@iau.edu.sa", "status": "active", "createdAt": "…" }], "page": 1, "limit": 20, "total": 1, "totalPages": 1 }
```

#### `POST /api/admin/users/:id/suspend`
Body: `{ "reason": "Spam" }` (required). Account → `suspended` with `suspendReason`; it is locked out at once.
- student: all their applications get `archived: true`
- company: its `open` and `closed` postings become `removed` (`removedReason: "Account suspended"`, old status kept in `suspendedFrom`)

Returns the account. `403` for admin accounts (including yourself), `409` if already suspended.

#### `POST /api/admin/users/:id/reactivate`
Suspended → `active`, reason cleared; undoes the suspension (applications un-archived, postings back to their old status). `409` if not suspended, `403` for admins.

### Postings (FR-AD3)

#### `GET /api/admin/listings`
Query: `status` (`open` | `closed` | `removed`), `source` (`internal` | `external`), `type` (training type), `q` (title or company), `page`, `limit`. All statuses, newest first, `company` populated (`name`).

#### `POST /api/admin/listings/:id/remove`
Body: `{ "reason": "Misleading pay" }` (required). Listing → `removed` with `removedReason`, hidden from search and its public page. The company (internal listings) gets a notification with the reason. Returns the listing. `409` if already removed.

### Imported listings (FR-AD4)

#### `GET /api/admin/imported-listings`
Query: `status` = `new` (default) | `published` | `rejected` | `all`, `sort` = `newest` (default) | `oldest`.
`duplicateOf` is populated with the published listing it may duplicate (`title companyName city trainingType durationWeeks deadline status summary`), or `null` if that listing is gone.
```json
{ "data": [{ "id": "…", "title": "Cloud Intern", "companyName": "Elm", "city": "Riyadh", "trainingType": "Internship", "deadline": "…", "externalUrl": "https://…", "status": "new", "duplicateOf": { "id": "…", "title": "Cloud Intern", "status": "open" } }],
  "counts": { "new": 4, "published": 10, "rejected": 2 } }
```

#### `PATCH /api/admin/imported-listings/:id`
Body (any of): `title` (non-empty), `companyName`, `city`, `trainingType` (`Co-op` | `Internship` | `Summer training` | `""`), `majors` (string[]), `startDate`, `deadline` (date, `null` or `""` to clear), `externalUrl` (http/https). Only while `status: "new"` (`409` otherwise). Returns the import.

#### `POST /api/admin/imported-listings/:id/publish`
Body (optional): `{ "replaceDuplicate": true }` = "keep imported" in the compare view: the listing in `duplicateOf` is removed (`removedReason: "Duplicate listing"`).
Needs `title`, `companyName`, `city`, `trainingType`, `externalUrl` and a future `deadline`, else `400` with one detail per missing field. Creates an open `external` listing and marks the import `published` with `publishedListingId`. `409` if not `new`.
```json
{ "imported": { "id": "…", "status": "published", "publishedListingId": "L1" },
  "listing": { "id": "L1", "source": "external", "companyName": "Elm", "externalUrl": "https://…", "status": "open" } }
```
Status `201`.

#### `POST /api/admin/imported-listings/:id/reject`
Import → `rejected` (also "keep existing" in the compare view). Returns the import. `409` if not `new`.

### External sources (FR-AD5)

#### `GET /api/admin/external-sources`
`{ "data": [{ "id": "…", "name": "Bayt", "url": "https://bayt.com", "schedule": "Daily", "status": "enabled", "lastSyncAt": null, "imported": 0, "lastError": null }] }`

#### `PATCH /api/admin/external-sources/:id`
Body (one or both): `status` (`enabled` | `disabled`), `schedule` (`Every 6 hours` | `Every 12 hours` | `Daily`). A disabled source imports nothing new; its listings stay. Returns the source. (Sync is not implemented: there is no real feed.)

### Statistics (FR-AD6)

#### `GET /api/admin/stats`
Query: `range` = `7` | `30` (default) | `all`. Days are UTC; ranges include today. Computed with aggregation pipelines.
```json
{ "range": "30", "students": 12, "verifiedCompanies": 6, "pendingCompanies": 2,
  "activePostings": 9, "newPostings": 4, "applications": 31,
  "byStatus": [{ "status": "Applied", "value": 10 }, { "status": "Under Review", "value": 8 }, "…"],
  "signups": [{ "date": "2026-11-05T00:00:00.000Z", "students": 1, "companies": 0 }, "…"] }
```
`students`, `newPostings` and `applications` count the range; company and active-posting counts are current totals. `signups` has one point per day (7/30) or per week starting Sunday (all time), empty points included.

### Audit log

#### `GET /api/admin/audit-log`
Query: `page`, `limit`. Newest first.
`{ "data": [{ "id": "…", "action": "Company approved", "byName": "Admin", "by": "…", "details": "Aramco Digital", "at": "…" }], "page": 1, "limit": 20, "total": 1, "totalPages": 1 }`
