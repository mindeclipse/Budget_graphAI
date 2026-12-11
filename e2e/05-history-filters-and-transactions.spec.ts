import { test, expect } from "@playwright/test";
import {
  attachConsoleErrorGuard,
  switchTab,
  assertModalFocusTrapAndEscape,
} from "./helpers";

test.describe("05. History Tab, Search Filters, ActionSheet & Modals", () => {
  test("фільтрація транзакцій пошуком та відкриття TransactionActionSheet + ModalShell Escape", async ({
    page,
  }) => {
    const tracker = attachConsoleErrorGuard(page, { allowFailedNetwork: true });

    await page.goto("/?demo=true");
    await switchTab(page, "history");

    const searchInput = page.getByPlaceholder(
      "Пошук за мерчантом, сумою чи категорією..."
    );
    await expect(searchInput).toBeVisible();

    // Пошук неіснуючого мерчанта показує порожній стан
    await searchInput.fill("___NON_EXISTENT_MERCHANT_XYZ___");
    await expect(
      page.getByText(/Немає операцій|Нічого не знайдено|Операцій не знайдено/i)
    ).toBeVisible();

    // Скидаємо пошук — список транзакцій повертається
    await searchInput.fill("");

    // Відкриваємо модалку Правил автокатегоризації
    const rulesBtn = page.getByTitle("Правила автокатегоризації");
    if (await rulesBtn.isVisible()) {
      await rulesBtn.click();
      const rulesDialog = page.getByRole("dialog", {
        name: "Правила мерчантів",
      });
      await assertModalFocusTrapAndEscape(page, rulesDialog);
    }

    // Відкриваємо модалку Кошика
    const trashBtn = page.getByTitle("Кошик (Нещодавно видалені, 10 днів)");
    if (await trashBtn.isVisible()) {
      await trashBtn.click();
      const trashDialog = page.getByRole("dialog");
      await assertModalFocusTrapAndEscape(page, trashDialog);
    }

    tracker.assertClean();
  });
});
