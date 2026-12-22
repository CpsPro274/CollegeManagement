# SVKM Academic Portal — QA Summary

**Interactive Report:** [index.html](index.html)  
**Generated:** 2026-12-22  
**Source Artifacts:** `api_report.json` · `frontend_report.json` · `visual_report.json`  
**Repo Integrity:** Zero files modified under `Backend/` or `Frontend/`.

---

## Overall Metrics

| Metric | Value | Breakdown |
|---|---|---|
| **Total Checks** | **81** | API/DB `40` · Frontend `15` · Visual QA `26` |
| **Pass** | **11** (13.6%) | API `7` · Frontend `1` · Visual `3` |
| **Fail** | **34** (42.0%) | API `24` · Frontend `8` · Visual `2` |
| **Warn** | **24** (29.6%) | API `9` · Frontend `6` · Visual `9` *(note: API CHK-02/03/04 live runs blocked)* |
| **Blocked (Permission Timeout)** | **6** (7.4%) | `VIS-01..VIS-06` (plus API live probes / DB check / `verifyApi.js`) |
| **Blocked (CAPTCHA Gate)** | **6** (7.4%) | `VIS-07..VIS-12` (authenticated UI screens) |
| **Total Bugs (raw)** | **77** | **3 Critical · 20 High · 30 Medium · 24 Low** *(3 cross-agent overlaps)* |
| **Frontend Build** | **PASS** | Vite 8.4.4 · 127ms · 38 modules (`index-CJV66tQT.js` 329.14 kB) |
| **Frontend ESLint** | **FAIL** | **29 errors, 4 warnings** (`16 no-unused-vars`, `13 set-state-in-effect`, `4 exhaustive-deps`) |
| **Screenshots Captured** | **0** | Live capture `blocked_by_permission_timeout` · 6 auth screens `blocked_by_captcha_gate` |

> **Cross-agent overlaps (counted once per source JSON):** `AppShell.css:8` topbar overflow (`FE-BUG-15` / `VIS-BUG-02`), `Frontend/index.html:7` title `'frontend'` (`FE-BUG-33` / `VIS-BUG-04`), and `LoginPage.jsx:18-20` silent CAPTCHA error (`FE-BUG-20` / `VIS-BUG-11`).

---

## Visual Coverage Status

- **Unauthenticated captures (0 / 5 PNGs saved — `blocked_by_permission_timeout`):** `login-desktop-light.png`, `login-desktop-dark.png`, `login-mobile-light.png`, `reset-password-desktop-light.png`, `admin-unauth-redirect.png`. Shell permission prompt timed out after 60s before browser discovery / Vite launch; no retry or workaround attempted.
- **Authenticated screens (6 — `blocked_by_captcha_gate`):** `AdminGraph` (`/admin/graph`), `AdminPage` (`/admin`), `FacultyDashboard` (`/`), `StudentDashboard` (`/`), `IcaPage` (`/ica`), `ProfilePage` (`/profile`). Protected by login + math CAPTCHA; never bypassed or forged.
- **Database live check (`blocked_by_permission_timeout`):** Read-only Mongoose integrity check and `:5000` probes could not run; expected counts & invariants audited statically from `Backend/seed.js` and all 12 models.
- **`Backend/testQueries.js` intentionally skipped:** Test #5 inserts `2026-12-16T03:30:00Z` while `seed.js:397` seeds `2026-12-17T03:30:00Z` — running it permanently mutates `attendance_sessions`.

---

## Top Critical & High Findings

### Critical (3)
1. **`BUG-01` — `Backend/utils/mailer.js:33` / `routes/auth.js:139`:** `devOtp` plaintext password reset OTP returned in HTTP response whenever SMTP env vars are unset (no `NODE_ENV` guard) → full account takeover including admin.
2. **`BUG-02` — `Backend/middleware/auth.js:3`:** Hardcoded `JWT_SECRET` fallback (`'svkm-dev-secret-change-in-prod'`) with no startup check → forged admin JWTs and CAPTCHA tokens if unset.
3. **`FE-BUG-01` — `Frontend/src/pages/IcaPage.jsx:7`:** Admin users clicking ICA fall into the student branch, call `GET /api/student/ica` (403 Forbidden), and silently see `"No ICA marks recorded yet."` because `r.ok` is unchecked (`FE-BUG-07`).

### Highest-Impact High Findings (selected from 20)
- **`BUG-03` — `Backend/routes/admin.js:190,197,206`:** `passwordHash` and `resetOtp*` fields leaked in `POST`/`PATCH /api/admin/users` responses.
- **`BUG-04` — `Backend/routes/admin.js:86,97,185,201`:** Mass assignment across admin CRUD and user create/update routes.
- **`BUG-05` / `BUG-06` / `BUG-07` — Auth hardening:** Reset OTP lacks attempt lockout, expiry token, and `isDeleted` filter (`auth.js:203`); stateless CAPTCHA JWT is replayable for 5 min (`auth.js:33`); `requireAuth` never checks `isActive`/`isDeleted`/role (`middleware/auth.js:5`).
- **`BUG-08` — `Backend/routes/faculty.js:512`:** `POST /api/faculty/ica/bulk` lacks enrollment authz (can modify any student's ICA across institutions), `examType`/status validation, whitespace handling, `deletedAt` clearing, and division scoping.
- **`BUG-09` — `Backend/routes/admin.js:604`:** Incomplete QM soft-delete cascades and read-time hierarchy filtering (`/graph` groups omit `activeProgIds`; `/api/student/ica` omits all soft-delete checks).
- **`BUG-10` — `Backend/routes/admin.js:370`:** `move-student` corrupts non-lab `StudentEnrollment.batch`, omits `academicYear` and `User.programmeId/collegeId` sync, and lacks a transaction.
- **`BUG-12` — `Backend/routes/admin.js:75`:** Uncapped `?limit=` and silent truncation of seeded data: `attendance_sessions` 150/1,742 (**91.4% hidden**), `student_enrollments` 300/2,520 (**88.1% hidden**), `ica` 200/360 (**44.4% hidden**), `student_academic_records` 300/360 (**16.7% hidden**).
- **`BUG-13` — `Backend/testQueries.js:358`:** Duplicate-key date mismatch (`2026-12-16` vs seeded `2026-12-17`) mutates live DB.
- **`FE-BUG-02` / `FE-BUG-03` — `AdminPage.jsx:210,213`:** Attendance create omits required `records[]` (always 400); default `batch: 'ALL'` on Theory allocations breaks faculty roster matching.
- **`FE-BUG-04` / `FE-BUG-05` — `AdminGraph.jsx:875,365`:** Failed `/api/admin/graph` load renders a blank page hiding the error; `"Saved & synced!"` toast is wiped instantly by the `useEffect([selection, view])` reload effect.
- **`FE-BUG-06` — `AdminPage.jsx:239`:** Both `AdminPage` and `AdminGraph` allow `hodId: null` despite `Programme.hodId` being `required: true`.
- **`FE-BUG-08` — `AdminGraph.css:234`:** Hardcoded `background: #ffffff` on `.drawer-lineage.lineage-tree` breaks dark mode readability.
- **`FE-BUG-09` — `AdminPage.jsx:333`:** ESLint fails (29 errors, 4 warnings) including 11 duplicated unused `getAllItemFields` blocks.
- **`VIS-BUG-01` — `LoginPage.css:213`:** Dark-mode `.submit-btn` `#ffffff` on `#6bc0ff` yields **1.98:1** contrast (hover **2.56:1**), failing WCAG AA.
