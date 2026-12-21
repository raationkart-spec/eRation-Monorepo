import { test, expect } from "@playwright/test";

test("home page loads", async ({ page }) => {
  test.skip(!process.env.E2E_DATABASE_URL, "Set E2E_DATABASE_URL to seed a signed-in session");
  const { csrfToken } = await (await page.request.get("/api/auth/csrf")).json();
  const login = await page.request.post("/api/auth/callback/admin", {
    form: { csrfToken, email: process.env.POS_E2E_EMAIL!, password: process.env.POS_E2E_PASSWORD!, callbackUrl: "/" },
    maxRedirects: 0,
  });
  expect(login.status()).toBe(302);
  expect(login.headers().location).not.toMatch(/error=/);
  const res = await page.goto("/", { waitUntil: "domcontentloaded" });
  expect(res?.status()).toBeLessThan(400);
  await expect(page.getByText("Semart").first()).toBeVisible();
});

const legal: [string, RegExp][] = [
  ["/legal/seller-info", /Seller Information/],
  ["/legal/privacy", /Privacy Policy/],
  ["/legal/terms", /Terms of Sale/],
  ["/legal/refunds", /Returns & Refunds/],
  ["/legal/delete-account", /Delete Your Account/],
];

for (const [path, heading] of legal) {
  test(`legal page ${path} renders`, async ({ page }) => {
    const res = await page.goto(path);
    expect(res?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
  });
}

test("unauthenticated /admin redirects to /admin/login", async ({ page }) => {
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/admin\/login/);
});

test("/api/health returns JSON", async ({ request }) => {
  const res = await request.get("/api/health");
  expect(res.headers()["content-type"]).toContain("application/json");
  const body = await res.json();
  expect(body).toHaveProperty("components");
});
