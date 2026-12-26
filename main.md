# SVKM Academic Portal — Project Reference (`main.md`)

> Living overview of the database, Backend APIs, Frontend UI, scripts, and changelog. Updated whenever anything changes anywhere in the project.
> **UI Design Rule:** Always refer to `DESIGN.md` (SAP Analysis design language: `#0057d2` primary blue, `#0040b0` primary-deep, `#ffffff` canvas, `#f5f6f7` chrome, `#eaecee` band, `#ebf8ff` band-blue, `#f7f4ff` band-lavender, `4px`/`8px`/`12px` radii, flat zero-shadow surfaces, `letter-spacing: 0`) whenever creating or modifying UI components.

---

## 1. Project Structure & Stack
* **Database:** MongoDB (`SVKM` database, 17 Mongoose models in `Backend/models/`)
* **Backend (`Backend/`):** Node.js + Express 5 + Mongoose 9 + JWT + `bcryptjs` + `nodemailer` (`server.js` on port `5000`; SSE real-time stream + in-memory auth rate limiting; run `npm run dev` for `node --watch server.js`)
* **Frontend (`Frontend/`):** React 19 + Vite 8 + `@fullcalendar/react` 7 (with `/api` proxy to `http://localhost:5000`, lazy-loaded routes, Light/Dark theme support, mobile responsive)

---

## 2. Database (`SVKM`, 17 Models in `Backend/models/`)
1. **`organizations`** (`Organization.js`) — Top-level organization tier (`organizationCode` unique e.g. `QM`, `SYMBIOSIS`, `MANIPAL`, `name`, soft-delete fields).
2. **`institutions`** (`Institution.js`) — Institutions under an organization (`organizationId`, `institutionCode` unique e.g. `SVKM`, `NMIMS`, `name`).
3. **`colleges`** (`College.js`) — Colleges under an institution (`institutionId`, `collegeCode` unique e.g. `DJSCE`, `MPSTME`, `name`).
4. **`programmes`** (`Programme.js`) — Degree programmes under a college (`collegeId`, `programmeCode` unique, `name`, `hodId` `ref: User`).
5. **`users`** (`User.js`) — Unified auth + profile for `student`, `faculty`, and `admin` (`sapId` unique, `email` unique lowercase, `passwordHash` hidden, `adminType`: `super_admin|org_admin|institute_admin|college_admin`, scoped `organizationId|institutionId|collegeId`, `name`, `phone`, `address`, `programmeId`, `designation` for faculty, `isActive`, `tokenVersion`, `lastLoginAt`, `resetOtp*` hidden).
6. **`student_academic_records`** (`StudentAcademicRecord.js`) — Semester-by-semester class history (`studentId`, `programmeId`, `academicYear` `YYYY-YY`, `semester` `1..16`, `division`, `batch`, `status`: `ACTIVE|PASSED_OUT|DETAINED|DROPPED`).
7. **`subjects`** (`Subject.js`) — Master course catalog (`subjectCode` + `syllabusYear` unique pair, `name`, `credits`, `isElective`, `hasTheory`, `hasLab`).
8. **`subject_offerings`** (`SubjectOffering.js`) — Active offerings per programme/year/semester (`subjectId`, `programmeId`, `academicYear`, `semester`, `semesterStartDate`, `semesterEndDate`, `isActive`).
9. **`subject_allocations`** (`SubjectAllocation.js`) — Links `teacherId` (`User`) to `(subjectId, programmeId, semester, division, batch, type: Theory|Lab, academicYear)`.
10. **`student_enrollments`** (`StudentEnrollment.js`) — Master class roster (`studentId`, `subjectId`, `programmeId`, `academicYear`, `semester`, `division`, `batch`, `enrollmentType`: `REGULAR|ELECTIVE|BACKLOG`, `enrolledAt`).
11. **`ica`** (`Ica.js`) — Internal Continuous Assessment (`studentId`, `subjectId`, `programmeId`, `teacherId`, `examType`, `academicYear`, `semester`, `maxMarks`, `marksAwarded` in `0.5` steps, `status`: `PRESENT|ABSENT`, `lastModifiedBy`).
12. **`attendance_sessions`** (`AttendanceSession.js`) — One doc per lecture (`subjectId`, `teacherId`, `markedBy`, `programmeId`, `academicYear`, `semester`, `division`, `batch`, `type`, `hours` `1|2`, `isExtra`, `startTime`, `endTime`, `records: [{ studentId, isPresent }]`).
13. **`timetable_slots`** (`TimetableSlot.js`) — Recurring weekly Theory & Lab schedule (`programmeId`, `academicYear`, `semester`, `division`, `batch`, `type`: `Theory|Lab`, `subjectId`, `teacherId`, `allocationId`, `dayOfWeek` `1..6`, `startTime`/`endTime` `HH:MM`, `room`).
14. **`scheduled_tests`** (`ScheduledTest.js`) — Scheduled offline tests and online proctored quizzes (`subjectId`, `allocationId`, `programmeId`, `teacherId`, `title`, `examType`, `startTime`, `endTime`, `room`, `maxMarks`, `isOnlineQuiz`, `questionCount`, `durationMinutes`, `isPublished`, `attendanceSessionId`).
15. **`questions`** (`Question.js`) — Subject-level MCQ question bank (`subjectId`, `questionText`, `options[]`, `correctIndex`, `marks`, `difficulty`, `topic`, `createdBy`).
16. **`quizattempts`** (`QuizAttempt.js`) — Student quiz submissions (`scheduledTestId`, `studentId`, unique pair, answers, `score`, `maxScore`, timestamps).
17. **`notifications`** (`Notification.js`) — User notifications (`recipientId`, `senderId`, `type`: `TEST_SCHEDULED|TEST_RESCHEDULED|TEST_CANCELLED|QUIZ_PUBLISHED|QUIZ_ENDED`, `title`, `message`, `scheduledTestId`, `isRead`).

