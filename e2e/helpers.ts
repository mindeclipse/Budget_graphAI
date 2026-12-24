import { expect, type Locator, type Page } from "@playwright/test";

export interface RuntimeErrorTracker {
  pageErrors: string[];
  consoleErrors: string[];
  assertClean: () => void;
}

/**
 * Підключає перехоплювач runtime-помилок JS та помилок React-гідратації.
 */
export function attachConsoleErrorGuard(
  page: Page,
  options?: { allowFailedNetwork?: boolean }
): RuntimeErrorTracker {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];

  page.on("pageerror", (err) => {
    pageErrors.push(err.message || String(err));
  });

  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const text = msg.text();
      if (
        options?.allowFailedNetwork &&
        (text.includes("Failed to load resource") ||
          text.includes("401") ||
          text.includes("404"))
      ) {
        return;
      }
      consoleErrors.push(text);
    }
  });

  return {
    pageErrors,
    consoleErrors,
    assertClean: () => {
      expect(
        pageErrors,
        `Uncaught page errors: ${pageErrors.join(" | ")}`
      ).toEqual([]);
      expect(
        consoleErrors,
        `Console errors: ${consoleErrors.join(" | ")}`
      ).toEqual([]);
    },
  };
}

/**
 * Перемикання вкладок, сумісне з Desktop (TabNavigationHeader) та Mobile PWA (MobileBottomBar).
 */
export async function switchTab(
  page: Page,
  tab: "overview" | "history" | "wealth"
): Promise<void> {
  const desktopLabels: Record<typeof tab, string> = {
    overview: "Аналітика & Бюджет",
    history: "Історія операцій",
    wealth: "Капітал & Цілі",
  };
  const mobileLabels: Record<typeof tab, string> = {
    overview: "Аналітика",
    history: "Історія",
    wealth: "Капітал",
  };

  const isDesktop = (page.viewportSize()?.width ?? 1440) >= 768;
  if (isDesktop) {
    const desktopTab = page.getByRole("tab", { name: desktopLabels[tab] });
    await expect(desktopTab).toBeVisible();
    await expect(async () => {
      await desktopTab.click();
      await expect(desktopTab).toHaveAttribute("aria-selected", "true", {
        timeout: 500,
      });
    }).toPass({ timeout: 8000 });
    return;
  }

  const mobileNav = page.getByRole("navigation", {
    name: "Мобільна навігація",
  });
  const mobileBtn = mobileNav.getByRole("button", { name: mobileLabels[tab] });
  await expect(mobileBtn).toBeVisible();
  await expect(async () => {
    await mobileBtn.click();
    await expect(mobileBtn).toHaveAttribute("aria-current", "page", {
      timeout: 500,
    });
  }).toPass({ timeout: 8000 });
}

/**
 * Перевіряє WCAG 2.1 AA поведінку <ModalShell>:
 * role="dialog", aria-modal="true", focus-trap (Tab / Shift+Tab) та закриття по Escape.
 */
export async function assertModalFocusTrapAndEscape(
  page: Page,
  dialog: Locator
): Promise<void> {
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute("aria-modal", "true");

  // Перевіряємо, що після кількох натискань Tab і Shift+Tab фокус не тікає за межі діалогу
  await page.keyboard.press("Tab");
  const focusInsideAfterTab = await dialog.evaluate((el) =>
    el.contains(document.activeElement)
  );
  expect(focusInsideAfterTab).toBe(true);

  await page.keyboard.press("Shift+Tab");
  const focusInsideAfterShiftTab = await dialog.evaluate((el) =>
    el.contains(document.activeElement)
  );
  expect(focusInsideAfterShiftTab).toBe(true);

  // Закриття по Escape
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}

export interface MockApiRecorder {
  createdTransactions: Array<Record<string, unknown>>;
  updatedTransactions: Array<Record<string, unknown>>;
  reimbursementPayloads: Array<Record<string, unknown>>;
  deletedSavingsGoalIds: number[];
  deletedWishlistIds: number[];
  splitPayloads: Array<Record<string, unknown>>;
  createdCycles: Array<Record<string, unknown>>;
  aiChatPayloads: Array<Record<string, unknown>>;
}

export async function mockWebAuthnPrewarm(page: Page): Promise<void> {
  await page.route("**/api/auth/webauthn/login**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ challenge: "e2e-mock-challenge" }),
    });
  });
}

/**
 * Підміняє API фінансових даних реалістичними stateful-фікстурами для перевірки
 * реального авторизованого інтерфейсу без звернень до бойової БД Supabase.
 */
