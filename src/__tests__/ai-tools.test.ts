import { describe, it, expect, vi } from "vitest";
import {
  simulateCapitalProjection,
  AI_TOOL_DECLARATIONS,
  AI_TOOL_NAMES,
  runGeminiToolLoop,
} from "@/lib/ai-tools";

describe("AI Function Calling Tools & Capital Projection (Stage 3)", () => {
  it("експортує 4 read-only декларації інструментів Gemini", () => {
    expect(AI_TOOL_DECLARATIONS).toHaveLength(4);
    const names = AI_TOOL_DECLARATIONS.map((d) => d.name);
    expect(names).toContain(AI_TOOL_NAMES.SEARCH_TRANSACTIONS);
    expect(names).toContain(AI_TOOL_NAMES.CYCLE_HISTORY_TREND);
    expect(names).toContain(AI_TOOL_NAMES.SIMULATE_PROJECTION);
    expect(names).toContain(AI_TOOL_NAMES.UPCOMING_CAPITAL_EVENTS);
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
    // За 12 міс. додано 180 000 ₴ + складний відсоток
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
      baseAnnualYieldPct: 15, // ~3250 ₴/міс пасивного доходу
      months: 6,
      monthlyContributionUah: -35000, // чистий відтік ~31 750 ₴/міс
    });

    expect(res.isStressTest).toBe(true);
    // 110 000 / 31 750 ≈ 3.46 -> кеш вичерпається на 4-му місяці
    expect(res.scenarios.base.monthsUntilSavingsDepleted).toBe(4);
    expect(res.scenarios.base.endSavingsUah).toBe(0);
    expect(res.scenarios.base.endInvestmentsUah).toBeGreaterThan(150000);
    expect(res.scenarios.base.monthsUntilTotalDepleted).toBeNull();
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