---

## 3. Backend API Endpoints (`Backend/routes/`)
* **`GET /api/health`** — Server & MongoDB connection health check.
* **Auth (`/api/auth/*` in `routes/auth.js`):**
  * `GET /api/auth/captcha` — Generates a math captcha (`a + b = ?`) + 5-min signed `captchaToken` (one-time `jti` replay protection).
  * `POST /api/auth/login` — Verifies captcha, `sapId`, `password`, `isActive`; detects role (`student|faculty|admin`) from `sapId`, updates `lastLoginAt`, and returns JWT + user (including `adminType` and scope IDs).
  * `GET /api/auth/me` — Returns authenticated user profile (`requireAuth`).
  * `GET /api/auth/profile` — Returns full personal details (`phone`, `address`, `programmeId`, `designation`) + active `StudentAcademicRecord` for students.
  * `POST /api/auth/forgot-password`, `POST /api/auth/verify-otp`, `POST /api/auth/reset-password` — 30-second OTP password reset flow with attempt lockouts and reset tokens.
* **Realtime Events (`/api/events/stream` in `routes/events.js`):**
  * `GET /api/events/stream` — Authenticated Server-Sent Events (SSE) stream pushing `calendar_update` and `notification_update` events in real time.
* **Faculty (`/api/faculty/*` in `routes/faculty.js`):**
  * `GET /api/faculty/allocations` — Programmes & subject allocations taught by the logged-in faculty.
  * `GET /api/faculty/roster?allocationId=` — Enrolled students for the allocation.
  * `GET /api/faculty/attendance?allocationId=` — Past lectures for the allocation.
  * `POST /api/faculty/attendance` — Marks attendance for a lecture (validates roster, duration, semester dates, teacher overlap).
  * `PATCH /api/faculty/attendance/:sessionId/student` — Updates a single student's `isPresent` via `arrayFilters`.
  * `GET /api/faculty/defaulters` — Hour-weighted report of students `< 75%` across the teacher's subjects & programmes.
  * `GET /api/faculty/ica`, `POST /api/faculty/ica/bulk` — View & bulk-save ICA marks (`PRESENT`/`ABSENT`, `0.5` step validation).
  * `GET/POST /api/faculty/question-bank`, `POST /api/faculty/question-bank/bulk`, `DELETE /api/faculty/question-bank/:id` — Manage subject MCQ banks (including CSV bulk import).
  * `GET/POST /api/faculty/scheduled-tests`, `PATCH/DELETE /api/faculty/scheduled-tests/:id`, `POST /api/faculty/scheduled-tests/:id/publish`, `GET /api/faculty/scheduled-tests/:id/results`, `PATCH /api/faculty/scheduled-tests/:id/attendance-session`, `POST /api/faculty/scheduled-tests/:id/attendance` — Schedule tests/online quizzes, publish, inspect quiz results, and sync quiz attendance.
  * `GET /api/faculty/timetable` — Recurring weekly timetable slots assigned to the faculty member.
  * `GET /api/faculty/notifications`, `PATCH /api/faculty/notifications/read-all`, `PATCH /api/faculty/notifications/:id/read` — Notification inbox & read state.
