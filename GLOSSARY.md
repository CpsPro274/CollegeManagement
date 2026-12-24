# SVKM Academic Portal

Ubiquitous language for academic scheduling, assessments, and student notifications in the SVKM portal.

## Language

**Scheduled Test**:
An assessment event created by an allocated faculty member for a specific **Subject Offering** and **Target Cohort** on a fixed date and time window.
_Avoid_: Exam slot, test booking, quiz event

**Target Cohort**:
The specific division and optional batch within a programme to which a **Scheduled Test** applies.
_Avoid_: Class group, student bucket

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
