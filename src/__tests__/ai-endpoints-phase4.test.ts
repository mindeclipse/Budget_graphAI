import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { formatTelegramAiHtml } from "@/lib/financial-ai-assistant/html-formatter";

const mockLoadUnifiedContext = vi.fn();
const mockRunGeminiToolLoop = vi.fn();

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: () => ({ value: "valid-session-token" }),
  })),
}));

vi.mock("@/lib/session", () => ({
  verifySessionToken: vi.fn(async () => ({ valid: true })),
}));

vi.mock("@/lib/rate-limiter", () => ({
  checkAiRateLimit: vi.fn(() => ({ allowed: true, retryAfterSeconds: 0 })),
}));

vi.mock("@/lib/security", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/security")>();
  return {
    ...actual,
    getClientIp: () => "127.0.0.1",
  };
});

vi.mock("@/lib/gemini", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/gemini")>();
  return {
    ...actual,
    getGeminiClient: () => ({ models: { generateContent: vi.fn() } }),
  };
});

vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdmin: () => ({ from: vi.fn() }),
}));

vi.mock("@/lib/ai-context", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai-context")>();
  return {
    ...actual,
    loadUnifiedFinancialContext: (...args: unknown[]) =>
      mockLoadUnifiedContext(...args),
  };
});

vi.mock("@/lib/ai-tools", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai-tools")>();
  return {
    ...actual,
    runGeminiToolLoop: (...args: unknown[]) => mockRunGeminiToolLoop(...args),
  };
});

import { POST as chatPost } from "@/app/api/ai/chat/route";