* **Student (`/api/student/*` in `routes/student.js`):**
  * `GET /api/student/dashboard` — Active programme, overall aggregate %, and per-subject hour-weighted attendance + Theory/Lab breakdown.
  * `GET /api/student/attendance-details?subjectId=` — Lecture-by-lecture attendance log (`Date`, `Time`, `Subject`, `Present/Absent`).
  * `GET /api/student/ica` — Published ICA marks across enrolled subjects.
  * `GET /api/student/scheduled-tests`, `POST /api/student/scheduled-tests/:id/start`, `POST /api/student/scheduled-tests/:id/submit`, `GET /api/student/scheduled-tests/:id/result` — Calendar assessments, proctored online quiz attempt lifecycle, and results.
  * `GET /api/student/timetable` — Recurring weekly Theory + batch-filtered Lab slots for the student's active academic record.
  * `GET /api/student/notifications`, `PATCH /api/student/notifications/read-all`, `PATCH /api/student/notifications/:id/read` — Notification inbox & read state.
* **Admin (`/api/admin/*` in `routes/admin.js`):**
  * Scoped access enforcement across `super_admin`, `org_admin`, `institute_admin`, and `college_admin`.
  * `GET /api/admin/overview` — Live active & soft-deleted counts across collections.
  * `GET /api/admin/graph` & `GET /api/admin/hierarchy/children` — Relationship graph and lazy drill-down hierarchy payloads (`organizations` → `institutions` → `colleges` → `programmes` → `offerings` → `allocations`/`teachers` → `groups`/`students`).
  * Full CRUD, soft delete (`DELETE /:id`), and restore (`POST /:id/restore`) across collections (`organizations`, `institutions`, `colleges`, `users`, `programmes`, `subjects`, `offerings`, `allocations`, `academic-records`, `enrollments`, `attendance`, `ica`), plus `POST /api/admin/allocations/:id/reassign` and `POST /api/admin/academic-records/move-student` (auto-syncing enrollments).
  * `GET /api/admin/timetable`, `POST /api/admin/timetable/bulk` (`append`/`replace` modes with cohort, teacher, room, and batch conflict detection returning `409`), `DELETE /api/admin/timetable/:id`.

---

