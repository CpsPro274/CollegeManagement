const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });
const assert = require("assert");
const mongoose = require("mongoose");
const { AttendanceSession, Subject } = require("./models");

const BASE_URL = process.env.API_BASE_URL || "http://localhost:5000";

function solveMathCaptcha(question) {
  const match = String(question).match(/(\d+)\s*\+\s*(\d+)/);
  if (!match) throw new Error(`Unexpected captcha question: ${question}`);
  return String(Number(match[1]) + Number(match[2]));
}

async function api(endpoint, { method = "GET", token, body } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${BASE_URL}${endpoint}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function getCaptcha() {
  const res = await api("/api/auth/captcha");
  assert.strictEqual(res.status, 200, "GET /api/auth/captcha should return 200");
  assert.ok(res.data.captchaToken && res.data.question, "Captcha response missing fields");
  return {
    captchaToken: res.data.captchaToken,
    captchaAnswer: solveMathCaptcha(res.data.question),
  };
}

async function run() {
  console.log(`Verifying SVKM API at ${BASE_URL}...`);
  let createdSessionId = null;
  let createdSubjectId = null;

  try {
    // 1. Health check
    const health = await api("/api/health");
    assert.strictEqual(health.status, 200, "GET /api/health failed");
    assert.strictEqual(health.data.status, "ok", "Health status not ok");
    assert.strictEqual(health.data.db, "connected", "MongoDB not connected");
    console.log("PASS — GET /api/health (MongoDB connected)");

    // 2. Captcha & Login negative checks
    const badCaptcha = await getCaptcha();
    const wrongCapRes = await api("/api/auth/login", {
      method: "POST",
      body: {
        sapId: "50001230002",
        password: "password123",
        captchaToken: badCaptcha.captchaToken,
        captchaAnswer: "99999",
      },
    });
    assert.strictEqual(wrongCapRes.status, 400, "Wrong captcha should return 400");
    console.log("PASS — POST /api/auth/login rejects invalid captcha (400)");

    // 3. Unified SAP ID logins (Faculty, Student, Admin)
    const facCap = await getCaptcha();
    const facLogin = await api("/api/auth/login", {
      method: "POST",
      body: {
        sapId: "50001230002",
        password: "password123",
        ...facCap,
      },
    });
    assert.strictEqual(facLogin.status, 200, "Faculty login should succeed");
    assert.strictEqual(facLogin.data.user?.role, "faculty", "Expected faculty role");
    const facultyToken = facLogin.data.token;
    assert.ok(facultyToken, "Faculty JWT missing");
    console.log("PASS — Unified login: Faculty (50001230002)");

    const stuCap = await getCaptcha();
    const stuLogin = await api("/api/auth/login", {
      method: "POST",
      body: {
        sapId: "60004220001",
        password: "password123",
        ...stuCap,
      },
    });
    assert.strictEqual(stuLogin.status, 200, "Student login should succeed");
    assert.strictEqual(stuLogin.data.user?.role, "student", "Expected student role");
    const studentToken = stuLogin.data.token;
    assert.ok(studentToken, "Student JWT missing");
    console.log("PASS — Unified login: Student (60004220001)");

    const adminCap = await getCaptcha();
    const adminLogin = await api("/api/auth/login", {
      method: "POST",
      body: {
        sapId: "10000000001",
        password: "password123",
        ...adminCap,
      },
    });
    assert.strictEqual(adminLogin.status, 200, "Admin login should succeed");
    assert.strictEqual(adminLogin.data.user?.role, "admin", "Expected admin role");
    const adminToken = adminLogin.data.token;
    console.log("PASS — Unified login: Admin (10000000001)");

    // 4. Auth me & profile + RBAC
    const unauth = await api("/api/faculty/allocations");
    assert.strictEqual(unauth.status, 401, "Unauthenticated request should return 401");
    const stuToFac = await api("/api/faculty/allocations", { token: studentToken });
    assert.strictEqual(stuToFac.status, 403, "Student calling faculty route should return 403");
    const facToStu = await api("/api/student/dashboard", { token: facultyToken });
    assert.strictEqual(facToStu.status, 403, "Faculty calling student route should return 403");
    console.log("PASS — Auth & RBAC isolation (401 / 403)");

    const facProfile = await api("/api/auth/profile", { token: facultyToken });
    assert.strictEqual(facProfile.status, 200, "Faculty /api/auth/profile failed");
    const stuProfile = await api("/api/auth/profile", { token: studentToken });
    assert.strictEqual(stuProfile.status, 200, "Student /api/auth/profile failed");
    assert.ok(stuProfile.data.academicRecord, "Student profile missing academicRecord");
    console.log("PASS — GET /api/auth/profile (Faculty & Student)");

    // 5. Faculty allocations, roster, attendance, date guardrail, PATCH, defaulters
    const allocRes = await api("/api/faculty/allocations", { token: facultyToken });
    assert.strictEqual(allocRes.status, 200, "GET /api/faculty/allocations failed");
    const allocations = allocRes.data.programmes.flatMap((p) => p.allocations);
    assert.ok(allocations.length >= 4, `Expected >= 4 allocations for Prof. R. Verma, got ${allocations.length}`);
    const a2Alloc = allocations.find((a) => a.subject.subjectCode === "CS301" && a.batch === "A2");
    assert.ok(a2Alloc, "CS301 Lab Batch A2 allocation missing for Prof. R. Verma");
    console.log(`PASS — GET /api/faculty/allocations (${allocations.length} allocations including CS301 Lab A2)`);

    const rosterRes = await api(`/api/faculty/roster?allocationId=${a2Alloc._id}`, { token: facultyToken });
    assert.strictEqual(rosterRes.status, 200, "GET /api/faculty/roster failed");
    assert.strictEqual(rosterRes.data.students.length, 15, "Expected 15 students in Batch A2");
    console.log("PASS — GET /api/faculty/roster (15 students in CS301 Lab A2)");

    const pastRes = await api(`/api/faculty/attendance?allocationId=${a2Alloc._id}`, { token: facultyToken });
    assert.strictEqual(pastRes.status, 200, "GET /api/faculty/attendance failed");
    assert.ok(pastRes.data.sessions.length >= 15, "Expected >= 15 seeded sessions for CS301 Lab A2");
    console.log(`PASS — GET /api/faculty/attendance (${pastRes.data.sessions.length} sessions)`);

    // Out-of-semester date guardrail
    const sampleRecords = rosterRes.data.students.map((s) => ({ studentId: s.studentId, isPresent: true }));
    const outOfRange = await api("/api/faculty/attendance", {
      method: "POST",
      token: facultyToken,
      body: {
        allocationId: a2Alloc._id,
        startTime: "2031-10-14T04:30:00.000Z",
        endTime: "2031-10-14T06:30:00.000Z",
        isExtra: false,
        records: sampleRecords,
      },
    });
    assert.strictEqual(outOfRange.status, 400, "Out-of-semester lecture should return 400");
    console.log("PASS — POST /api/faculty/attendance rejects out-of-semester date (400)");

    // Valid lecture creation + PATCH toggle + cleanup
    const createRes = await api("/api/faculty/attendance", {
      method: "POST",
      token: facultyToken,
      body: {
        allocationId: a2Alloc._id,
        startTime: "2026-12-20T05:30:00.000Z",
        endTime: "2026-12-20T07:30:00.000Z",
        isExtra: true,
        records: sampleRecords,
      },
    });
    assert.ok(createRes.status === 200 || createRes.status === 201, `Valid lecture POST failed (${createRes.status})`);
    createdSessionId = createRes.data.session?._id;
    assert.ok(createdSessionId, "Created session ID missing");
    console.log("PASS — POST /api/faculty/attendance creates valid lecture");

    const patchRes = await api(`/api/faculty/attendance/${createdSessionId}/student`, {
      method: "PATCH",
      token: facultyToken,
      body: {
        studentId: sampleRecords[0].studentId,
        isPresent: false,
      },
    });
    assert.strictEqual(patchRes.status, 200, "PATCH student attendance failed");
    console.log("PASS — PATCH /api/faculty/attendance/:sessionId/student updates attendance");

    const defaultersRes = await api("/api/faculty/defaulters", { token: facultyToken });
    assert.strictEqual(defaultersRes.status, 200, "GET /api/faculty/defaulters failed");
    assert.ok(Array.isArray(defaultersRes.data.defaulters), "Defaulters array missing");
    console.log(`PASS — GET /api/faculty/defaulters (${defaultersRes.data.defaulters.length} entries)`);

    // 6. Student dashboard & detailed attendance
    const stuDash = await api("/api/student/dashboard", { token: studentToken });
    assert.strictEqual(stuDash.status, 200, "GET /api/student/dashboard failed");
    assert.strictEqual(stuDash.data.subjects.length, 7, "Student should have 7 enrolled subjects");
    assert.ok(
      typeof stuDash.data.overallAttendance?.percentage === "number",
      "overallAttendance.percentage missing"
    );
    console.log(
      `PASS — GET /api/student/dashboard (Overall: ${stuDash.data.overallAttendance.percentage}%, 5 subjects)`
    );

    const firstSubjectId = stuDash.data.subjects[0].subjectId;
    const stuDetailsAll = await api("/api/student/attendance-details", { token: studentToken });
    assert.strictEqual(stuDetailsAll.status, 200, "GET /api/student/attendance-details failed");
    assert.ok(stuDetailsAll.data.records.length > 0, "Expected detailed attendance records");

    const stuDetailsSub = await api(`/api/student/attendance-details?subjectId=${firstSubjectId}`, {
      token: studentToken,
    });
    assert.strictEqual(stuDetailsSub.status, 200, "Filtered attendance-details failed");
    assert.ok(
      stuDetailsSub.data.records.every((l) => String(l.subjectId) === String(firstSubjectId)),
      "Filtered records contain wrong subjectId"
    );
    console.log(
      `PASS — GET /api/student/attendance-details (${stuDetailsAll.data.records.length} total, ${stuDetailsSub.data.records.length} filtered)`
    );

    // 7. Admin RBAC, Soft Delete / Restore, and Auto-Synced Student Move
    const facToAdmin = await api("/api/admin/overview", { token: facultyToken });
    assert.strictEqual(facToAdmin.status, 403, "Faculty calling admin route should return 403");
    const adminOverview = await api("/api/admin/overview", { token: adminToken });
    assert.strictEqual(adminOverview.status, 200, "GET /api/admin/overview failed");
    console.log("PASS — Admin RBAC & GET /api/admin/overview");

    const adminGraph = await api("/api/admin/graph", { token: adminToken });
    assert.strictEqual(adminGraph.status, 200, "GET /api/admin/graph failed");
    assert.ok(adminGraph.data.organizations?.length >= 1, "Expected at least 1 organization in graph");
    assert.strictEqual(adminGraph.data.institutions?.length, 2, "Expected 2 institutions in graph");
    assert.strictEqual(adminGraph.data.programmes?.length, 4, "Expected 4 programmes in graph");
    assert.ok(adminGraph.data.offerings?.length === 28, "Expected 28 offerings in graph");
    assert.ok(adminGraph.data.allocations?.length > 0, "Expected allocations in graph");
    assert.ok(adminGraph.data.groups?.length === 24, "Expected 24 batch groups (6 per programme)");
    console.log("PASS — GET /api/admin/graph (QM, 2 institutions, 4 programmes, 28 offerings, 24 batch groups)");

    const subCreate = await api("/api/admin/subjects", {
      method: "POST",
      token: adminToken,
      body: {
        subjectCode: "CS999",
        syllabusYear: "2026",
        name: "Temp Verification Subject",
        credits: 3,
      },
    });
    assert.strictEqual(subCreate.status, 201, "Admin create subject failed");
    createdSubjectId = subCreate.data.item?._id;

    const subDel = await api(`/api/admin/subjects/${createdSubjectId}`, {
      method: "DELETE",
      token: adminToken,
    });
    assert.strictEqual(subDel.status, 200, "Admin soft delete subject failed");
    assert.strictEqual(subDel.data.item?.isDeleted, true, "isDeleted should be true");

    const subActive = await api("/api/admin/subjects", { token: adminToken });
    assert.ok(!subActive.data.items.some((s) => s._id === createdSubjectId), "Soft-deleted subject should be hidden");

    const subRestore = await api(`/api/admin/subjects/${createdSubjectId}/restore`, {
      method: "POST",
      token: adminToken,
    });
    assert.strictEqual(subRestore.status, 200, "Admin restore subject failed");
    assert.strictEqual(subRestore.data.item?.isDeleted, false, "isDeleted should be false after restore");
    console.log("PASS — Admin CRUD + Soft Delete + Restore");

    const recList = await api("/api/admin/academic-records", { token: adminToken });
    const sampleRec = recList.data.items[0];
    const origBatch = sampleRec.batch;
    const tempBatch = origBatch === "A1" ? "A2" : "A1";
    const moveRes = await api("/api/admin/academic-records/move-student", {
      method: "POST",
      token: adminToken,
      body: { recordId: sampleRec._id, batch: tempBatch },
    });
    assert.strictEqual(moveRes.status, 200, "Move student failed");
    assert.ok(moveRes.data.syncedEnrollments >= 1, "Expected enrollments to auto-sync on move");
    await api("/api/admin/academic-records/move-student", {
      method: "POST",
      token: adminToken,
      body: { recordId: sampleRec._id, batch: origBatch },
    });
    console.log(`PASS — Admin move-student auto-synced ${moveRes.data.syncedEnrollments} enrollment(s)`);

    // 8. End-to-End Softlock (Soft-Delete) Propagation: Subject (AI301) & Programme (BTECH_AI)
    const aiStuCap = await getCaptcha();
    const aiStuLogin = await api("/api/auth/login", {
      method: "POST",
      body: { sapId: "60004220181", password: "password123", ...aiStuCap },
    });
    assert.strictEqual(aiStuLogin.status, 200, "BTECH_AI student login failed");
    const aiStuToken = aiStuLogin.data.token;

    const aiFacCap = await getCaptcha();
    const aiFacLogin = await api("/api/auth/login", {
      method: "POST",
      body: { sapId: "50001230011", password: "password123", ...aiFacCap },
    });
    assert.strictEqual(aiFacLogin.status, 200, "BTECH_AI faculty login failed");
    const aiFacToken = aiFacLogin.data.token;

    const allSubjects = await api("/api/admin/subjects", { token: adminToken });
    const ai301 = allSubjects.data.items.find((s) => s.subjectCode === "AI301");
    assert.ok(ai301, "AI301 subject not found");

    // Softlock AI301
    const lockSub = await api(`/api/admin/subjects/${ai301._id}`, { method: "DELETE", token: adminToken });
    assert.strictEqual(lockSub.status, 200, "Softlock AI301 failed");

    const aiStuDashLocked = await api("/api/student/dashboard", { token: aiStuToken });
    assert.ok(
      !aiStuDashLocked.data.subjects.some((s) => s.subjectCode === "AI301"),
      "Softlocked AI301 should not appear in student dashboard"
    );
    const aiStuDetLocked = await api("/api/student/attendance-details", { token: aiStuToken });
    assert.ok(
      !aiStuDetLocked.data.records.some((r) => r.subjectCode === "AI301"),
      "Softlocked AI301 should not appear in student attendance-details"
    );
    const aiFacAllocLocked = await api("/api/faculty/allocations", { token: aiFacToken });
    assert.ok(
      !aiFacAllocLocked.data.programmes.flatMap((p) => p.allocations).some((a) => a.subject.subjectCode === "AI301"),
      "Softlocked AI301 should not appear in faculty allocations"
    );
    const graphLocked = await api("/api/admin/graph", { token: adminToken });
    assert.ok(
      !graphLocked.data.offerings.some((o) => o.subjectCode === "AI301"),
      "Softlocked AI301 should not appear in admin graph"
    );

    // Restore AI301
    const restoreSub = await api(`/api/admin/subjects/${ai301._id}/restore`, { method: "POST", token: adminToken });
    assert.strictEqual(restoreSub.status, 200, "Restore AI301 failed");
    const aiStuDashRestored = await api("/api/student/dashboard", { token: aiStuToken });
    assert.ok(
      aiStuDashRestored.data.subjects.some((s) => s.subjectCode === "AI301"),
      "Restored AI301 should reappear in student dashboard"
    );
    console.log("PASS — Subject softlock (AI301) hidden across Student, Faculty & Graph, then restored");

    // Softlock BTECH_AI Programme
    const allProgs = await api("/api/admin/programmes", { token: adminToken });
    const btechAi = allProgs.data.items.find((p) => p.programmeCode === "BTECH_AI");
    assert.ok(btechAi, "BTECH_AI programme not found");

    const lockProg = await api(`/api/admin/programmes/${btechAi._id}`, { method: "DELETE", token: adminToken });
    assert.strictEqual(lockProg.status, 200, "Softlock BTECH_AI failed");

    const stuProgLocked = await api("/api/student/dashboard", { token: aiStuToken });
    assert.strictEqual(stuProgLocked.data.subjects.length, 0, "Softlocked programme should return 0 subjects");
    const stuDetProgLocked = await api("/api/student/attendance-details", { token: aiStuToken });
    assert.strictEqual(stuDetProgLocked.data.records.length, 0, "Softlocked programme should return 0 records");
    const facProgLocked = await api("/api/faculty/allocations", { token: aiFacToken });
    assert.strictEqual(facProgLocked.data.programmes.length, 0, "Softlocked programme should return 0 faculty programmes");

    // Restore BTECH_AI
    const restoreProg = await api(`/api/admin/programmes/${btechAi._id}/restore`, { method: "POST", token: adminToken });
    assert.strictEqual(restoreProg.status, 200, "Restore BTECH_AI failed");
    const stuProgRestored = await api("/api/student/dashboard", { token: aiStuToken });
    assert.strictEqual(stuProgRestored.data.subjects.length, 7, "Restored BTECH_AI should return 7 subjects");
    console.log("PASS — Programme softlock (BTECH_AI) hidden across Student & Faculty, then restored");

    console.log("\nAll API smoke tests passed!");
  } finally {
    if ((createdSessionId || createdSubjectId) && process.env.MONGO_URI) {
      await mongoose.connect(process.env.MONGO_URI, { dbName: "SVKM" });
      if (createdSessionId) await AttendanceSession.deleteOne({ _id: createdSessionId });
      if (createdSubjectId) await Subject.deleteOne({ _id: createdSubjectId });
      await mongoose.disconnect();
    }
  }
}

run().catch((err) => {
  console.error("API verification failed:", err);
  process.exit(1);
});
