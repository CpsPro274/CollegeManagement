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

test.describe("RBAC Cross-Role API Boundaries", () => {
  test.skip(
    !STUDENT_TOKEN || !FACULTY_TOKEN,
    "Set STUDENT_TOKEN and FACULTY_TOKEN to verify RBAC boundaries"
  );

  test("enforces role boundaries across student and faculty endpoints", async ({
    request,
  }) => {
    const stuFaculty = await request.get(`${API_BASE}/api/faculty/allocations`, {
      headers: { Authorization: `Bearer ${STUDENT_TOKEN}` },
    });
    expect(stuFaculty.status()).toBe(403);

    const facStudent = await request.get(`${API_BASE}/api/student/attendance-details`, {
      headers: { Authorization: `Bearer ${FACULTY_TOKEN}` },
    });
    expect(facStudent.status()).toBe(403);
  });
});
