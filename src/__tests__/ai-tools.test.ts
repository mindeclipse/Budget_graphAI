import { describe, it, expect, vi } from "vitest";
import {
  simulateCapitalProjection,
  AI_TOOL_DECLARATIONS,
  AI_TOOL_NAMES,
  executeAiTool,
  runGeminiToolLoop,
} from "@/lib/ai-tools";

vi.mock("@/lib/currency", () => ({
  getCommercialRates: vi.fn(async () => ({
    USD: 44,
    EUR: 48,
    PLN: 11,
  })),
}));

function createMockSupabase(tableData: Record<string, unknown[]>) {
  const recordedFilters: Array<{
    table: string;
    op: string;
    col: string;
    val: unknown;
  }> = [];

  const makeChain = (table: string) => {
    const rows = tableData[table] ?? [];
    const chain: Record<string, unknown> = {
      select: () => chain,
      eq: (col: string, val: unknown) => {
        recordedFilters.push({ table, op: "eq", col, val });
        return chain;
      },
      is: () => chain,
      gte: () => chain,
      lte: () => chain,
      lt: () => chain,
      or: () => chain,
      order: () => chain,
      limit: () => chain,
      range: () => Promise.resolve({ data: rows, error: null }),
      maybeSingle: () =>
        Promise.resolve({ data: rows[0] ?? null, error: null }),
      then: (resolve: (val: { data: unknown[]; error: null }) => void) =>
        Promise.resolve({ data: rows, error: null }).then(resolve),
    };
    return chain;
  };

  return {
    from: (table: string) => makeChain(table) as never,
    recordedFilters,
  };
}