export async function mockAuthenticatedFinanceApis(
  page: Page
): Promise<MockApiRecorder> {
  await mockWebAuthnPrewarm(page);

  await page.route("**/api/currency/rate**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ USD: 42.5, EUR: 46.2, PLN: 10.8 }),
    });
  });
  const now = new Date();
  const cycleStart = new Date(now.getTime() - 10 * 86400000).toISOString();
  const cycleEnd = new Date(now.getTime() + 20 * 86400000).toISOString();

  const recorder: MockApiRecorder = {
    createdTransactions: [],
    updatedTransactions: [],
    reimbursementPayloads: [],
    deletedSavingsGoalIds: [],
    deletedWishlistIds: [],
    splitPayloads: [],
    createdCycles: [],
    aiChatPayloads: [],
  };

  let transactions = [
    {
      id: 1001,
      created_at: new Date(now.getTime() - 2 * 3600 * 1000).toISOString(),
      amount: 645.5,
      currency: "UAH",
      merchant_raw: "Сільпо",
      category_name: "Продукти",
      source: "monobank",
      type: "expense",
      exclude_from_budget: false,
      tags: ["дім"],
      metadata: { comment: "Продукти на тиждень" },
    },
    {
      id: 1002,
      created_at: new Date(now.getTime() - 26 * 3600 * 1000).toISOString(),
      amount: 210,
      currency: "UAH",
      merchant_raw: "Арома Кава",
      category_name: "Кафе та ресторани",
      source: "manual",
      type: "expense",
      exclude_from_budget: false,
      tags: ["кава"],
      metadata: null,
    },
    {
      id: 1003,
      created_at: new Date(now.getTime() - 72 * 3600 * 1000).toISOString(),
      amount: 10000,
      currency: "UAH",
      merchant_raw: "ОВДП 2027",
      category_name: "Інвестиції",
      source: "manual",
      type: "investment",
      exclude_from_budget: true,
      tags: ["капітал"],
      metadata: null,
    },
    {
      id: 1004,
      created_at: new Date(now.getTime() - 12 * 3600 * 1000).toISOString(),
      amount: 350,
      currency: "UAH",
      merchant_raw: "Red Monkey",
      category_name: "Кафе та ресторани",
      source: "monobank",
      type: "expense",
      exclude_from_budget: false,
      tags: ["частково_компенсовано"],
      metadata: {
        reimbursement: {
          original_amount: 700,
          offset_amount: 350,
          linked_income_ids: [1005],
          applied_at: new Date(now.getTime() - 10 * 3600 * 1000).toISOString(),
        },
      },
    },
    {
      id: 1006,
      created_at: new Date(now.getTime() - 48 * 3600 * 1000).toISOString(),
      amount: 900,
      currency: "UAH",
      merchant_raw: "Спільний чек",
      category_name: "Продукти",
      source: "manual",
      type: "expense",
      exclude_from_budget: false,
      parent_transaction_id: 1000,
      tags: ["спліт"],
      metadata: null,
    },
  ];

  let goals = [
    {
      id: 201,
      name: "Подушка безпеки",
      target_amount: 100000,
      current_amount: 45000,
      currency: "UAH",
      target_date: null,
      created_at: cycleStart,
    },
  ];

  let wishlistItems = [
    {
      id: 301,
      title: "Навушники Sony WH-1000XM5",
      estimated_price: 12500,
      initial_price: 13500,
      target_price: 11500,
      currency: "UAH",
      category_name: "Гаджети",
      cooling_days: 14,
      cooling_end_date: new Date(now.getTime() + 7 * 86400000).toISOString(),
      status: "cooling",
      created_at: cycleStart,
      price_history: [],
    },
  ];

  const investments = [
    {
      id: 401,
      asset_name: "ОВДП UA4000229116",
      asset_type: "bonds",
      invested_amount: 50000,
      current_value: 54200,
      currency: "UAH",
      yield_percent: 16.4,
      maturity_date: "2027-06-15",
      is_archived: false,
      coupons: [{ id: "c1", amount: 4100, date: "2027-01-15" }],
      created_at: cycleStart,
    },
  ];

  await page.route("**/api/cycles**", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          activeCycle: {
            id: 1,
            name: "Тестовий цикл",
            start_date: cycleStart,
            end_date: cycleEnd,
            budget_limit: 35000,
            is_active: true,
            created_at: cycleStart,
          },
          cycles: [
            {
              id: 1,
              name: "Тестовий цикл",
              start_date: cycleStart,
              end_date: cycleEnd,
              budget_limit: 35000,
              is_active: true,
              created_at: cycleStart,
            },
          ],
        }),
      });
      return;
    }
    if (route.request().method() === "POST") {
      recorder.createdCycles.push(
        route.request().postDataJSON() as Record<string, unknown>
      );
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true }),
    });
  });

  await page.route("**/api/ai/analyze**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        status: "on_track",
        summary: "Темп витрат у межах безпечного коридору.",
        paceAnalysis: {
          burnRateEvaluation: "Оптимальний темп витрат",
          projectedEndBalance: 12400,
          adjustedDailyBudget: 1550,
        },
        keyFindings: ["Витрати на продукти стабільні"],
        actionableSteps: ["Продовжуйте поповнювати подушку безпеки"],
        usedModel: "gemini-3.6-flash",
      }),
    });
  });

  await page.route("**/api/ai/chat**", async (route) => {
    if (route.request().method() === "POST") {
      recorder.aiChatPayloads.push(
        route.request().postDataJSON() as Record<string, unknown>
      );
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        reply:
          "Ваш безпечний денний ліміт дозволяє комфортно планувати покупки.",
        usedModel: "gemini-3.6-flash",
      }),
    });
  });

  await page.route("**/api/transactions**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === "GET") {
      if (url.searchParams.get("trash") === "true") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ transactions: [] }),
        });
        return;
      }
      const typeFilter = url.searchParams.get("type");
      const filtered = typeFilter
        ? transactions.filter((t) => t.type === typeFilter)
        : transactions;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ transactions: filtered }),
      });
      return;
    }

    if (req.method() === "POST") {
      const payload = req.postDataJSON() as Record<string, unknown>;
      recorder.createdTransactions.push(payload);
      const created = {
        id: 2000 + recorder.createdTransactions.length,
        created_at: new Date().toISOString(),
        amount: Number(payload.amount || 0),
        currency: String(payload.currency || "UAH"),
        merchant_raw: String(payload.merchant_raw || "Ручна витрата"),
        category_name: String(payload.category_name || "Продукти"),
        source: String(payload.source || "manual"),
        type: String(payload.type || "expense") as "expense",
        exclude_from_budget: Boolean(payload.exclude_from_budget),
        tags: [],
        metadata: null,
      };
      transactions = [created, ...transactions];
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ success: true, transaction: created }),
      });
      return;
    }

    if (req.method() === "PATCH") {
      const payload = req.postDataJSON() as Record<string, unknown>;
      recorder.updatedTransactions.push(payload);
      const txId = Number(payload.id);
      let updatedTx: (typeof transactions)[number] | undefined;
      transactions = transactions.map((t) => {
        if (t.id !== txId) return t;
        updatedTx = {
          ...t,
          ...(payload.amount !== undefined
            ? { amount: Number(payload.amount) }
            : {}),
          ...(payload.category_name
            ? { category_name: String(payload.category_name) }
            : {}),
          ...(payload.clean_title || payload.merchant_raw
            ? {
                merchant_raw: String(
                  payload.clean_title || payload.merchant_raw
                ),
              }
            : {}),
        };
        return updatedTx;
      });
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ success: true, updated: updatedTx }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true }),
    });
  });

  // Реєструємо ПІСЛЯ **/api/transactions**, бо Playwright обробляє page.route() у порядку LIFO
  await page.route("**/api/transactions/reimbursement**", async (route) => {
    if (route.request().method() === "POST") {
      const payload = route.request().postDataJSON() as Record<string, unknown>;
      recorder.reimbursementPayloads.push(payload);
      if (payload.action === "revert") {
        const expId = Number(payload.expenseTxId);
        transactions = transactions.map((t) =>
          t.id === expId ? { ...t, amount: 700, tags: [], metadata: null } : t
        );
      }
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true }),
    });
  });

  await page.route("**/api/transactions/split**", async (route) => {
    if (route.request().method() === "POST") {
      recorder.splitPayloads.push(
        route.request().postDataJSON() as Record<string, unknown>
      );
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true }),
    });
  });

  await page.route("**/api/wealth/summary**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        goals,
        investments,
        budgets: [{ id: 1, category_name: "Продукти", monthly_limit: 12000 }],
        categoryBudgets: { Продукти: 12000 },
        rates: { USD: 42.5, EUR: 46.2, PLN: 10.8 },
        wishlist: {
          items: wishlistItems,
          metrics: {
            saved_amount: 0,
            cooling_count: wishlistItems.length,
            ready_count: 0,
            pending_amount: wishlistItems.reduce(
              (s, i) => s + i.estimated_price,
              0
            ),
          },
        },
        costPerUse: {
          items: [],
          metrics: {
            total_tracked_assets: 0,
            total_invested: 0,
            total_money_saved: 0,
          },
        },
      }),
    });
  });

  await page.route("**/api/savings-goals**", async (route) => {
    const req = route.request();
    if (req.method() === "DELETE") {
      const id = Number(new URL(req.url()).searchParams.get("id"));
      recorder.deletedSavingsGoalIds.push(id);
      goals = goals.filter((g) => g.id !== id);
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true }),
    });
  });

  await page.route("**/api/wishlist**", async (route) => {
    const req = route.request();
    if (req.method() === "DELETE") {
      const id = Number(new URL(req.url()).searchParams.get("id"));
      recorder.deletedWishlistIds.push(id);
      wishlistItems = wishlistItems.filter((w) => w.id !== id);
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true }),
    });
  });

  await page.route("**/api/recurring/radar**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        upcoming: [],
        detected: [],
        totalMonthlyUah: 0,
      }),
    });
  });

  await page.route("**/api/recurring", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ items: [] }),
    });
  });

  await page.route("**/api/analytics/personal-cpi**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        hasData: false,
        overallInflationPercent: 0,
        categories: [],
      }),
    });
  });

  await page.route("**/api/merchant-rules**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        rules: [
          {
            id: 1,
            pattern: "silpo",
            clean_merchant: "Сільпо",
            category_name: "Продукти",
          },
        ],
      }),
    });
  });

  await page.route("**/api/calendar/events**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ events: [], activeCycle: null }),
    });
  });

  return recorder;
}
