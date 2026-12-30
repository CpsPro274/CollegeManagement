# SVKM Academic Portal

Ubiquitous language for academic scheduling, assessments, and student notifications in the SVKM portal.

## Language

**Scheduled Test**:
An assessment event created by an allocated faculty member for a specific **Subject Offering** and **Target Cohort** on a fixed date and time window.
_Avoid_: Exam slot, test booking, quiz event

**Target Cohort**:
The specific division and optional batch within a programme to which a **Scheduled Test** applies.
_Avoid_: Class group, student bucket

**Semester Cohort**:
The disjoint set of active students enrolled in a specific semester of a programme's active cycle (for example, Semester 1, 3, or 5).
_Avoid_: Semester batch, year group

**Subject Offering**:
The activation of a **Subject** for a specific programme, academic year, and semester within a bounded start and end date window.
_Avoid_: Course instance, semester subject

**Subject Allocation**:
The assignment of a faculty member to teach a specific **Subject Offering** for a given division and optional batch (Theory or Lab).
_Avoid_: Teacher mapping, class assignment

**Test Notification**:
An alert delivered to each active student in the **Target Cohort** when a **Scheduled Test** is created, rescheduled, or cancelled.
_Avoid_: Alert message, push ping

**Academic Calendar**:
The shared schedule view displaying **Scheduled Tests** for faculty and enrolled students across their respective subjects.
_Avoid_: Timetable, exam sheet

**Question Bank**:
A shared pool of assessment questions scoped to a **Subject**, maintained by any faculty allocated to that **Subject**.
_Avoid_: Question list, test bank

**Quiz Paper**:
The fixed set of questions randomly drawn from a **Subject**'s **Question Bank** at creation time for a **Scheduled Test**, shared by all students in its **Target Cohort**.
_Avoid_: Exam paper, question set

**Quiz Attempt**:
A student's recorded submission for a published **Scheduled Test**, including selected answers, auto-graded score, and any integrity violation status.
_Avoid_: Test session, student response

**Attendance Reconciliation**:
The post-test rule where a **Quiz Attempt**'s marks count only if the student is marked Present in the corresponding class attendance; otherwise, the student's effective result is **AB** (Absent).
_Avoid_: Attendance check, late filter

## Access & Portals

**Portal**:
One of the three role-oriented workspaces in SVKM Academic Portal (**Student Portal**, **Faculty Portal**, **Admin Portal**).
_Avoid_: Dashboard, module, console

**Role**:
A named access profile assigned to a user that aggregates **Permissions** across one or more **Portals**.
_Avoid_: User type, access group, account type

**Permission**:
An atomic `<resource>:<action>` capability granted to a **Role** within a specific **Portal**.
_Avoid_: Privilege, access right, entitlement

**Portal Access**:
A user's eligibility to open and navigate a **Portal**, determined by holding at least one **Permission** in that **Portal**.
_Avoid_: Portal membership, portal login, role access