## 4. Frontend Pages & Components (`Frontend/src/`)
* **App Shell, Utilities & Theme:**
  * `App.jsx` — Session restoration (`/api/auth/me`), lazy-loaded page bundles (`React.lazy` + `Suspense`), role-guarded routing, `attendancePrefill` handoff from Calendar to Faculty Attendance, and `svkm_theme` (`light` default / `dark`) persistence.
  * `utils/userLevel.js` — `getUserLevelMeta(user)` deriving role/tier badge labels (`Super Admin`, `Org Admin`, `Institute Admin`, `College Admin`, `Faculty`, `Faculty · HOD`, `Student`) and tones.
  * `utils/sse.js` — SSE subscription client (`subscribeToEvents`) for real-time calendar and notification updates.
  * `components/AppShell.jsx` — Sticky 60px topbar with `SvkmLogo`, underline-style navigation tabs (**Attendance**, **ICA**, **Calendar** for Faculty/Student; **Graph**, **Hierarchy**, **Programmes** for Admin), clickable **User Level Indicator** chip (name + tier badge), real-time SSE **Notifications** bell dropdown, **Profile**, animated `ThemeToggle`, and **Logout**.
  * `components/SvkmLogo.jsx`, `components/ThemeToggle.jsx`, `components/Charts.jsx` (`DonutChart`, `BarChart`, `LineChart`).
  * `components/TimetableUploadModal.jsx` — Admin modal for CSV template download, bulk timetable upload (`replace`/`append`), slot filtering, and individual slot deletion.
  * `components/QuestionBankModal.jsx`, `components/QuizPlayerModal.jsx`, `components/QuizResultsModal.jsx` — MCQ question bank manager (with CSV bulk upload), timed online quiz player, and faculty/student quiz results modal.
* **Auth & Profile UI:**
  * `pages/LoginPage.jsx` — Unified SAP ID login (auto-detects `student`/`faculty`/`admin` from SAP ID), Password, Math Captcha, and Reset Password link.
  * `pages/ResetPassword.jsx` — 3-step email + 30s OTP + new password flow.
  * `pages/ProfilePage.jsx` — `/profile` page showing tier badge, personal & academic details (SAP ID, Email, Phone, Address, Programme, Designation / Sem-Div-Batch).
* **Role Pages & Dashboards:**
  * `pages/IcaPage.jsx` — `/ica` Internal Continuous Assessment page (Faculty bulk mark entry & Student ICA score viewer).
  * `pages/CalendarPage.jsx` — `/calendar` Academic Calendar (`@fullcalendar/react`) with two-storey `DESIGN.md` chrome band, Month/Week/Day/List underline view switcher, category/subject/exam-type filters, compact dot-pill Month event cards, **Upcoming Tests** hairline sidebar, recurring Timetable Class details modal (with Faculty `Mark Attendance →` prefill handoff), and Scheduled Test / Online Quiz scheduling & publishing.
  * `pages/AdminPage.jsx`, `pages/AdminGraph.jsx`, `pages/AdminHierarchy.jsx` — `/admin` & `/admin/program` management console (with Timetable CSV modal trigger), `/admin/graph` draggable/zoomable SVG Relationship Graph, and `/admin/hierarchy` drill-down tree explorer.
  * `pages/FacultyDashboard.jsx` — Programmes → Subjects → Mark Attendance (tap cards to toggle Present/Absent, prefill support from Calendar) & View/Edit Lectures + **Below 75% Report** popover.
  * `pages/StudentDashboard.jsx` — Programme header, unified Overall Attendance + Hours Breakdown card, color-coded per-subject cards, and **View Detailed Attendance** log with subject/status filters.

---

## 5. Scripts & Reference Docs
* `Backend/initDb.js` — Connects to `SVKM` and runs `syncIndexes()` across all models.
* `Backend/seed.js` — Resets & seeds 3 organizations (`QM`, `SYMBIOSIS`, `MANIPAL`), 6 institutions, 12 colleges, 24 programmes, 120 teachers, 1,080 students, 6 admins, lectures, non-conflicting weekly timetable slots, question bank MCQs, scheduled tests/quizzes, ICA records, and notifications (`password123` hashed via `bcryptjs`).
* `Backend/seedAdmins.js` — Idempotently seeds/updates the 6 tiered admin accounts (`super_admin`, `org_admin`, `institute_admin`, `college_admin`).
* `Backend/migrateQm.js` — Backfills `QM` organization linkage on existing institutions.
* `Backend/testQueries.js` — Runs 10 read/aggregation queries and 20 negative guardrail checks.
* `Backend/verifyApi.js` — End-to-end REST API smoke test (Auth, RBAC, Faculty attendance/defaulters, Student dashboard/details).
* `DESIGN.md`, `GLOSSARY.md`, `LOGIN_CREDENTIALS.md`, `qa_report/` — Design specification, domain glossary, seeded login credentials, and QA audit artifacts.

