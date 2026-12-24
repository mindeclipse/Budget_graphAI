import { test } from "@playwright/test";
import {
  attachConsoleErrorGuard,
  switchTab,
  assertModalFocusTrapAndEscape,
  mockWebAuthnPrewarm,
} from "./helpers";

test.use({ serviceWorkers: "block" });

test.describe("04. Wealth Tab, Portfolio, Goals, Wishlist & ModalShell A11y", () => {
  test("рендерить вкладку Капітал та перевіряє ModalShell focus-trap і Escape на модалках капіталу", async ({
    page,
  }) => {
    await mockWebAuthnPrewarm(page);
    const tracker = attachConsoleErrorGuard(page);

    await page.goto("/?demo=true");
    await switchTab(page, "wealth");

    // 1. Відкриваємо модалку нової цілі заощаджень
    const addGoalBtn = page
      .getByRole("button", { name: /Нова ціль|Додати ціль/i })
      .first();
    if (await addGoalBtn.isVisible()) {
      await addGoalBtn.click();
      const goalDialog = page.getByRole("dialog", {
        name: "Нова ціль заощаджень",
      });
      await assertModalFocusTrapAndEscape(page, goalDialog);
    }

    // 2. Відкриваємо модалку додавання інвестиційного активу
    const addAssetBtn = page
      .getByRole("button", { name: /Додати актив|Новий актив/i })
      .first();
    if (await addAssetBtn.isVisible()) {
      await addAssetBtn.click();
      const assetDialog = page.getByRole("dialog", {
        name: "Додати інвестиційний актив",
      });
      await assertModalFocusTrapAndEscape(page, assetDialog);
    }

    // 3. Відкриваємо архів погашених ОВДП (якщо кнопка видима)
    const archiveBtn = page.getByTitle("Архів погашених ОВДП та активів");
    if (await archiveBtn.isVisible()) {
      await archiveBtn.click();
      const archiveDialog = page.getByRole("dialog");
      await assertModalFocusTrapAndEscape(page, archiveDialog);
    }

    tracker.assertClean();
  });
});
