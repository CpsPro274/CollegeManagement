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

function trackRuntimeErrors(page) {
  const pageErrors = [];
  const serverErrors = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("response", (res) => {
    if (res.status() >= 500) {
      serverErrors.push(`${res.status()} ${res.url()}`);
    }
  });
  return {
    assertClean() {
      expect(pageErrors, "Uncaught page errors").toEqual([]);
      expect(serverErrors, "HTTP 5xx responses").toEqual([]);
    },
  };
}

test.describe("Student Portal E2E", () => {
  test.skip(!STUDENT_TOKEN, "STUDENT_TOKEN not set in environment");

  test("navigates and interacts with Home, Attendance/ICA, Calendar, and Profile", async ({
    page,
  }) => {
    const tracker = trackRuntimeErrors(page);
    await authenticateSession(page, STUDENT_TOKEN);

    // 1. Home Dashboard + Sidebar/Topbar shell
    await page.goto("/");
    await expect(
      page.locator(".topbar-nav .portal-switch-btn", { hasText: "Student Portal" })
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.locator("#app-sidebar .sidebar-nav-btn", { hasText: "Attendance" })
    ).toBeVisible();
    await expect(
      page.locator("#app-sidebar .sidebar-nav-btn", { hasText: "Calendar" })
    ).toBeVisible();
    await expect(page.getByText(/upcoming tests/i).first()).toBeVisible();
    await expect(page.getByText(/recent ica/i).first()).toBeVisible();

    // Notifications bell interaction (if present)
    const bellBtn = page.locator("button[aria-label*='notification' i]").first();
    if ((await bellBtn.count()) > 0) {
      await bellBtn.click();
      await page.keyboard.press("Escape");
    }

    // 2. Attendance & ICA
    await page.goto("/attendance");
    await expect(page.locator(".student-shell, .welcome-card, main").first()).toBeVisible();
    const icaTab = page.getByRole("tab", { name: /ica/i }).first();
    if ((await icaTab.count()) > 0) {
      await icaTab.click();
      await expect(icaTab).toHaveAttribute("aria-selected", "true");
    }

    // 3. Academic Calendar
    await page.goto("/calendar");
    await expect(page.locator("main, .calendar-page, .fc").first()).toBeVisible();

    // 4. Profile
    await page.goto("/profile");
    await expect(page.getByText(/sap id/i).first()).toBeVisible();
    await expect(page.getByText(/phone/i).first()).toBeVisible();

    tracker.assertClean();
  });
});

