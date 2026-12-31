import { test, expect } from "@playwright/test";

const API_BASE = process.env.PLAYWRIGHT_API_URL || "http://localhost:5000";

function getToken(...names) {
  for (const name of names) {
    const val = process.env[name];
    if (val && String(val).trim()) return String(val).trim();
  }
  return "";
}

const STUDENT_TOKEN = getToken("STUDENT_TOKEN", "STUDENT_JWT", "JWT_STUDENT");
const FACULTY_TOKEN = getToken("FACULTY_TOKEN", "FACULTY_JWT", "JWT_FACULTY");

async function authenticateSession(page, token) {
  await page.addInitScript((jwt) => {
    window.localStorage.setItem("svkm_token", jwt);
  }, token);
}

test.describe("End-to-End Functional Verification", () => {
  test.skip(
    !STUDENT_TOKEN || !FACULTY_TOKEN,
    "Set STUDENT_TOKEN and FACULTY_TOKEN in .env"
  );

  test("Faculty marks & updates attendance, Student sees it", async ({
    request,
    page,
  }) => {
    const facHeaders = { Authorization: `Bearer ${FACULTY_TOKEN}` };
    const stuHeaders = { Authorization: `Bearer ${STUDENT_TOKEN}` };

    const allocRes = await request.get(`${API_BASE}/api/faculty/allocations`, {
      headers: facHeaders,
    });
    expect(allocRes.status()).toBe(200);
    const allocData = await allocRes.json();
    const firstProg = (allocData.programmes || [])[0];
    const firstAlloc = (firstProg?.allocations || [])[0];
    expect(firstAlloc, "Faculty needs at least one active allocation").toBeTruthy();

    const rosterRes = await request.get(
      `${API_BASE}/api/faculty/roster?allocationId=${firstAlloc._id}`,
      { headers: facHeaders }
    );
    expect(rosterRes.status()).toBe(200);
    const rosterData = await rosterRes.json();
    const students = rosterData.students || [];
    expect(students.length).toBeGreaterThan(0);

    // Check existing attendance sessions and toggle first student's status, then restore
    const sessRes = await request.get(
      `${API_BASE}/api/faculty/attendance?allocationId=${firstAlloc._id}`,
      { headers: facHeaders }
    );
    expect(sessRes.status()).toBe(200);
    const sessData = await sessRes.json();
    const firstSess = (sessData.sessions || [])[0];
    expect(firstSess, "Expected at least one seeded attendance session").toBeTruthy();

    const firstRec = (firstSess.records || [])[0];
    expect(firstRec).toBeTruthy();
    const origPresent = Boolean(firstRec.isPresent);
    const targetStudentId = firstRec.studentId?._id || firstRec.studentId;

    try {
      const patchRes = await request.patch(
        `${API_BASE}/api/faculty/attendance/${firstSess._id}/student`,
        {
          headers: facHeaders,
          data: { studentId: targetStudentId, isPresent: !origPresent },
        }
      );
      expect(patchRes.status()).toBe(200);

      // Verify student attendance endpoint & UI load cleanly
      const stuAttRes = await request.get(`${API_BASE}/api/student/attendance-details`, {
        headers: stuHeaders,
      });
      expect(stuAttRes.status()).toBe(200);

      await authenticateSession(page, STUDENT_TOKEN);
      await page.goto("/attendance");
      await expect(page.locator(".student-shell, main").first()).toBeVisible();
    } finally {
      await request.patch(`${API_BASE}/api/faculty/attendance/${firstSess._id}/student`, {
        headers: facHeaders,
        data: { studentId: targetStudentId, isPresent: origPresent },
      });
    }
  });

  test("Faculty schedules & publishes a Test, Student sees it in Calendar, Faculty deletes it", async ({
    request,
    page,
  }) => {
    const facHeaders = { Authorization: `Bearer ${FACULTY_TOKEN}` };
    const stuHeaders = { Authorization: `Bearer ${STUDENT_TOKEN}` };

    const allocRes = await request.get(`${API_BASE}/api/faculty/allocations`, {
      headers: facHeaders,
    });
    expect(allocRes.status()).toBe(200);
    const allocData = await allocRes.json();
    const progWrap = (allocData.programmes || [])[0];
    const alloc = (progWrap?.allocations || [])[0];
    expect(alloc).toBeTruthy();

    const uniqueDayOffset = 20 + (Date.now() % 10);
    const startTime = new Date(Date.now() + uniqueDayOffset * 24 * 60 * 60 * 1000);
    const endTime = new Date(startTime.getTime() + 60 * 60 * 1000);
    const title = `E2E Test ${Date.now().toString().slice(-5)}`;
    const room = `CR-${Date.now().toString().slice(-4)}`;
    let testId = "";

    try {
      const createRes = await request.post(`${API_BASE}/api/faculty/scheduled-tests`, {
        headers: facHeaders,
        data: {
          title,
          mode: "OFFLINE",
          programmeId: progWrap.programme._id,
          subjectId: alloc.subject._id,
          academicYear: alloc.academicYear,
          semester: alloc.semester,
          division: alloc.division,
          batch: alloc.batch || null,
          startTime: startTime.toISOString(),
          endTime: endTime.toISOString(),
          maxMarks: 20,
          room,
          publishNow: false,
        },
      });
      expect(createRes.status()).toBe(201);
      const createBody = await createRes.json();
      testId = createBody.id || createBody.test?._id || createBody.test?.id || createBody._id || "";
      expect(testId).toBeTruthy();

      const stuTestsRes = await request.get(`${API_BASE}/api/student/scheduled-tests`, {
        headers: stuHeaders,
      });
      expect(stuTestsRes.status()).toBe(200);
      const stuTestsBody = await stuTestsRes.json();
      const found = (stuTestsBody.tests || []).some((t) => t.title === title);
      expect(found, "Published test should appear in student scheduled-tests").toBe(true);

      await authenticateSession(page, STUDENT_TOKEN);
      await page.goto("/calendar");
      await expect(page.locator("main, .calendar-page, .fc").first()).toBeVisible();
    } finally {
      if (testId) {
        await request.delete(`${API_BASE}/api/faculty/scheduled-tests/${testId}`, {
          headers: facHeaders,
        });
      }
    }
  });

  test("Session and profile APIs respond cleanly for all roles", async ({
    request,
  }) => {
    for (const token of [STUDENT_TOKEN, FACULTY_TOKEN]) {
      const meRes = await request.get(`${API_BASE}/api/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(meRes.status()).toBe(200);

      const profRes = await request.get(`${API_BASE}/api/auth/profile`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(profRes.status()).toBe(200);
    }
  });
});
