import { test, expect } from "@playwright/test";
import {
  attachConsoleErrorGuard,
  mockAuthenticatedFinanceApis,
  mockWebAuthnPrewarm,
} from "./helpers";

test.use({ serviceWorkers: "block" });

test.describe("02. Authentication, PIN Login, Session Persistence & Logout", () => {
  test("неавторизований візит на / показує екран PIN без витоку фінансових даних", async ({
    page,
  }) => {
    await mockWebAuthnPrewarm(page);
    const tracker = attachConsoleErrorGuard(page);

    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Вхід до фінансів" })
    ).toBeVisible();
    await expect(page.locator('input[type="password"]')).toBeVisible();
    await expect(page.getByText("Аналітика & Бюджет")).toBeHidden();

    tracker.assertClean();
  });

  test("невірний PIN відхиляється з повідомленням про помилку і не видає cookie сесії", async ({
    page,
    context,
  }) => {
    await page.goto("/");
    await page.locator('input[type="password"]').fill("9999");
    await page.getByRole("button", { name: "Розблокувати за PIN" }).click();

    await expect(page.getByText("Невірний PIN-код")).toBeVisible();

    const cookies = await context.cookies();
    expect(cookies.find((c) => c.name === "finance_session")).toBeUndefined();
  });

  test("валідний PIN видає HttpOnly SameSite=Strict cookie, зберігає сесію після reload та коректно розлогінює", async ({
    page,
    context,
  }) => {
    await mockAuthenticatedFinanceApis(page);
    const tracker = attachConsoleErrorGuard(page);

    await page.goto("/");
    await page.locator('input[type="password"]').fill("1234");
    await page.getByRole("button", { name: "Розблокувати за PIN" }).click();

    // Дашборд розблоковано
    await expect(
      page.getByRole("heading", { name: "Вхід до фінансів" })
    ).toBeHidden();

    // Перевіряємо атрибути HttpOnly + SameSite=Strict у cookie finance_session
    const cookies = await context.cookies();
    const sessionCookie = cookies.find((c) => c.name === "finance_session");
    expect(sessionCookie).toBeDefined();
    expect(sessionCookie?.httpOnly).toBe(true);
    expect(sessionCookie?.sameSite).toBe("Strict");

    // Перевіряємо серверну гідратацію сесії після повного reload сторінки
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Вхід до фінансів" })
    ).toBeHidden();

    // Виконуємо вихід (DELETE /api/auth) і перевіряємо очищення cookie + повернення на PIN-екран
    const logoutRes = await page.request.delete("/api/auth");
    expect(logoutRes.status()).toBe(200);

    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Вхід до фінансів" })
    ).toBeVisible();

    tracker.assertClean();
  });
});
