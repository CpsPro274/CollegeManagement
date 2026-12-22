# SVKM Academic Portal — Project Reference (`main.md`)

> Living overview of the database, Backend APIs, Frontend UI, scripts, and changelog. Updated whenever anything changes anywhere in the project.
> **UI Design Rule:** Always refer to `DESIGN.md` (SAP Analysis design language: `#0057d2` primary blue, `#ffffff` canvas, `#f5f6f7` chrome, `#eaecee` band, `#ebf8ff` band-blue, `8px`/`12px` radii) whenever creating or modifying UI components.

---

## 1. Project Structure & Stack
* **Database:** MongoDB (`SVKM` database, 9 collections via Mongoose 9)
* **Backend (`Backend/`):** Node.js + Express 5 + Mongoose + JWT + `bcryptjs` (`server.js` on port `5000`; run `npm run dev` for `node --watch server.js`)
* **Frontend (`Frontend/`):** React 19 + Vite 8 (with `/api` proxy to `http://localhost:5000`, Light/Dark theme support)

---

## 2. Database (`SVKM`, 9 Collections in `Backend/models/`)
1. **`users`** (`User.js`) — Unified auth + profile for `student`, `faculty`, and `admin` (`sapId` unique, `email` unique lowercase, `passwordHash` hidden, `name`, `phone`, `address`, `programmeId`, `designation` for faculty, `isActive`, `lastLoginAt`, `resetOtp*` hidden).
2. **`programmes`** (`Programme.js`) — `programmeCode` (unique), `name`, `hodId` (`ref: User`).
3. **`student_academic_records`** (`StudentAcademicRecord.js`) — Semester-by-semester class history (`studentId`, `programmeId`, `academicYear` `YYYY-YY`, `semester` `1..16`, `division`, `batch`, `status`: `ACTIVE|PASSED_OUT|DETAINED|DROPPED`).
4. **`subjects`** (`Subject.js`) — Master course catalog (`subjectCode` + `syllabusYear` unique pair, `name`, `credits`, `isElective`, `hasTheory`, `hasLab`).
5. **`subject_offerings`** (`SubjectOffering.js`) — Active offerings per programme/year/semester (`subjectId`, `programmeId`, `academicYear`, `semester`, `semesterStartDate`, `semesterEndDate`, `isActive`).
6. **`subject_allocations`** (`SubjectAllocation.js`) — Links `teacherId` (`User`) to `(subjectId, programmeId, semester, division, batch, type: Theory|Lab, academicYear)`.
7. **`student_enrollments`** (`StudentEnrollment.js`) — Master class roster (`studentId`, `subjectId`, `programmeId`, `academicYear`, `semester`, `division`, `batch`, `enrollmentType`: `REGULAR|ELECTIVE|BACKLOG`, `enrolledAt`).
8. **`ica`** (`Ica.js`) — Internal Continuous Assessment (`studentId`, `subjectId`, `programmeId`, `teacherId`, `examType`, `academicYear`, `semester`, `maxMarks`, `marksAwarded` in `0.5` steps, `status`: `PRESENT|ABSENT`, `lastModifiedBy`).
9. **`attendance_sessions`** (`AttendanceSession.js`) — One doc per lecture (`subjectId`, `teacherId`, `markedBy`, `programmeId`, `academicYear`, `semester`, `division`, `batch`, `type`, `hours` `1|2`, `isExtra`, `startTime`, `endTime`, `records: [{ studentId, isPresent }]`).

---

## 3. Backend API Endpoints (`Backend/routes/`)
* **`GET /api/health`** — Server & MongoDB connection health check.
* **Auth (`/api/auth/*` in `routes/auth.js`):**
  * `GET /api/auth/captcha` — Generates a math captcha (`a + b = ?`) + 5-min signed `captchaToken`.
  * `POST /api/auth/login` — Verifies captcha, `sapId`, `password`, `isActive`; detects role (`student|faculty|admin`) from `sapId`, updates `lastLoginAt`, and returns JWT + user.
  * `GET /api/auth/me` — Returns authenticated user profile (`requireAuth`).
  * `GET /api/auth/profile` — Returns full personal details (`phone`, `address`, `programmeId`, `designation`) + active `StudentAcademicRecord` for students.
  * `POST /api/auth/forgot-password`, `POST /api/auth/verify-otp`, `POST /api/auth/reset-password` — 30-second OTP password reset flow *(currently on hold in UI flow)*.