describe("AI Function Calling Tools & Capital Projection (Phase 2)", () => {
  it("експортує 8 read-only декларацій інструментів Gemini із повним покриттям блоків", () => {
    expect(AI_TOOL_DECLARATIONS).toHaveLength(8);
    const names = AI_TOOL_DECLARATIONS.map((d) => d.name);
    expect(names).toContain(AI_TOOL_NAMES.PORTFOLIO_YIELD_DETAILS);
    expect(names).toContain(AI_TOOL_NAMES.SAVINGS_GOALS_DETAILS);
    expect(names).toContain(AI_TOOL_NAMES.BUDGET_AND_CATEGORIES);
    expect(names).toContain(AI_TOOL_NAMES.WISHLIST_AND_ROI);
    expect(names).toContain(AI_TOOL_NAMES.UPCOMING_CAPITAL_EVENTS);
    expect(names).toContain(AI_TOOL_NAMES.SEARCH_TRANSACTIONS);
    expect(names).toContain(AI_TOOL_NAMES.CYCLE_HISTORY_TREND);
    expect(names).toContain(AI_TOOL_NAMES.SIMULATE_PROJECTION);
  });

  it("simulateCapitalProjection коректно моделює накопичення на 12 міс. (3 сценарії)", () => {
    const res = simulateCapitalProjection({
      currentInvestmentsUah: 260000,
      currentSavingsUah: 110000,
      baseAnnualYieldPct: 15,
      months: 12,
      monthlyContributionUah: 15000,
    });

    expect(res.isStressTest).toBe(false);
    expect(res.startNetWorthUah).toBe(370000);
    expect(res.scenarios.base.endNetWorthUah).toBeGreaterThan(370000 + 180000);
    expect(res.scenarios.conservative.endNetWorthUah).toBeLessThan(
      res.scenarios.base.endNetWorthUah
    );
    expect(res.scenarios.optimistic.endNetWorthUah).toBeGreaterThan(
      res.scenarios.base.endNetWorthUah
    );
    expect(res.scenarios.base.monthsUntilSavingsDepleted).toBeNull();
  });

  it("simulateCapitalProjection коректно моделює стрес-тест життя з подушки (від'ємний потік)", () => {
    const res = simulateCapitalProjection({
      currentInvestmentsUah: 260000,
      currentSavingsUah: 110000,
      baseAnnualYieldPct: 15,
      months: 6,
      monthlyContributionUah: -35000,
    });

    expect(res.isStressTest).toBe(true);
    expect(res.scenarios.base.monthsUntilSavingsDepleted).toBe(4);
    expect(res.scenarios.base.endSavingsUah).toBe(0);
    expect(res.scenarios.base.endInvestmentsUah).toBeGreaterThan(150000);
    expect(res.scenarios.base.monthsUntilTotalDepleted).toBeNull();
  });

  it("execSimulateCapitalProjection використовує investmentsOnlyYieldPct (виправлено баг подвійного розбавлення)", async () => {
    const mockDb = createMockSupabase({
      investments: [
        {
          id: 1,
          asset_name: "ОВДП 16%",
          asset_type: "bonds",
          invested_amount: 200000,
          current_value: 200000,
          currency: "UAH",
          yield_percent: 16,
          is_archived: false,
        },
      ],
      savings_goals: [
        {
          id: 1,
          name: "Подушка UAH",
          current_amount: 200000,
          target_amount: null,
          currency: "UAH",
          target_date: null,
        },
      ],
      budget_cycles: [],
    });

    // Середньозважена = 8%, але лише інвестиції = 16%
    const res = await executeAiTool(
      AI_TOOL_NAMES.SIMULATE_PROJECTION,
      { months: 12, monthlyContributionUah: 0 },
      mockDb
    );

    expect(res.usedInvestmentsYieldPct).toBe(16);
    expect(res.portfolioWeightedYieldPct).toBe(8);
  });

  it("get_portfolio_and_yield_details повертає P&L, дохідність та відхилення ребалансування", async () => {
    const mockDb = createMockSupabase({
      investments: [
        {
          id: 1,
          asset_name: "ОВДП 16.5%",
          asset_type: "bonds",
          invested_amount: 150000,
          current_value: 165000,
          currency: "UAH",
          yield_percent: 16.5,
          maturity_date: "2027-06-01",
          coupons: [{ date: "2027-01-15", amount: 12000 }],
          is_archived: false,
        },
      ],
      savings_goals: [
        {
          id: 1,
          name: "Кеш USD",
          current_amount: 1000,
          target_amount: null,
          currency: "USD",
        },
      ],
    });

    const res = await executeAiTool(
      AI_TOOL_NAMES.PORTFOLIO_YIELD_DETAILS,
      { strategyPreset: "balanced" },
      mockDb
    );

    const summary = res.yieldSummary as Record<string, number>;
    expect(summary.investmentsOnlyYieldPercent).toBe(16.5);
    expect(summary.investmentsValueUah).toBe(165000);
    expect(summary.freeCashValueUah).toBe(44000);
    expect(Array.isArray(res.rebalancingGaps)).toBe(true);

    const assets = res.activeAssets as Array<Record<string, unknown>>;
    expect(assets).toHaveLength(1);
    expect(assets[0].pnlUah).toBe(15000);
    expect(assets[0].pnlPct).toBe(10);
  });

  it("get_savings_goals_details рахує прогрес та необхідний щомісячний внесок до дедлайну", async () => {
    const futureDate = new Date(Date.now() + 180 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    const mockDb = createMockSupabase({
      savings_goals: [
        {
          id: 1,
          name: "Подушка",
          current_amount: 50000,
          target_amount: null,
          currency: "UAH",
          target_date: null,
        },
        {
          id: 2,
          name: "Відпустка",
          current_amount: 20000,
          target_amount: 80000,
          currency: "UAH",
          target_date: futureDate,
        },
      ],
      transactions: [],
    });

    const res = await executeAiTool(
      AI_TOOL_NAMES.SAVINGS_GOALS_DETAILS,
      {},
      mockDb
    );

    expect(res.piggyBanksCount).toBe(1);
    expect(res.targetedGoalsCount).toBe(1);
    const targeted = res.targetedGoals as Array<Record<string, unknown>>;
    expect(targeted[0].progressPct).toBe(25);
    expect(targeted[0].remainingUah).toBe(60000);
    expect(Number(targeted[0].requiredMonthlyUah)).toBeGreaterThan(0);
  });

  it("get_wishlist_and_assets_roi повертає знижки цін Wishlist та ROI Cost-per-Use", async () => {
    const mockDb = createMockSupabase({
      wishlist_items: [
        {
          id: 1,
          title: "Монітор",
          estimated_price: 9000,
          initial_price: 10000,
          target_price: 8500,
          currency: "UAH",
          category_name: "Техніка",
          status: "cooling",
          cooling_end_date: "2027-01-01T00:00:00.000Z",
        },
      ],
      cost_per_use_items: [
        {
          id: 1,
          item_name: "Кавомашина",
          category_name: "Дім",
          purchase_price: 10000,
          currency: "UAH",
          total_uses: 250,
          benchmark_cost_per_use: 80,
        },
      ],
    });

    const res = await executeAiTool(AI_TOOL_NAMES.WISHLIST_AND_ROI, {}, mockDb);
    const wl = res.wishlist as { items: Array<Record<string, unknown>> };
    const cpu = res.costPerUse as {
      totalMoneySavedUah: number;
      items: Array<Record<string, unknown>>;
    };

    expect(wl.items[0].priceDropPct).toBe(10);
    expect(cpu.totalMoneySavedUah).toBe(10000);
    expect(cpu.items[0].costPerUseUah).toBe(40);
    expect(cpu.items[0].roiPercent).toBe(200);
  });

  it("search_transactions_history НЕ фільтрує exclude_from_budget для investment/tag і знаходить за тегом", async () => {
    const mockDb = createMockSupabase({
      transactions: [
        {
          amount: 15000,
          merchant_raw: "Покупка ОВДП",
          category_name: "Інвестиції",
          type: "investment",
          created_at: new Date().toISOString(),
          exclude_from_budget: true,
          tags: ["овдп", "капітал"],
          metadata: { comment: "Довга серія" },
        },
      ],
    });

    const res = await executeAiTool(
      AI_TOOL_NAMES.SEARCH_TRANSACTIONS,
      { type: "investment", tag: "#овдп" },
      mockDb
    );

    expect(res.totalAmountUah).toBe(15000);
    expect(res.count).toBe(1);
    const usedExcludeFilter = mockDb.recordedFilters.some(
      (f) => f.col === "exclude_from_budget"
    );
    expect(usedExcludeFilter).toBe(false);
  });

  it("runGeminiToolLoop виконує functionCall і повертає фінальну відповідь із usedTools", async () => {
    const generateContentMock = vi
      .fn()
      .mockResolvedValueOnce({
        functionCalls: [
          {
            name: AI_TOOL_NAMES.SIMULATE_PROJECTION,
            args: { months: 12, monthlyContributionUah: 0 },
          },
        ],
        candidates: [
          {
            content: {
              role: "model",
              parts: [
                {
                  functionCall: {
                    name: AI_TOOL_NAMES.SIMULATE_PROJECTION,
                    args: { months: 12, monthlyContributionUah: 0 },
                  },
                },
              ],
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        text: "За базовим сценарієм ваш капітал зросте за рахунок реінвестування купонів.",
        functionCalls: [],
      });

    const mockAi = {
      models: { generateContent: generateContentMock },
    } as never;

    const mockSupabase = {
      from: () => undefined as never,
    };

    const result = await runGeminiToolLoop({
      ai: mockAi,
      supabase: mockSupabase,
      candidateModels: ["gemini-3.6-flash"],
      systemInstruction: "Test system",
      initialContents: [
        { role: "user", parts: [{ text: "Прогноз капіталу на 12 міс." }] },
      ],
    });

    expect(result).not.toBeNull();
    expect(result?.text).toContain("базовим сценарієм");
    expect(result?.usedTools).toEqual(["Прогноз капіталу"]);
    expect(generateContentMock).toHaveBeenCalledTimes(2);
  });
});
