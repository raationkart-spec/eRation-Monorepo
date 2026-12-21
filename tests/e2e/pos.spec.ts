import { mkdir } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { cashierPin } from "./pos.setup";

test.skip(!process.env.E2E_DATABASE_URL, "Set E2E_DATABASE_URL to run the POS register tests");
test.describe.configure({ mode: "serial", timeout: 120_000 });
test.use({ viewport: { width: 1366, height: 768 } });

let invoiceNumber: string;

async function goToRegister(page: Page, terminal = process.env.POS_E2E_TERMINAL!) {
  const { csrfToken } = await (await page.request.get("/api/auth/csrf")).json();
  const response = await page.request.post("/api/auth/callback/admin", {
    form: { csrfToken, email: process.env.POS_E2E_EMAIL!, password: process.env.POS_E2E_PASSWORD!, callbackUrl: "/admin/pos" },
    maxRedirects: 0,
  });
  expect(response.status()).toBe(302);
  expect(response.headers().location).not.toMatch(/error=/);
  await page.addInitScript(id => {
    window.localStorage.setItem("quickcart.pos.terminal", id);
    window.print = () => window.dispatchEvent(new Event("afterprint"));
  }, terminal);
  await page.goto("/admin/pos", { waitUntil: "domcontentloaded" });
}

const barcode = (index: number) => String(Number(process.env.POS_E2E_BARCODE_BASE) + index);

async function scan(page: Page, code: number) {
  await page.keyboard.press("F2");
  await expect(page.getByRole("textbox", { name: "Search items or scan barcode" })).toBeFocused();
  await page.keyboard.type(barcode(code));
  await page.keyboard.press("Enter");
}
async function screenshot(page: Page, name: string) {
  await mkdir("docs/screenshots", { recursive: true });
  await page.screenshot({ path: `docs/screenshots/pos-${name}.png`, animations: "disabled", style: "nextjs-portal { display: none }" });
}