* **Faculty (`/api/faculty/*` in `routes/faculty.js`):**
  * `GET /api/faculty/allocations` — Programmes & subject allocations taught by the logged-in faculty.
  * `GET /api/faculty/roster?allocationId=` — Enrolled students for the allocation.
  * `GET /api/faculty/attendance?allocationId=` — Past lectures for the allocation.
  * `POST /api/faculty/attendance` — Marks attendance for a lecture (validates roster, duration, teacher overlap).
  * `PATCH /api/faculty/attendance/:sessionId/student` — Updates a single student's `isPresent` via `arrayFilters`.
  * `GET /api/faculty/defaulters` — Hour-weighted report of students `< 75%` across the teacher's subjects & programmes.
* **Student (`/api/student/*` in `routes/student.js`):**
  * `GET /api/student/dashboard` — Active programme, overall aggregate %, and per-subject hour-weighted attendance + Theory/Lab breakdown.
  * `GET /api/student/attendance-details?subjectId=` — Lecture-by-lecture attendance log (`Date`, `Time`, `Subject`, `Present/Absent`).
* **Admin (`/api/admin/*` in `routes/admin.js`):**
  * `GET /api/admin/overview` — Live active & soft-deleted counts across all 9 collections.
  * `GET /api/admin/graph` — Relationship graph payload (`programmes` → `offerings` → `allocations`/`teachers` → `groups`/`students`).
  * Full CRUD, soft delete (`DELETE /:id`), and restore (`POST /:id/restore`) across all 9 collections (`users`, `programmes`, `subjects`, `offerings`, `allocations`, `academic-records`, `enrollments`, `attendance`, `ica`), plus `POST /api/admin/allocations/:id/reassign` and `POST /api/admin/academic-records/move-student` (auto-syncing enrollments).

---

## 4. Frontend Pages & Components (`Frontend/src/`)
* **App Shell & Theme:**
  * `App.jsx` — Session restoration (`/api/auth/me`), role routing, and `svkm_theme` (`light` default / `dark`) persistence.
  * `components/AppShell.jsx` — Sticky top navbar (clickable **`SVKM`** brand returning to `/`, animated `ThemeToggle` + `Logout` on top-right) + left sidebar with **Attendance** (`/`), **ICA** (`/ica`), **Graph** (`/admin/graph`, Admin-only), and bottom-left **Profile** (`/profile`) buttons.
  * `components/ThemeToggle.jsx` — Animated Sun/Moon + twinkling stars Light/Dark toggle.
* **Auth & Profile UI:**
  * `pages/LoginPage.jsx` — Unified SAP ID login (auto-detects `student`/`faculty`/`admin` from SAP ID), Password, Math Captcha, and Reset Password link.
  * `pages/ResetPassword.jsx` — 3-step email + 30s OTP + new password flow.
  * `pages/ProfilePage.jsx` — `/profile` page showing personal & academic details (SAP ID, Email, Phone, Address, Programme, Designation / Sem-Div-Batch).
  * `pages/IcaPage.jsx` — `/ica` sample test ICA homepage (role-aware preview for Faculty and Student).
  * `pages/AdminPage.jsx` & `pages/AdminGraph.jsx` — `/admin` tabbed management console (Overview + all 9 collections) and `/admin/graph` draggable 4-column SVG Relationship Graph with click-to-edit details drawer.
* **Dashboards:**
  * `pages/FacultyDashboard.jsx` — Programmes → Subjects → Mark Attendance (compact grid of `Name` + `SAP ID` + `Checkbox`, all checked by default) & View/Edit Lectures + top-right **Below 75% Report** popover (personal details moved to `/profile`).
  * `pages/StudentDashboard.jsx` — Programme header, overall & per-subject attendance color-coded (**Green ≥ 85%**, **Yellow 75%–84.9%**, **Red < 75%**), and **View Detailed Attendance** log with subject/status filters (personal details moved to `/profile`).

---

## 5. Scripts & Reference Docs
* `Backend/initDb.js` — Connects to `SVKM` and runs `syncIndexes()` across all 9 models.
* `Backend/seed.js` — Resets & seeds 2 programmes (`BTECH_CS` & `BTECH_AI`), 1 admin, 7 teachers (4 CS + 3 AI), 210 students (105/prog, 35/div, 18/17 per lab batch), and 1,638 lectures (`password123` hashed via `bcryptjs`).
* `Backend/testQueries.js` — Runs 10 read/aggregation queries and 20 negative guardrail checks.
* `Backend/verifyApi.js` — End-to-end REST API smoke test (Auth, RBAC, Faculty attendance/defaulters, Student dashboard/details).
* `somethingthatcangowrong.txt` — Checklist of backend rules and deferred business-logic items.

---

## 6. Changelog
* **2026-12-21 (Latest):** Updated `AdminGraph.jsx` and `AdminGraph.css` with borderless `+`/`−` buttons, a north-east arrow (`↗`) button on each node to open the right-side details panel, a linear parent hierarchy bar above the details, a 2-column tabular DB details view, and an `Edit` toggle for editing node details.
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
