import { test, expect } from "@playwright/test";
import {
  attachConsoleErrorGuard,
  switchTab,
  assertModalFocusTrapAndEscape,
  mockWebAuthnPrewarm,
} from "./helpers";

test.use({ serviceWorkers: "block" });

test.describe("03. Demo Mode, Overview Dashboard & Tab Navigation", () => {
  test.beforeEach(async ({ page }) => {
    await mockWebAuthnPrewarm(page);
  });

  test("відкриває /?demo=true з 0 помилок консолі, рендерить ключові метрики та перемикає вкладки", async ({
    page,
  }) => {
    const tracker = attachConsoleErrorGuard(page);

    await page.goto("/?demo=true");

    // Перевіряємо банер демо-режиму
    await expect(page.getByText(/Демо-режим/i).first()).toBeVisible();

    // Перевіряємо рендер ключових секцій вкладки «Аналітика & Бюджет»
    await expect(page.getByText(/₴/).first()).toBeVisible();

    // Перехід на вкладку «Історія операцій»
    await switchTab(page, "history");
    await expect(
      page.getByPlaceholder("Пошук за мерчантом, сумою чи категорією...")
    ).toBeVisible();

    // Перехід на вкладку «Капітал & Цілі»
    await switchTab(page, "wealth");
    await expect(page.getByText(/Інвестицій|Портфель/i).first()).toBeVisible();

    // Повернення на «Аналітика & Бюджет»
    await switchTab(page, "overview");
    await expect(page.getByText(/₴/).first()).toBeVisible();

    tracker.assertClean();
  });

  test("відкриття та закриття AI Фінансового аналітика (ModalShell + Focus Trap)", async ({
    page,
  }) => {
    await mockWebAuthnPrewarm(page);
    const tracker = attachConsoleErrorGuard(page);
    await page.goto("/?demo=true");

    // Кнопка відкриття AI-радника (на десктопі або в мобільному барі)
    const aiTrigger = page
      .getByRole("button", { name: /AI Радник|ШІ-Аналіз|AI/i })
      .first();
    if (await aiTrigger.isVisible()) {
      await aiTrigger.click();
      const dialog = page.getByRole("dialog", {
        name: "AI Фінансовий аналітик та радник",
      });
      await assertModalFocusTrapAndEscape(page, dialog);
    }

    tracker.assertClean();
  });
});