---

## 6. Changelog
* **2026-12-24 (Latest):** Added persistent **User Level Indicator** chip in `AppShell.jsx`/`AppShell.css` and `ProfilePage.jsx` via `Frontend/src/utils/userLevel.js` (`Super Admin`, `Org Admin`, `Institute Admin`, `College Admin`, `Faculty` / `Faculty · HOD`, `Student`).
* **2026-12-24:** Aligned all Frontend components and pages (`AppShell`, `ThemeToggle`, `Charts`, `TimetableUploadModal`, `LoginPage`, `ProfilePage`, `IcaPage`, `StudentDashboard`, `FacultyDashboard`, `AdminPage`, `AdminGraph`, `AdminHierarchy`, `CalendarPage`, `App.css`, `index.css`) to `DESIGN.md` (`#0057d2`/`#0040b0`, underline tabs, flat zero-shadow surfaces, `4px`/`8px`/`12px` radii, `letter-spacing: 0`).
* **2026-12-24:** Redesigned `CalendarPage.jsx` & `CalendarPage.css` with `DESIGN.md` two-storey chrome band, hairline `Upcoming Tests` sidebar, and compact dot-pill Month view cards with `#7c3aed` today circle; fixed Tuesday `CS303` Theory vs `CS301` Lab (`A1`) seeded slot overlap in `Backend/seed.js` (moved `CS303` to `09:00–10:00`).
* **2026-12-24:** Added recurring weekly **Timetable** support (`TimetableSlot.js`, `/api/admin/timetable*`, `/api/faculty/timetable`, `/api/student/timetable`, `TimetableUploadModal.jsx`, Calendar class display + Faculty `Mark Attendance →` handoff).
* **2026-12-23:** Added `SvkmLogo.jsx`, mobile responsiveness across topbar/pages/modals, and `LOGIN_CREDENTIALS.md`.
* **2026-12-23:** Added real-time **SSE** updates (`Backend/routes/events.js`, `Frontend/src/utils/sse.js`) for Calendar and Notifications.
* **2026-12-22:** Added **Academic Calendar & Proctored Online Quizzes** (`ScheduledTest.js`, `Question.js`, `QuizAttempt.js`, `Notification.js`, `CalendarPage.jsx`, `QuestionBankModal.jsx`, `QuizPlayerModal.jsx`, `QuizResultsModal.jsx`) and route-level **Lazy Loading** in `App.jsx`.
* **2026-12-22:** Added `Organization` tier, scoped admin tiers (`seedAdmins.js`, `migrateQm.js`), `/admin/hierarchy` (`AdminHierarchy.jsx`), `/admin/program` view, and `GLOSSARY.md` / `qa_report/`.
* **2026-12-21:** Updated `AdminGraph.jsx` and `AdminGraph.css` with borderless `+`/`−` buttons, a north-east arrow (`↗`) button on each node to open the right-side details panel, a linear parent hierarchy bar above the details, a 2-column tabular DB details view, and an `Edit` toggle for editing node details.
* **2026-12-21:** Added a compact `Present` / `Absent` status pill (`.stu-status-pill`) on the right side of each student attendance card in `FacultyDashboard.jsx` and `FacultyDashboard.css`.
* **2026-12-21:** Updated root `.gitignore` to ignore `node_modules/`, `.env` / `.env.*` (keeping `!.env.example`), `dist/`, `build/`, logs, coverage, and OS/editor files.
* **2026-12-21:** Updated `AdminGraph.jsx`, `AdminPage.jsx`, and `App.jsx` so only the `+`/`−` button expands/collapses graph nodes, while clicking a node navigates directly to its corresponding Admin table tab (`/admin?tab=...`).
* **2026-12-21:** Removed the `Lecture-by-Lecture Attendance Trend (%)` `LineChart` and its unused import from `FacultyDashboard.jsx`.
* **2026-12-21:** Updated Faculty attendance marking cards (`FacultyDashboard.jsx`, `FacultyDashboard.css`) to show only the last 3 digits of each student's SAP ID, remove checkboxes so clicking anywhere on a card toggles Present/Absent, and use neutral styling for Present cards while keeping red highlighting for Absent cards.
* **2026-12-21:** Moved navigation & Profile into the top navbar (`AppShell.jsx`, removing the 220px left rail); sorted & grouped Faculty subject cards with filter pills and uniform `Type`/`Div` badges, moved `Submit Attendance` inline next to `End Time`, and defaulted `Start Time` to the nearest past hour (`FacultyDashboard.jsx`).
* **2026-12-21:** Updated `Backend/seed.js` to 2 colleges (`DJSCE`, `MPSTME`), 4 programmes (`2`/college), 7 active subjects per programme (`4` shared + `3` unique), 20 teachers (`5`/programme), and 360 students (`30`/division, `15`/`15` per batch).
* **2026-12-21:** Replaced the Student/Faculty login switcher with a unified SAP ID login (`auth.js` & `LoginPage.jsx`) that automatically detects `student`, `faculty`, or `admin` from the user's SAP ID.
* **2026-12-21:** Propagated **`Parent Deleted`** status across `offerings`, `allocations`, `academic-records`, `enrollments`, `attendance`, and `ica` in `admin.js` and `AdminPage.jsx` when their Programme, College, or Institution is soft-deleted.
* **2026-12-21:** Populated parent `isDeleted` on `colleges` & `programmes` in `Backend/routes/admin.js` and updated `AdminPage.jsx` to show **`Parent Deleted`** when an Institution or College is soft-deleted.
* **2026-12-21:** Ordered `AdminPage.jsx` overview chips in strict hierarchy order (`Institutions → Colleges → Programmes → Subjects → Offerings → Users → Allocations → Academic Records → Enrollments → Attendance → ICA`).
* **2026-12-21:** Removed the redundant `.admin-tabs` row from `AdminPage.jsx` since the clickable top Overview banner chips already switch between all 11 collections.
* **2026-12-21:** Removed the overriding `.status-red` red background/border in `StudentDashboard.css` so `< 65%` cards stay neutral and only the percentage number and progress bar are red.
* **2026-12-21:** Combined Overall Aggregate Attendance and Overall Hours Breakdown donut into one unified top card in `StudentDashboard.jsx` and removed the redundant `Subject Attendance (75% Target)` bar chart.
* **2026-12-21:** Polished `StudentDashboard` & `Charts`: 3-column course grid, `2fr/1fr` top row (Overall + Donut), `65%–84.9%` amber warning tier, neutral card borders, `75%` progress ticks, `.toFixed(2)` percentages, hidden `0/0` lab stats, and neutral `Logout` button.
* **2026-12-21:** Added reusable SVG chart components (`Frontend/src/components/Charts.jsx` & `Charts.css` — `DonutChart`, `BarChart`, `LineChart` styled with `DESIGN.md`) to `StudentDashboard.jsx`, `FacultyDashboard.jsx`, and `IcaPage.jsx`.
* **2026-12-21:** Removed the top `.ica-header` banner from `IcaPage.jsx` so `/ica` opens directly onto the ICA panel.
* **2026-12-21:** Added barycenter/parent-`y` vertical sorting in `AdminGraph.jsx` (`buildLayout`) so top branches stay on top and bottom branches stay on the bottom without criss-crossing edges.
* **2026-12-21:** Added canvas-only zoom (`40%`–`200%` via `Ctrl + Scroll` / pinch or floating `− / 100% / +` controls) to `/admin/graph` (`AdminGraph.jsx` & `AdminGraph.css`) with scale-aware node dragging and SVG edge alignment.
* **2026-12-21:** Added **Institution (`SVKM`)** and **Colleges (`DJSCE` → `BTECH_CS`, `MPSTME` → `BTECH_AI`)** hierarchy across `Institution.js`, `College.js`, `Programme.js`, `User.js`, `seed.js`, `/api/admin/institutions` & `/api/admin/colleges`, softlock checks in `student.js` & `faculty.js`, `AdminPage.jsx` (11-chip overview), and the 6-level `AdminGraph.jsx` (`Institution → Colleges → Programmes → Subjects → Teachers → Batches/Students`).
* **2026-12-21:** Expanded all main page containers (`FacultyDashboard.css`, `StudentDashboard.css`, `IcaPage.css`, `ProfilePage.css`) to `max-width: 100%` to match `AdminPage` and `AdminGraph`.
* **2026-12-21:** Expanded `AdminPage.css` to full width (`max-width: 100%`) and set `.admin-overview-banner` to `repeat(9, minmax(0, 1fr))` so all 9 overview chips stay on a single row.
* **2026-12-21:** Formatted `academicRecords` as `Academic Records` in `AdminPage.jsx` overview banner and widened chip `minmax(132px, 1fr)` to prevent text overflow.
* **2026-12-21:** Removed the `Overview` tab from `AdminPage.jsx` filters and moved live collection counts into a compact clickable top banner styled with `DESIGN.md`.
* **2026-12-21:** Removed the top `ADMIN CONSOLE` header banner from `AdminPage.jsx` so `/admin` opens directly onto the collection tabs.
* **2026-12-21:** Redesigned global UI theme (`index.css`) and app shell chrome (`AppShell.css`) using `DESIGN.md` (SAP Analysis tokens: `#0057d2` primary blue, `#ffffff` canvas, `#f5f6f7` 60px navbar/sidebar chrome, `#eaecee` band, `#ebf8ff` band-blue); recorded `DESIGN.md` as the standing UI reference in `main.md`.
* **2026-12-21:** Enforced soft-delete (`isDeleted: { $ne: true }`) checks for `Programme`, `Subject`, `SubjectOffering`, and `User` across Student (`dashboard`, `attendance-details`), Faculty (`allocations`, `defaulters`), and Admin Graph (`GET /api/admin/graph`).
* **2026-12-21:** Hid the visible right and bottom scrollbars on `/admin/graph` (`AdminGraph.css`) while keeping drag-to-pan and scrolling active.
* **2026-12-21:** Removed top column heading labels from `/admin/graph` (`AdminGraph.jsx`) and added generous overscroll padding (`+400px`) beyond the outermost nodes.
* **2026-12-21:** Added click-and-drag mouse panning across the `/admin/graph` canvas (`AdminGraph.jsx` & `AdminGraph.css`) alongside individual node drag-and-drop.
* **2026-12-21:** Centered `/admin/graph` (`AdminGraph.jsx`) in the viewport and increased spacing (`140px` column gaps, `130–160px` vertical steps, extra room for expanded batches) while preserving manually dragged nodes.
* **2026-12-18:** Added a root **`College`** node (`SVKM`) to `/admin/graph` (`AdminGraph.jsx`) that collapses/expands both Programmes (`BTECH_CS` & `BTECH_AI`) by default.
* **2026-12-18:** Set `/admin/graph` (`AdminGraph.jsx`) to start collapsed by default (showing Programmes first and expanding step-by-step via `+`).
* **2026-12-18:** Made all levels of `/admin/graph` (`Programmes`, `Subjects`, `Teachers`, and `Batches`) collapsible/expandable via `−` / `+` buttons (`AdminGraph.jsx`).
* **2026-12-18:** Simplified `/admin/graph` (`AdminGraph.jsx`) to show only the full-canvas interactive graph (plus edit drawer on node click), removing the header banner and filter toolbar.
* **2026-12-18:** Moved Admin Relationship Graph to the left sidebar under **ICA** (`/admin/graph`), added free-form drag-and-drop for all nodes with **Reset Layout**, and added a click-to-edit details drawer (`AdminGraph.jsx`).
* **2026-12-18:** Added interactive 4-column SVG Relationship Graph (`Programmes → Subjects → Teachers → Batches/Students`) via `GET /api/admin/graph` and `AdminGraph.jsx` tab in `/admin`.
* **2026-12-18:** Added second programme `BTECH_AI` (`Bachelor of Technology in Artificial Intelligence`) in `Backend/seed.js`; split 7 teachers (`4` CS + `3` AI) and 210 students (`105` per programme, `35` per division, `18`/`17` per lab batch) with 1,638 total lectures.
* **2026-12-18:** Added full Admin access (`Backend/routes/admin.js` + tabbed `AdminPage.jsx` console), uniform `isDeleted`/`deletedAt` soft deletes across all 9 models (`isDeleted: { $ne: true }` in active routes), and auto-synced student division/batch moves.
* **2026-12-18:** Enabled `admin` logins via the Faculty Login option in `Backend/routes/auth.js` and added `/admin` routing (`AdminPage.jsx`) in `Frontend/src/App.jsx`.
* **2026-12-18:** Switched UI theme tokens (`Frontend/src/index.css`) and primary action buttons (`FacultyDashboard.css`, `LoginPage.css`) to lighter, softer colors across both Light and Dark modes.
* **2026-12-18:** Added `Backend/verifyApi.js` end-to-end API smoke test and verified DB, Backend APIs, and Frontend production build.
* **2026-12-18:** Seeded 1,000 additional `AttendanceSession` documents (40 per allocation across all 25 allocations, Jul–Oct 2026; 1,038 total lectures) and reassigned `CS301` Lab Batch `A2` to `Prof. R. Verma` (`50001230002`) in `Backend/seed.js`.
* **2026-12-18:** Added Faculty roster search + `All Present`/`All Absent` bulk buttons, searchable Below 75% Report popover (with Esc/outside-click close), and Student 75% target helper hints.
* **2026-12-18:** Added `semesterStartDate` & `semesterEndDate` to `SubjectOffering` and enforced lecture date/time boundaries in `POST /api/faculty/attendance` and `FacultyDashboard`.
* **2026-12-18:** Added **Attendance** (`/`) and **ICA** (`/ica`) navigation buttons to the left sidebar and created the sample test `IcaPage.jsx` homepage.
* **2026-12-18:** Styled and aligned the per-card **View Detailed Attendance** button on `StudentDashboard`, normalized subject ID filtering, and added a **Back to Courses** button.
* **2026-12-18:** Added 37 conducted `AttendanceSession` lectures in `Backend/seed.js` across all 5 active subjects, 3 divisions (`A`, `B`, `C`), and 6 lab batches (`A1`/`A2`, `B1`/`B2`, `C1`/`C2`).
* **2026-12-18:** Expanded `Backend/seed.js` to 7 teachers, 5 active subjects (including `CS302` elective and `CS305` no-lab core), and 210 students (70 per division, 35 per batch).
* **2026-12-18:** Removed `Good (85%+)` / `Satisfactory` / `Below 75%` status tag pills and the color legend row from `StudentDashboard`.
* **2026-12-18:** Removed `BTECH_CS • STUDENT PORTAL` badge from Student Dashboard and expanded `B.Tech` to `Bachelor of Technology in Computer Science`.
* **2026-12-18:** Added bottom-left sidebar **Profile** button, `/profile` page (`ProfilePage.jsx`) + `GET /api/auth/profile`, and removed personal details from Faculty & Student dashboards.
* **2026-12-18:** Added `SVKM` brand text to top-left of navbar; created `main.md`.
* **2026-12-18:** Added Student Detailed Attendance view (`/api/student/attendance-details` + UI filters/table).
* **2026-12-18:** Added `AppShell` (top navbar with `ThemeToggle` + `Logout`, empty left sidebar) and animated Light/Dark theme toggle across all pages.
* **2026-12-18:** Converted Faculty attendance marking/viewing into a compact grid of student boxes (`Name`, `SAP ID`, `Checkbox`) and polished light-mode colors.
* **2026-12-18:** Switched Login captcha to a simple math challenge (`a + b = ?`).
* **2026-12-18:** Built Student Dashboard (Programme header + Green/Yellow/Red aggregate attendance) and Faculty Dashboard (Programmes → Subjects → Attendance + Below 75% Report).
* **2026-12-18:** Built Login page + Express/JWT/bcrypt auth API + 30s OTP reset routes; refactored DB to 9 collections (unified `users` + `subject_offerings`).