test.describe("Faculty Portal E2E", () => {
  test.skip(!FACULTY_TOKEN, "FACULTY_TOKEN not set in environment");

  test("navigates and interacts with Home, Attendance, Defaulters, Lectures, Calendar, and Profile", async ({
    page,
  }) => {
    const tracker = trackRuntimeErrors(page);
    await authenticateSession(page, FACULTY_TOKEN);

    // 1. Faculty Home Dashboard + Sidebar/Topbar shell
    await page.goto("/");
    await expect(page.locator("main").first()).toBeVisible();
    await expect(
      page.locator(".topbar-nav .portal-switch-btn", { hasText: "Faculty Portal" })
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.locator("#app-sidebar .sidebar-nav-btn", { hasText: "Attendance" })
    ).toBeVisible();
    await expect(
      page.locator("#app-sidebar .sidebar-nav-btn", { hasText: "Calendar" })
    ).toBeVisible();

    // 2. Attendance Portal
    await page.goto("/attendance");
    await expect(page.locator(".faculty-badge")).toContainText(/faculty portal/i);
    await expect(page.getByRole("tab", { name: /mark attendance/i })).toBeVisible();
    await expect(page.getByRole("tab", { name: /view lectures/i })).toBeVisible();
    await expect(page.getByRole("tab", { name: /student permissions/i })).toHaveCount(0);

    // Defaulters popover open & close
    const defaultersBtn = page.locator(".defaulters-btn").first();
    if ((await defaultersBtn.count()) > 0) {
      await defaultersBtn.click();
      await expect(page.locator(".defaulters-popover")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.locator(".defaulters-popover")).toHaveCount(0);
    }

    // Roster search filter (if roster loaded)
    const rosterSearch = page.locator(".roster-search").first();
    if ((await rosterSearch.count()) > 0) {
      await rosterSearch.fill("6000");
      await rosterSearch.fill("");
    }

    // Switch to View Lectures tab and expand first session if available
    await page.getByRole("tab", { name: /view lectures/i }).click();
    await expect(page.getByRole("tab", { name: /view lectures/i })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    const firstSession = page.locator(".session-card .session-summary, .session-card button").first();
    if ((await firstSession.count()) > 0) {
      await firstSession.click();
    }

    // 3. Academic Calendar
    await page.goto("/calendar");
    await expect(page.locator("main, .calendar-page, .fc").first()).toBeVisible();

    // 4. Profile
    await page.goto("/profile");
    await expect(page.getByText(/sap id/i).first()).toBeVisible();

    tracker.assertClean();
  });
});

test.describe("Admin Portal E2E", () => {
  test.skip(!ADMIN_TOKEN, "ADMIN_TOKEN not set in environment");

  test("interacts with Admin cards, search, RBAC, Programmes, Hierarchy, Graph, and Profile", async ({
    page,
  }) => {
    const tracker = trackRuntimeErrors(page);
    await authenticateSession(page, ADMIN_TOKEN);

    // 1. Main Admin Page + Topbar portal switcher & Sidebar shell
    await page.goto("/admin");
    const adminPortalBtn = page.locator(".topbar-nav .portal-switch-btn", {
      hasText: "Admin Portal",
    });
    const facultyPortalBtn = page.locator(".topbar-nav .portal-switch-btn", {
      hasText: "Faculty Portal",
    });
    await expect(adminPortalBtn).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.locator(".topbar-nav .portal-switch-btn", { hasText: "Student Portal" })
    ).toBeVisible();
    await expect(facultyPortalBtn).toBeVisible();
    await expect(
      page.locator("#app-sidebar .sidebar-nav-btn", { hasText: "Hierarchy" })
    ).toBeVisible();
    await expect(
      page.locator("#app-sidebar .sidebar-nav-btn", { hasText: "Graph" })
    ).toBeVisible();

    await facultyPortalBtn.click();
    await expect(facultyPortalBtn).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.locator("#app-sidebar .sidebar-nav-btn", { hasText: "Calendar" })
    ).toBeVisible();
    await adminPortalBtn.click();
    await expect(adminPortalBtn).toHaveAttribute("aria-pressed", "true");

    await expect(page.locator(".admin-overview-banner")).toBeVisible();
    await expect(page.locator(".admin-grid").first()).toBeVisible();
    await expect(page.locator(".view-toggle")).toHaveCount(0);

    // Switch to Users tab and search for a seeded student
    await page.locator(".admin-stat-chip", { hasText: "Users" }).first().click();
    const searchInput = page.locator(".admin-search").first();
    await searchInput.fill("60004220001");
    await expect(page.locator(".admin-grid-card").first()).toContainText(/email/i);
    await searchInput.fill("");

    // Toggle Show Soft-Deleted
    const softDelCheckbox = page.getByLabel(/show soft-deleted/i);
    await softDelCheckbox.check();
    await expect(softDelCheckbox).toBeChecked();
    await softDelCheckbox.uncheck();

    // Switch overview tabs & inspect Roles & Permissions
    for (const label of ["Organizations", "Institutions", "Colleges", "Attendance", "Roles & Permissions"]) {
      const chip = page.locator(".admin-stat-chip", { hasText: label }).first();
      if ((await chip.count()) > 0) {
        await chip.click();
        await expect(chip).toHaveAttribute("aria-pressed", "true");
      }
    }
    await expect(page.getByRole("button", { name: /^save permissions$/i })).toBeVisible();
    for (const portalLabel of ["Student Portal", "Faculty Portal", "Admin Portal"]) {
      const portalTab = page
        .locator(".rbac-portal-tabs")
        .getByRole("tab", { name: new RegExp(portalLabel, "i") });
      await portalTab.click();
      await expect(portalTab).toHaveAttribute("aria-selected", "true");
      const section = page.locator(`.rbac-portal-section[aria-label="${portalLabel}"]`);
      await expect(section).toBeVisible();
    }

    // 3. Hierarchy tree + drawer tabs
    await page.goto("/admin/hierarchy");
    await expect(page.locator(".hg-page, main").first()).toBeVisible();
    const firstNode = page.locator(".hg-node-btn, .hg-row-main").first();
    if ((await firstNode.count()) > 0) {
      await firstNode.click();
      const connectionsTab = page.getByRole("tab", { name: /connections/i }).first();
      if ((await connectionsTab.count()) > 0) {
        await connectionsTab.click();
        await page.getByRole("tab", { name: /json/i }).first().click();
        await page.getByRole("tab", { name: /details/i }).first().click();
      }
    }

    // 4. Graph view
    await page.goto("/admin/graph");
    await expect(page.locator(".ag-page")).toBeVisible();
    await expect(page.locator("main svg.ag-svg, main canvas").first()).toBeVisible();

    // 5. Profile
    await page.goto("/profile");
    await expect(page.getByText(/sap id/i).first()).toBeVisible();

    tracker.assertClean();
  });

  test("creates, searches, soft-deletes, and restores a Subject end-to-end", async ({
    page,
    request,
  }) => {
    const tracker = trackRuntimeErrors(page);
    await authenticateSession(page, ADMIN_TOKEN);

    const uniqueCode = `E2E${Date.now().toString().slice(-6)}`;
    const authHeaders = { Authorization: `Bearer ${ADMIN_TOKEN}` };
    let createdId = "";

    try {
      const createRes = await request.post(`${API_BASE}/api/admin/subjects`, {
        headers: authHeaders,
        data: {
          subjectCode: uniqueCode,
          syllabusYear: "2026",
          name: `Playwright Subject ${uniqueCode}`,
          credits: 3,
          isElective: false,
          hasTheory: true,
          hasLab: false,
        },
      });
      expect(createRes.status()).toBe(201);
      const createdBody = await createRes.json();
      createdId = createdBody.item?._id || createdBody._id || "";
      expect(createdId).toBeTruthy();

      // Verify visible in UI under Subjects tab
      await page.goto("/admin");
      await page.locator(".admin-stat-chip", { hasText: "Subjects" }).first().click();
      await page.locator(".admin-search").first().fill(uniqueCode);
      await expect(page.locator(".admin-grid-card", { hasText: uniqueCode })).toBeVisible();

      // Soft-delete via API and verify it disappears until Show Soft-Deleted is checked
      const delRes = await request.delete(`${API_BASE}/api/admin/subjects/${createdId}`, {
        headers: authHeaders,
      });
      expect(delRes.status()).toBe(200);

      await page.reload();
      await page.locator(".admin-stat-chip", { hasText: "Subjects" }).first().click();
      await page.locator(".admin-search").first().fill(uniqueCode);
      await expect(page.locator(".admin-grid-card", { hasText: uniqueCode })).toHaveCount(0);

      await page.getByLabel(/show soft-deleted/i).check();
      await expect(page.locator(".admin-grid-card", { hasText: uniqueCode })).toBeVisible();

      // Restore via UI button
      await page
        .locator(".admin-grid-card", { hasText: uniqueCode })
        .getByRole("button", { name: /restore/i })
        .click();
      await expect(page.locator(".admin-alert.success")).toBeVisible();
    } finally {
      if (createdId) {
        await request.delete(`${API_BASE}/api/admin/subjects/${createdId}`, {
          headers: authHeaders,
        });
      }
    }

    tracker.assertClean();
  });
});

test.describe("RBAC Cross-Role API Boundaries", () => {
  test.skip(
    !STUDENT_TOKEN || !FACULTY_TOKEN || !ADMIN_TOKEN,
    "Set STUDENT_TOKEN, FACULTY_TOKEN, and ADMIN_TOKEN to verify RBAC boundaries"
  );

  test("enforces role boundaries across student, faculty, and admin endpoints", async ({
    request,
  }) => {
    const stuAdmin = await request.get(`${API_BASE}/api/admin/overview`, {
      headers: { Authorization: `Bearer ${STUDENT_TOKEN}` },
    });
    expect(stuAdmin.status()).toBe(403);

    const stuFaculty = await request.get(`${API_BASE}/api/faculty/allocations`, {
      headers: { Authorization: `Bearer ${STUDENT_TOKEN}` },
    });
    expect(stuFaculty.status()).toBe(403);

    const facAdmin = await request.get(`${API_BASE}/api/admin/overview`, {
      headers: { Authorization: `Bearer ${FACULTY_TOKEN}` },
    });
    expect(facAdmin.status()).toBe(403);

    const admOk = await request.get(`${API_BASE}/api/admin/overview`, {
      headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
    });
    expect(admOk.status()).toBe(200);
  });
});