test("requires an opening shift, counts float and switches cashiers by PIN", async ({ page }) => {
  await goToRegister(page, process.env.POS_E2E_TRAINING!);
  await expect(page.getByRole("heading", { name: "Open shift" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Pay" })).toHaveCount(0);
  await page.getByLabel("Count ₹100", { exact: true }).fill("2");
  await expect(page.getByLabel("Opening float (₹)")).toHaveValue("200.00");
  await page.getByRole("button", { name: "Open shift" }).click();
  await expect(page.getByRole("textbox", { name: "Search items or scan barcode" })).toBeFocused();
  await page.getByRole("button", { name: "Switch cashier" }).click();
  await page.getByRole("button", { name: "Go to shift" }).click();
  await page.getByRole("button", { name: "Close shift", exact: true }).click();
  await page.getByLabel("Count ₹100", { exact: true }).fill("2");
  await page.getByRole("button", { name: "Close shift & print Z report" }).click();
  await expect(page.getByRole("dialog", { name: "Z report" })).toBeVisible();
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Switch cashier" }).click();
  await page.getByRole("combobox", { name: "Cashier", exact: true }).selectOption(process.env.POS_E2E_RELIEF!);
  await page.getByLabel("PIN", { exact: true }).fill(cashierPin);
  await page.getByRole("dialog").getByRole("button", { name: "Switch cashier" }).click();
  await expect(page.locator(".register-identity").getByText("Anil Kumar", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Open shift" })).toBeVisible();
});

test("five-item keyboard bill takes ₹500, shows ₹153 change and opens the receipt", async ({ page }) => {
  await goToRegister(page);
  await expect(page.getByRole("button", { name: /Basmati Rice/ })).toBeVisible();
  for (let code = 1; code <= 5; code++) await scan(page, code);
  await expect(page.getByTestId("payable")).toHaveText("₹347.00");
  await screenshot(page, "register");
  await page.keyboard.press("F9");
  const confirm = page.getByRole("button", { name: "Confirm payment" });
  await expect(confirm).toBeDisabled();
  await expect(page.getByLabel("Cash tendered (₹)")).toBeFocused();
  await page.keyboard.type("500");
  await expect(page.getByTestId("return-change")).toHaveText("₹153.00");
  await expect(page.getByText("₹100 × 1 · ₹50 × 1 · ₹2 × 1 · ₹1 × 1")).toBeVisible();
  await screenshot(page, "cash-change");
  const sale = page.waitForResponse(response => response.url().endsWith("/api/admin/pos/sales") && response.request().method() === "POST");
  await page.keyboard.press("Enter");
  const result = await sale;
  expect(result.status()).toBe(201);
  invoiceNumber = (await result.json()).orderNumber;
  await expect(page.getByTestId("payable")).toHaveText("₹0.00");
  await page.keyboard.press("F10");
  await expect(page.getByRole("dialog", { name: "Receipt preview" })).toBeVisible();
  await expect(page.frameLocator('iframe[title="Receipt document"]').getByText(invoiceNumber, { exact: false }).first()).toBeVisible();
  await screenshot(page, "receipt");
});

test("split payment collects cash and shows the UPI QR for the rest", async ({ page }) => {
  await goToRegister(page);
  await expect(page.getByRole("button", { name: /Basmati Rice/ })).toBeVisible();
  await scan(page, 1);
  await page.keyboard.press("F9");
  await page.getByRole("button", { name: "Split", exact: true }).click();
  await page.getByRole("spinbutton", { name: "Cash (₹)", exact: true }).fill("50");
  await expect(page.getByText("Remaining")).toContainText("₹35.00");
  await page.getByRole("spinbutton", { name: "UPI (₹)", exact: true }).fill("35");
  await page.getByRole("button", { name: "Exact", exact: true }).click();
  await expect(page.getByRole("img", { name: "UPI payment QR" })).toBeVisible();
  const sale = page.waitForResponse(response => response.url().endsWith("/api/admin/pos/sales") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Confirm payment" }).click();
  const result = await sale;
  expect(result.status()).toBe(201);
  expect((await result.json()).payments.map((payment: { method: string; amount: number }) => [payment.method, payment.amount]))
    .toEqual([["CASH", 5000], ["UPI", 3500]]);
});

test("takes 0.375 kg, restores two held bills and honors a scan multiplier", async ({ page }) => {
  await goToRegister(page);
  await page.getByRole("button", { name: /Loose Toor Dal/ }).click();
  await page.getByRole("textbox", { name: "Quantity (kg)" }).fill("0.375");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("payable")).toHaveText("₹45.00");
  await page.keyboard.press("F6");
  await page.keyboard.type("3*" + barcode(4));
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("payable")).toHaveText("₹84.00");
  await page.keyboard.press("F6");
  await page.reload();
  await page.getByRole("button", { name: /Held 1/ }).click();
  await expect(page.getByTestId("payable")).toHaveText("₹45.00");
  await page.keyboard.press("F9");
  await page.getByRole("button", { name: "Exact", exact: true }).click();
  const sale = page.waitForResponse(response => response.url().endsWith("/api/admin/pos/sales") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Confirm payment" }).click();
  const result = await sale;
  expect(result.status()).toBe(201);
  expect((await result.json()).items[0].qtyMilli).toBe(375);
});

test("records a ₹10 petty payout", async ({ page }) => {
  await goToRegister(page);
  await expect(page.getByRole("button", { name: /Petty payout/ })).toBeVisible();
  await page.keyboard.press("F11");
  const panel = page.getByRole("dialog", { name: "Petty payout" });
  await panel.getByRole("button", { name: "₹10", exact: true }).click();
  await panel.getByRole("button", { name: "tea", exact: true }).click();
  await panel.getByLabel("Paid to").fill("Corner tea stall");
  await panel.getByRole("button", { name: "Record petty payout" }).click();
  await expect(panel.getByText("Petty payout recorded · ₹10.00")).toBeVisible();
});

test("finds the original invoice and returns a single line", async ({ page }) => {
  await goToRegister(page);
  await expect(page.getByRole("button", { name: /Returns/ })).toBeVisible();
  await page.keyboard.press("F8");
  await page.getByRole("textbox", { name: "Bill number, receipt code or customer" }).fill(invoiceNumber);
  await page.keyboard.press("Enter");
  await page.getByRole("checkbox", { name: /Basmati Rice/ }).check();
  const refund = page.waitForResponse(response => response.url().endsWith("/api/admin/pos/returns") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Record return" }).click();
  expect((await refund).status()).toBe(201);
  await expect(page.getByRole("dialog", { name: "Return slip" })).toBeVisible();
});

test("prints the shift Z report with a visible variance", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await goToRegister(page);
  await page.getByRole("button", { name: "Shift", exact: true }).click();
  await page.getByRole("button", { name: "X report", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "X report" })).toBeVisible();
  await page.getByRole("button", { name: "Back to shift" }).click();
  await page.getByRole("button", { name: "Close shift", exact: true }).click();
  await page.getByLabel("Count ₹500", { exact: true }).fill("1");
  await expect(page.getByTestId("shift-variance")).toHaveText("-₹47.00");
  await screenshot(page, "shift-variance");
  await page.getByRole("button", { name: "Close shift & print Z report" }).click();
  await expect(page.getByRole("dialog", { name: "Z report" })).toBeVisible();
  await expect(page.getByText("-₹47.00")).toBeVisible();
});