describe("Phase 4: Unified AI Endpoints, Demo Isolation & Telegram Guard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("formatTelegramAiHtml обмежує довгі відповіді до <= 3950 символів без незакритих тегів", () => {
    const hugeMarkdown = Array.from(
      { length: 250 },
      (_, i) => `• **Актив ${i + 1}**: дохідність *15.5%* (\`ОВДП\`)`
    ).join("\n");

    const html = formatTelegramAiHtml(hugeMarkdown);
    expect(html.length).toBeLessThanOrEqual(3950);

    const openB = (html.match(/<b>/g) || []).length;
    const closeB = (html.match(/<\/b>/g) || []).length;
    const openI = (html.match(/<i>/g) || []).length;
    const closeI = (html.match(/<\/i>/g) || []).length;
    const openCode = (html.match(/<code>/g) || []).length;
    const closeCode = (html.match(/<\/code>/g) || []).length;

    expect(openB).toBe(closeB);
    expect(openI).toBe(closeI);
    expect(openCode).toBe(closeCode);
  });

  it("formatTelegramAiHtml не ламає формули з * (10 * 5 = 50), код зі зірочками та bullet-списки", () => {
    const input = [
      "* Перший пункт: 10 * 5 = 50 та 2 * 3 = 6",
      "Формула `a * b * c` залишається кодом, а *курсив* працює.",
    ].join("\n");

    const html = formatTelegramAiHtml(input);
    expect(html).toContain("• Перший пункт: 10 * 5 = 50 та 2 * 3 = 6");
    expect(html).toContain("<code>a * b * c</code>");
    expect(html).toContain("<i>курсив</i>");
  });

  it("/api/ai/chat у Demo Mode НЕ читає реальну БД Supabase і вимикає DB tools", async () => {
    mockRunGeminiToolLoop.mockResolvedValueOnce({
      text: "Демо-аналіз завершено.",
      usedModel: "gemini-3.6-flash",
      modelFallbackOccurred: false,
      usedTools: [],
      durationMs: 420,
    });

    const req = new NextRequest("http://localhost/api/ai/chat", {
      method: "POST",
      body: JSON.stringify({
        messages: [{ role: "user", content: "Який мій портфель?" }],
        financialContext: {
          isDemoMode: true,
          cycleName: "Демо-цикл",
          budgetLimit: 40000,
          totalSpent: 12000,
          remaining: 28000,
          safeDailySpend: 1000,
          daysRemaining: 28,
          topCategories: [{ name: "Продукти", amount: 5000, percentage: 42 }],
        },
      }),
    });

    const res = await chatPost(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.reply).toBe("Демо-аналіз завершено.");
    expect(json.durationMs).toBe(420);

    expect(mockLoadUnifiedContext).not.toHaveBeenCalled();
    expect(mockRunGeminiToolLoop).toHaveBeenCalledTimes(1);
    const loopArgs = mockRunGeminiToolLoop.mock.calls[0][0];
    expect(loopArgs.enableTools).toBe(false);
    expect(loopArgs.systemInstruction).toContain("РЕЖИМ ДЕМОНСТРАЦІЇ");
  });

  it("/api/ai/chat у Live Mode завантажує Unified Context і передає середньозважену дохідність у промпт", async () => {
    mockLoadUnifiedContext.mockResolvedValueOnce({
      generatedAtIso: "2026-12-11T10:00:00.000Z",
      kyivNowStr: "11 грудня 2026",
      rates: { USD: 44, EUR: 48, PLN: 11 },
      cycle: {
        id: "11111111-1111-1111-1111-111111111111",
        name: "Грудень",
        startDateIso: "2026-12-01",
        endDateIso: "2026-12-31",
        isActive: true,
        daysTotal: 30,
        daysPassed: 11,
        daysRemaining: 19,
      },
      budget: {
        totalBudgetLimit: 35000,
        unpaidRecurringTotal: 1000,
        variableBudget: 34000,
        totalSpent: 10000,
        remaining: 24000,
        discretionaryRemaining: 24000,
        spentPercent: 29.4,
        cycleIncomeUah: 0,
        cycleInvestedUah: 0,
      },
      pacing: {
        safeWeekdaySpend: 1200,
        safeWeekendSpend: 1500,
        flatDailySpend: 1263,
        todaySafeSpend: 1200,
        isTodayWeekend: false,
        statusLabel: "У нормі",
        advice: "Все добре",
        projectedSurplusUah: 2000,
        projectedDeficitUah: 0,
      },
      categories: [],
      capitalYield: {
        totalCapitalBaseUah: 394167,
        investmentsValueUah: 282998,
        savingsValueUah: 111169,
        goalsValueUah: 0,
        projectedAnnualProfitUah: 43843.02,
        projectedMonthlyProfitUah: 3653.59,
        weightedYieldPercent: 11.12,
        investmentsOnlyYieldPercent: 15.49,
        investmentsCount: 5,
        savingsCount: 4,
        goalsCount: 0,
      },
      wealthSnapshot: null,
      investments: [],
      archivedInvestmentsCount: 0,
      savingsGoals: [],
      roundup: { monthAmountUah: 0, totalAmountUah: 0 },
      wishlist: {
        coolingCount: 0,
        readyCount: 0,
        pendingAmountUah: 0,
        savedCount: 0,
        savedAmountUah: 0,
      },
      costPerUse: {
        trackedCount: 0,
        totalInvestedUah: 0,
        totalMoneySavedUah: 0,
      },
      upcomingSubscriptions: [],
      upcomingCapitalEvents: [],
      recentTransactions: [],
      topPurchases: [],
      aiMemories: [],
    });

    mockRunGeminiToolLoop.mockResolvedValueOnce({
      text: "Ваша середньозважена дохідність 11,12% (лише інвестиції 15,49%).",
      usedModel: "gemini-3.6-flash",
      modelFallbackOccurred: false,
      usedTools: [],
      durationMs: 1850,
    });

    const req = new NextRequest("http://localhost/api/ai/chat", {
      method: "POST",
      body: JSON.stringify({
        messages: [
          { role: "user", content: "Чи гарна середньозважена дохідність?" },
        ],
        financialContext: {
          cycleId: "11111111-1111-1111-1111-111111111111",
        },
      }),
    });

    const res = await chatPost(req);
    expect(res.status).toBe(200);
    expect(mockLoadUnifiedContext).toHaveBeenCalledTimes(1);

    const loopArgs = mockRunGeminiToolLoop.mock.calls[0][0];
    expect(loopArgs.enableTools).toBe(true);
    expect(loopArgs.systemInstruction).toContain("11,12%");
    expect(loopArgs.systemInstruction).toContain("15,49%");
    expect(loopArgs.systemInstruction).toContain("43");
  });
});
