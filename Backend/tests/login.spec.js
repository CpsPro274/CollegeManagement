import { test, expect } from "@playwright/test";

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || "http://localhost:5173";

const ACCOUNTS = [
  {
    label: "student (user)",
    sapId: "60004220001",
    password: "password123",
    expectedHeading: /student|dashboard|welcome/i,
  },
  {
    label: "faculty",
    sapId: "50001230002",
    password: "password123",
    expectedHeading: /faculty|dashboard|welcome/i,
  },
];

test.describe("Login Page - Student & Faculty", () => {
  for (const account of ACCOUNTS) {
    test(`renders login form and accepts credentials for ${account.label}`, async ({ page }) => {
      await page.goto(BASE_URL);

      await expect(page.getByRole("heading", { name: /sign in/i })).toBeVisible();

      await page.locator("#sapId").fill(account.sapId);
      await page.locator("#password").fill(account.password);

      await expect(page.locator("#sapId")).toHaveValue(account.sapId);
      await expect(page.locator("#password")).toHaveValue(account.password);
      await expect(page.locator("#captchaQuestion")).toBeVisible();
      await expect(page.locator("#captchaInput")).toBeVisible();

      await page.pause();
      await expect(page.getByText(account.expectedHeading).first()).toBeVisible();
    });
  }
});
