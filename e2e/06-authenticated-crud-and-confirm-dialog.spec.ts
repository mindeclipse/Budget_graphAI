import { test, expect } from "@playwright/test";
import {
  attachConsoleErrorGuard,
  mockAuthenticatedFinanceApis,
  mockWebAuthnPrewarm,
  switchTab,
  assertModalFocusTrapAndEscape,
} from "./helpers";

test.describe("06a. Authenticated CRUD & Custom ConfirmDialog", () => {
  test.use({ serviceWorkers: "block" });

  test("створення нової витрати через CreateTransactionDrawer, перевірка POST payload та оптимістичного UI", async ({
    page,
  }) => {
    const recorder = await mockAuthenticatedFinanceApis(page);
    const tracker = attachConsoleErrorGuard(page);

    await page.goto("/");
    await page.locator('input[type="password"]').fill("1234");
    await page.getByRole("button", { name: "Розблокувати за PIN" }).click();

    await expect(
      page.getByRole("heading", { name: "Вхід до фінансів" })
    ).toBeHidden();

    // Відкриваємо форму створення нової витрати (на мобільному — центральний "+", на десктопі — у вкладці Історія)
    const isMobile = (page.viewportSize()?.width ?? 1440) < 768;
    if (isMobile) {
      await page.getByRole("button", { name: "Швидко додати витрату" }).click();
    } else {
      await switchTab(page, "history");
      await page
        .getByRole("button", { name: "Додати", exact: true })
        .first()
        .click();
    }

    const drawer = page.getByRole("dialog", { name: "Нова витрата" });
    await expect(drawer).toBeVisible();
    await expect(drawer).toHaveAttribute("aria-modal", "true");

    // Заповнюємо суму та мерчант
    await drawer.getByPlaceholder("0.00").fill("325.50");
    await drawer.getByPlaceholder(/Сільпо/i).fill("Новус Тест");
    await drawer.getByRole("button", { name: /Зберегти витрату/i }).click();

    await expect(drawer).toBeHidden();

    // Перевіряємо, що API отримав коректний POST-запит
    expect(recorder.createdTransactions.length).toBe(1);
    expect(recorder.createdTransactions[0].amount).toBe(325.5);
    expect(recorder.createdTransactions[0].merchant_raw).toBe("Новус Тест");

    tracker.assertClean();
  });

  test("видалення цілі заощаджень використовує кастомний темний ConfirmDialog (жодного window.confirm)", async ({
    page,
  }) => {
    const recorder = await mockAuthenticatedFinanceApis(page);
    const tracker = attachConsoleErrorGuard(page);

    // Якщо раптом спрацює нативний window.confirm / alert — тест одразу впаде!
    let nativeDialogTriggered = false;
    page.on("dialog", async (d) => {
      nativeDialogTriggered = true;
      await d.dismiss();
    });

    await page.goto("/");
    await page.locator('input[type="password"]').fill("1234");
    await page.getByRole("button", { name: "Розблокувати за PIN" }).click();
    await expect(
      page.getByRole("heading", { name: "Вхід до фінансів" })
    ).toBeHidden();

    await switchTab(page, "wealth");
    await expect(
      page.getByText("Подушка безпеки", { exact: true })
    ).toBeVisible();

    // Натискаємо кнопку видалення цілі
    const deleteGoalBtn = page.getByTitle("Видалити ціль").first();
    await expect(deleteGoalBtn).toBeVisible();
    await deleteGoalBtn.click();

    // Перевіряємо кастомний ConfirmDialog (ModalShell + focus-trap)
    const confirmDialog = page.getByRole("dialog", {
      name: "Видалити ціль заощаджень?",
    });
    await expect(confirmDialog).toBeVisible();
    await expect(confirmDialog).toHaveAttribute("aria-modal", "true");

    // 1. Скасування не видаляє ціль
    await confirmDialog.getByRole("button", { name: "Скасувати" }).click();
    await expect(confirmDialog).toBeHidden();
    expect(recorder.deletedSavingsGoalIds).toEqual([]);

    // 2. Повторне відкриття і підтвердження — відправляє DELETE
    await deleteGoalBtn.click();
    await expect(confirmDialog).toBeVisible();
    await confirmDialog.getByRole("button", { name: "Видалити" }).click();
    await expect(confirmDialog).toBeHidden();

    expect(nativeDialogTriggered).toBe(false);
    expect(recorder.deletedSavingsGoalIds).toEqual([201]);

    tracker.assertClean();
  });
});

test.describe("06b. PWA Service Worker Lifecycle", () => {
  test("Service Worker коректно реєструється в браузері без помилок", async ({
    page,
  }) => {
    await mockWebAuthnPrewarm(page);
    const tracker = attachConsoleErrorGuard(page, { allowFailedNetwork: true });
    await page.goto("/?demo=true");

    const swRegistered = await page.evaluate(async () => {
      if (!("serviceWorker" in navigator)) return false;
      const reg = await navigator.serviceWorker.ready;
      return Boolean(reg.active);
    });
    expect(swRegistered).toBe(true);

    await switchTab(page, "history");
    const rulesBtn = page.getByTitle("Правила автокатегоризації");
    if (await rulesBtn.isVisible()) {
      await rulesBtn.click();
      await assertModalFocusTrapAndEscape(
        page,
        page.getByRole("dialog", { name: "Правила мерчантів" })
      );
    }

    tracker.assertClean();
  });
});
