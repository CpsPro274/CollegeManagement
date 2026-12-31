# SVKM Academic Portal

Full-stack academic management portal with role-based workspaces for **Students**, **Faculty**, and **Administrators**, featuring attendance tracking, ICA grading, weekly timetables, an academic calendar, online proctored quizzes, real-time SSE notifications, and dynamic RBAC.

## Tech Stack

- **Backend:** Node.js, Express 5, Mongoose 9 (MongoDB `SVKM` database), JWT (`jsonwebtoken`), `bcryptjs`, `nodemailer`
- **Frontend:** React 19, Vite 8, `@fullcalendar/react` 7
- **Testing:** Playwright (`@playwright/test`)

## Features

- **Unified Authentication & Security:** SAP ID login with math captcha, JWT with `tokenVersion` revocation, per-IP rate limiting on auth endpoints, and 30-second OTP password reset via SMTP (`nodemailer`) or dev console fallback.
- **Student Portal:** Hour-weighted overall and per-subject attendance (Theory/Lab split), lecture-by-lecture logs, ICA marks, weekly timetable, academic calendar, timed online MCQ quizzes, and real-time notifications.
- **Faculty Portal:** Subject allocations, class rosters, lecture attendance marking & editing, `< 75%` defaulter reports, bulk ICA mark entry (`0.5` step validation), MCQ question bank (with CSV import), test/quiz scheduling & publishing, and quiz results/attendance sync.
- **Admin Portal:** Hierarchical multi-tenant scoping (`super_admin`, `org_admin`, `institute_admin`, `college_admin`) across Organizations, Institutions, Colleges, Programmes, Subjects, Offerings, Allocations, Academic Records, Enrollments, Attendance, and ICA — with soft-delete/restore, bulk CSV timetable upload with conflict detection, SVG Relationship Graph, Hierarchy Explorer, and RBAC management.

## Project Structure

```text
SVKM/
├── Backend/
│   ├── server.js              # Express app, security headers, rate limiters, API routes
│   ├── initDb.js              # Syncs Mongoose indexes across all 20 models
│   ├── seed.js                # Resets & seeds sample academic data (dev only)
│   ├── seedAdmins.js          # Idempotently syncs tiered admin accounts
│   ├── middleware/            # auth, rbac, adminScope
│   ├── models/                # 20 Mongoose schemas + RBAC constants
│   ├── routes/                # auth, faculty, student, admin, events (SSE), rbac
│   ├── scripts/               # seedRbac.js, seedNewSemester.js
│   ├── tests/                 # Playwright E2E specs
│   └── utils/                 # logger, mailer, quizHelpers, rbacCache, sseBus
├── Frontend/
│   ├── vite.config.js         # Proxies /api to http://localhost:5000
│   └── src/
│       ├── App.jsx            # Routing, session restore, theme state
│       ├── components/        # AppShell, Charts, Quiz & Timetable modals
│       ├── pages/             # Login, ResetPassword, Profile, Dashboards, Calendar, ICA, Admin views
│       └── utils/             # rbac, sse, userLevel
└── .gitignore
```

## Prerequisites

- Node.js (LTS recommended)
- MongoDB instance or Atlas cluster

## Environment Variables

Copy [`.env.example`](.env.example) to `.env` in the repository root (`SVKM/.env`) and fill in values:

```env
# Required
MONGO_URI=mongodb://localhost:27017
JWT_SECRET=replace-with-a-random-secret-at-least-32-chars

# Optional Server
PORT=5000
NODE_ENV=development
LOG_TO_FILE=true

# Optional SMTP (password reset OTP & test notifications)
SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASS=
SMTP_FROM=
ALLOW_DEV_OTP=true

# Optional Playwright E2E
PLAYWRIGHT_BASE_URL=http://localhost:5173
PLAYWRIGHT_API_URL=http://localhost:5000
STUDENT_TOKEN=
FACULTY_TOKEN=
ADMIN_TOKEN=
```

> `JWT_SECRET` must be at least 32 characters when `NODE_ENV=production`. Set `ALLOW_DEV_OTP=true` only in `NODE_ENV=development` to log OTPs to the server console when SMTP is not configured.

## Setup & Running Locally

### 1. Install dependencies

```bash
cd Backend && npm install
cd ../Frontend && npm install
```

### 2. Initialize database & seed data

Run from `Backend/`:

```bash
node initDb.js
node seed.js
node scripts/seedRbac.js
```

> `seed.js` drops and recreates sample collections using the dev password `password123`. Do not run `seed.js` against a production database.

### 3. Start Backend & Frontend

In terminal 1 (`Backend/`):

```bash
npm run dev
```

In terminal 2 (`Frontend/`):

```bash
npm run dev
```

- Frontend runs at `http://localhost:5173` (proxies `/api` requests to `http://localhost:5000`).
- Backend health check: `GET http://localhost:5000/api/health`.

## Scripts & Testing

- **Frontend lint & build** (from `Frontend/`):
  ```bash
  npm run lint
  npm run build
  ```
- **Playwright E2E tests** (from `Backend/`, with backend and frontend running):
  ```bash
  npx playwright test
  ```
