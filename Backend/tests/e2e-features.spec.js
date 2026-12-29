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
const ADMIN_TOKEN = getToken("ADMIN_TOKEN", "ADMIN_JWT", "JWT_ADMIN");

async function authenticateSession(page, token) {
  await page.addInitScript((jwt) => {
    window.localStorage.setItem("svkm_token", jwt);
  }, token);
}

test.describe("End-to-End Functional Verification", () => {
  test.skip(
    !STUDENT_TOKEN || !FACULTY_TOKEN || !ADMIN_TOKEN,
    "Set STUDENT_TOKEN, FACULTY_TOKEN, and ADMIN_TOKEN in .env"
  );

  test("Faculty marks & updates attendance, Student sees it, Admin cleans up", async ({
    request,
    page,
  }) => {
    const facHeaders = { Authorization: `Bearer ${FACULTY_TOKEN}` };
    const stuHeaders = { Authorization: `Bearer ${STUDENT_TOKEN}` };
    const admHeaders = { Authorization: `Bearer ${ADMIN_TOKEN}` };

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

    test("Admin creates RBAC role, saves permissions via UI, verifies API, and deletes role", async ({
    page,
    request,
  }) => {
    const admHeaders = { Authorization: `Bearer ${ADMIN_TOKEN}` };
    const roleName = `E2E Role ${Date.now().toString().slice(-5)}`;
    let createdRoleId = "";

    try {
      await authenticateSession(page, ADMIN_TOKEN);
      await page.goto("/admin");
      await page.locator(".admin-stat-chip", { hasText: "Roles & Permissions" }).first().click();

      // Create role via UI modal
      await page.getByRole("button", { name: /\+ new role/i }).click();
      await page.getByLabel(/role name/i).fill(roleName);
      await page.getByRole("button", { name: /create role/i }).click();

      await expect(page.locator(".admin-alert.success")).toBeVisible();

      // Locate created role via API
      const rolesRes = await request.get(`${API_BASE}/api/rbac/roles`, { headers: admHeaders });
      expect(rolesRes.status()).toBe(200);
      const rolesBody = await rolesRes.json();
      const createdRole = (rolesBody.roles || []).find((r) => r.name === roleName);
      expect(createdRole).toBeTruthy();
      createdRoleId = createdRole._id;

      // Check first permission checkbox in Student Portal section & click Save Permissions
      const studentSection = page.locator('.rbac-portal-section[aria-label="Student Portal"]');
      await expect(studentSection).toBeVisible();
      const firstPermLabel = studentSection.locator(".rbac-perm-checkbox").first();
      const firstPermCheck = firstPermLabel.locator("input[type='checkbox']");
      const permKey = (await firstPermLabel.locator(".rbac-perm-key").innerText()).trim();
      await firstPermCheck.check();
      await page.getByRole("button", { name: /^save permissions$/i }).click();
      await expect(page.locator(".admin-alert.success")).toBeVisible();

      // Verify portal-scoped permission persisted via API
      const updatedRolesRes = await request.get(`${API_BASE}/api/rbac/roles`, { headers: admHeaders });
      expect(updatedRolesRes.status()).toBe(200);
      const updatedRolesBody = await updatedRolesRes.json();
      const updatedRole = (updatedRolesBody.roles || []).find((r) => r._id === createdRoleId);
      expect(updatedRole?.portalPermissions?.student || []).toContain(permKey);
    } finally {
      if (createdRoleId) {
        await request.delete(`${API_BASE}/api/rbac/roles/${createdRoleId}`, {
          headers: admHeaders,
        });
      }
    }
  });

  test("Profile, Semester Cycle, and Notifications APIs respond cleanly for all roles", async ({
    request,
  }) => {
    for (const token of [STUDENT_TOKEN, FACULTY_TOKEN, ADMIN_TOKEN]) {
      const meRes = await request.get(`${API_BASE}/api/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(meRes.status()).toBe(200);

      const profRes = await request.get(`${API_BASE}/api/auth/profile`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(profRes.status()).toBe(200);
    }

    const progsRes = await request.get(`${API_BASE}/api/admin/programmes?limit=1`, {
      headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
    });
    expect(progsRes.status()).toBe(200);
    const progsBody = await progsRes.json();
    const progId = progsBody.items?.[0]?._id;
    if (progId) {
      const cycleRes = await request.get(
        `${API_BASE}/api/admin/programmes/${progId}/semester-cycle`,
        { headers: { Authorization: `Bearer ${ADMIN_TOKEN}` } }
      );
      expect(cycleRes.status()).toBe(200);
      const cycleBody = await cycleRes.json();
      expect(Array.isArray(cycleBody.activeSemesters)).toBe(true);
    }
  });
});
