import { test, expect } from "@playwright/test";
import {
  attachConsoleErrorGuard,
  mockAuthenticatedFinanceApis,
  switchTab,
  assertModalFocusTrapAndEscape,
} from "./helpers";

test.describe("07. Advanced Flows: Offline Mode, Split, New Cycle, Calendar & AI Chat", () => {
  test.use({ serviceWorkers: "block" });

  async function loginAsOwner(page: import("@playwright/test").Page) {
    await page.goto("/");
    await page.locator('input[type="password"]').fill("1234");
    await page.getByRole("button", { name: "Розблокувати за PIN" }).click();
    await expect(
      page.getByRole("heading", { name: "Вхід до фінансів" })
    ).toBeHidden();
  }

  test("офлайн-режим: показує OfflineBanner, додає витрату в локальну offline-чергу і коректно повертається в онлайн", async ({
    page,
    context,
  }) => {
    await mockAuthenticatedFinanceApis(page);
    const tracker = attachConsoleErrorGuard(page, { allowFailedNetwork: true });

    await loginAsOwner(page);

    // Відкриваємо CreateTransactionDrawer (поки онлайн, щоб lazy-чанк уже був завантажений, як із кешу SW)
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

    // Перемикаємо браузер в офлайн-режим і емулюємо обрив мережі для POST /api/transactions
    const offlineAbortHandler = async (
      route: import("@playwright/test").Route
    ) => {
      if (route.request().method() === "POST") {
        await route.abort("internetdisconnected");
        return;
      }
      await route.fallback();
    };
    await page.route("**/api/transactions**", offlineAbortHandler);
    await context.setOffline(true);
    await expect(page.getByText("Офлайн-режим")).toBeVisible();

    await drawer.getByPlaceholder("0.00").fill("145");
    await drawer.getByPlaceholder(/Сільпо/i).fill("Офлайн Кава");
    await drawer.getByRole("button", { name: /Зберегти витрату/i }).click();
    await expect(drawer).toBeHidden();

    // Перевіряємо, що операція збереглася в localStorage offline-черзі
    await expect
      .poll(async () => {
        return await page.evaluate(() => {
          const raw = localStorage.getItem("budget_offline_transaction_queue");
          if (!raw) return 0;
          try {
            return JSON.parse(raw).length;
          } catch {
            return 0;
          }
        });
      })
      .toBeGreaterThanOrEqual(1);

    // Повертаємо онлайн
    await page.unroute("**/api/transactions**", offlineAbortHandler);
    await context.setOffline(false);
    await expect(page.getByText("Офлайн-режим")).toBeHidden();

    tracker.assertClean();
  });

  test("TransactionActionSheet → SplitTransactionModal: відкриття операції, перевірка балансу і POST /api/transactions/split", async ({
    page,
  }) => {
    const recorder = await mockAuthenticatedFinanceApis(page);
    const tracker = attachConsoleErrorGuard(page);

    await loginAsOwner(page);
    await switchTab(page, "history");

    // Клікаємо по першій транзакції ("Сільпо")
    await page
      .getByRole("button", { name: "Відкрити операцію: Сільпо" })
      .first()
      .click();

    const actionSheet = page.getByRole("dialog", {
      name: /Редагування транзакції: Сільпо/,
    });
    await expect(actionSheet).toBeVisible();
    await expect(actionSheet).toHaveAttribute("aria-modal", "true");

    // Відкриваємо розділення чеку
    await actionSheet
      .getByRole("button", { name: /Розділити на кілька категорій/i })
      .click();

    const splitModal = page.getByRole("dialog", { name: "Розділити чек" });
    await expect(splitModal).toBeVisible();
    await expect(splitModal).toHaveAttribute("aria-modal", "true");

    // Підтверджуємо спліт (сума вже збалансована 50/50)
    await splitModal
      .getByRole("button", { name: /Підтвердити спліт/i })
      .click();
    await expect(splitModal).toBeHidden();

    expect(recorder.splitPayloads.length).toBe(1);
    expect(recorder.splitPayloads[0].parent_transaction_id).toBe(1001);

    tracker.assertClean();
  });

  test("Меню налаштувань → NewCycleModal: валідація без window.alert + запуск нового циклу (POST /api/cycles)", async ({
    page,
  }) => {
    const recorder = await mockAuthenticatedFinanceApis(page);
    const tracker = attachConsoleErrorGuard(page);

    let nativeAlertTriggered = false;
    page.on("dialog", async (d) => {
      nativeAlertTriggered = true;
      await d.dismiss();
    });

    await loginAsOwner(page);

    // Відкриваємо меню налаштувань і клікаємо «Новий цикл»
    await page.getByTitle("Налаштування та керування").click();
    await page.getByRole("button", { name: /Новий цикл/i }).click();

    const cycleModal = page.getByRole("dialog", {
      name: "Новий розрахунковий цикл",
    });
    await expect(cycleModal).toBeVisible();

    // Відправляємо форму запуску нового циклу
    await cycleModal.getByRole("button", { name: /Запустити/i }).click();
    await expect(cycleModal).toBeHidden();

    expect(nativeAlertTriggered).toBe(false);
    expect(recorder.createdCycles.length).toBe(1);

    tracker.assertClean();
  });

  test("Фінансовий календар + AI-радник: відкриття календаря (ModalShell) і живий діалог в AI-чаті", async ({
    page,
  }) => {
    const recorder = await mockAuthenticatedFinanceApis(page);
    const tracker = attachConsoleErrorGuard(page);

    await loginAsOwner(page);

    // 1. Відкриваємо Фінансовий Календар із BudgetLimitCard
    const calendarBtn = page.getByTitle("Відкрити фінансовий календар циклу");
    await expect(calendarBtn).toBeVisible();
    await calendarBtn.click();

    const calendarDialog = page.getByRole("dialog", {
      name: "Фінансовий Календар",
    });
    await assertModalFocusTrapAndEscape(page, calendarDialog);

    // 2. Відкриваємо AI-радник (кнопка в AICard на десктопі або в мобільному барі) і надсилаємо запитання в чат
    const isMobile = (page.viewportSize()?.width ?? 1440) < 768;
    if (isMobile) {
      await page
        .getByRole("navigation", { name: "Мобільна навігація" })
        .getByRole("button", { name: /AI/i })
        .click();
    } else {
      await page
        .getByRole("button", {
          name: /Відкрити повний звіт|Запустити детальний аналіз/i,
        })
        .first()
        .click();
    }

    const aiDialog = page.getByRole("dialog", {
      name: "AI Фінансовий аналітик та радник",
    });
    await expect(aiDialog).toBeVisible();

    const chatInput = aiDialog.getByPlaceholder(
      "Напишіть запитання до фінансового радника..."
    );
    await chatInput.fill("Який мій безпечний денний ліміт?");
    await chatInput.press("Enter");

    await expect(
      aiDialog.getByText(
        "Ваш безпечний денний ліміт дозволяє комфортно планувати покупки."
      )
    ).toBeVisible();
    expect(recorder.aiChatPayloads.length).toBe(1);

    await page.keyboard.press("Escape");
    await expect(aiDialog).toBeHidden();

    tracker.assertClean();
  });

  test("TransactionActionSheet: редагування суми (PATCH amount) та блокування суми на спліт-операції", async ({
    page,
  }) => {
    const recorder = await mockAuthenticatedFinanceApis(page);
    const tracker = attachConsoleErrorGuard(page);

    await loginAsOwner(page);
    await switchTab(page, "history");

    // 1. Редагуємо суму звичайної транзакції ("Сільпо")
    await page
      .getByRole("button", { name: "Відкрити операцію: Сільпо" })
      .first()
      .click();

    const silpoSheet = page.getByRole("dialog", {
      name: /Редагування транзакції: Сільпо/,
    });
    await expect(silpoSheet).toBeVisible();

    const amountInput = silpoSheet.locator('input[type="number"]').first();
    await expect(amountInput).toBeEnabled();
    await amountInput.fill("520.5");

    await silpoSheet.getByRole("button", { name: /Зберегти/i }).click();
    await expect(silpoSheet).toBeHidden();

    expect(recorder.updatedTransactions.length).toBeGreaterThanOrEqual(1);
    expect(recorder.updatedTransactions[0]).toMatchObject({
      id: 1001,
      amount: 520.5,
    });

    // 2. Перевіряємо, що для спліт-транзакції ("Спільний чек") поле суми заблоковане
    await page
      .getByRole("button", { name: "Відкрити операцію: Спільний чек" })
      .first()
      .click();

    const splitSheet = page.getByRole("dialog", {
      name: /Редагування транзакції: Спільний чек/,
    });
    await expect(splitSheet).toBeVisible();
    await expect(
      splitSheet.getByText("Заблоковано для спліт-операцій")
    ).toBeVisible();
    await expect(
      splitSheet.locator('input[type="number"]').first()
    ).toBeDisabled();

    await page.keyboard.press("Escape");
    await expect(splitSheet).toBeHidden();
    tracker.assertClean();
  });

  test("TransactionActionSheet: відображення та скасування компенсації (POST /api/transactions/reimbursement)", async ({
    page,
  }) => {
    const recorder = await mockAuthenticatedFinanceApis(page);
    const tracker = attachConsoleErrorGuard(page);

    await loginAsOwner(page);
    await switchTab(page, "history");

    await page
      .getByRole("button", { name: "Відкрити операцію: Red Monkey" })
      .first()
      .click();

    const sheet = page.getByRole("dialog", {
      name: /Редагування транзакції: Red Monkey/,
    });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByText("Частково компенсовано")).toBeVisible();

    await sheet.getByRole("button", { name: "Скасувати", exact: true }).click();
    await expect(sheet).toBeHidden();

    expect(recorder.reimbursementPayloads).toHaveLength(1);
    expect(recorder.reimbursementPayloads[0]).toEqual({
      action: "revert",
      expenseTxId: 1004,
    });

    tracker.assertClean();
  });
});
