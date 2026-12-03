import { expect, test } from "@playwright/test";
import fs from "node:fs";

const SHIFT1_ID = "11111111-1111-4111-8111-111111111111";

test("Manager daily summary, product chart filter, mobile layout, and PDF export work end-to-end", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));

  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/login");
  await page.getByLabel("Email address").fill("manager1@example.com");
  await page.getByLabel("Password", { exact: true }).fill("StretchPass!2026");
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page).toHaveURL(/\/manager$/);
  await expect(page.getByRole("heading", { name: "Daily Summary Across Shifts" })).toBeVisible();
  await expect(page.getByText("INR 25625.00")).toHaveCount(2);
  await expect(page.getByText("INR 13850.00")).toHaveCount(2);
  await expect(page.getByText("Incomplete / Unapproved Shifts Excluded from Financial Totals")).toBeVisible();
  await expect(page.getByText("Excluded (Unapproved)")).toBeVisible();

  // Chart toggles, tooltip, and actual totals
  await expect(page.getByRole("heading", { name: /Sales by Product/ })).toBeVisible();
  await page.getByRole("button", { name: /Petrol:/ }).click();
  await expect(page.getByText(/Petrol Breakdown/)).toBeVisible();
  await page.getByRole("button", { name: "Volume (Litres)" }).click();
  await expect(page.getByText(/Showing volume \(Litres\) share/)).toBeVisible();

  // Verify 360px mobile layout has no horizontal overflow
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  // Date filter updates both summary & chart dynamically without full page reload
  await page.evaluate(() => {
    (window as unknown as { __staySameDoc: boolean }).__staySameDoc = true;
  });
  await page.getByRole("button", { name: "Yesterday" }).click();
  await expect(page.getByText(/No approved Petrol or Diesel sales recorded/)).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __staySameDoc: boolean }).__staySameDoc)).toBe(true);

  // Navigate to manager shift detail and export multi-page PDF
  await page.goto(`/manager/reviews/${SHIFT1_ID}`);
  await expect(page.getByRole("button", { name: "Export PDF" })).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export PDF" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("fuelshift-shift-12.pdf");
  const downloadedPath = await download.path();
  expect(downloadedPath).toBeTruthy();
  const pdfHead = fs.readFileSync(downloadedPath!).subarray(0, 7).toString("ascii");
  expect(pdfHead).toMatch(/^%PDF-1\./);
  expect(errors).toEqual([]);
});

test("Attendant exports own shift PDF and unauthorized access to another attendant's shift PDF is rejected", async ({
  page,
}) => {
  test.setTimeout(90_000);

  // Unauthenticated direct PDF request must fail closed
  const unauthRes = await page.request.get(`/api/shifts/${SHIFT1_ID}/pdf`);
  expect(unauthRes.status()).toBe(401);

  // Attendant 1 can export their own shift from /attendant/history/[id]
  await page.goto("/login");
  await page.getByLabel("Email address").fill("attendant1@example.com");
  await page.getByLabel("Password", { exact: true }).fill("StretchPass!2026");
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page).toHaveURL(/\/attendant$/);
  await page.goto(`/attendant/history/${SHIFT1_ID}`);
  await expect(page.getByRole("button", { name: "Export PDF" })).toBeVisible();
  const [attDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export PDF" }).click(),
  ]);
  const attPath = await attDownload.path();
  expect(fs.readFileSync(attPath!).subarray(0, 7).toString("ascii")).toMatch(/^%PDF-1\./);

  // Sign out and verify Attendant 2 cannot export Attendant 1's shift
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel("Email address").fill("attendant2@example.com");
  await page.getByLabel("Password", { exact: true }).fill("StretchPass!2026");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/attendant$/);

  const forbiddenPdfRes = await page.request.get(`/api/shifts/${SHIFT1_ID}/pdf`);
  expect(forbiddenPdfRes.status()).toBe(404);
});
