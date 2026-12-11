import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  classifyGeminiError,
  markModelFailure,
  markModelSuccess,
  isModelInCooldown,
  orderModelsByHealth,
  clearModelHealthRegistry,
} from "@/lib/gemini-health";
import { AI_TOOL_NAMES, runGeminiToolLoop } from "@/lib/ai-tools";

describe("Phase 3: Gemini Health Cooldown & Resilient Tool Runner", () => {
  beforeEach(() => {
    clearModelHealthRegistry();
  });

  it("коректно класифікує помилки 429 (quota), 503/timeout (transient) та 400 (invalid)", () => {
    expect(classifyGeminiError(new Error("429 RESOURCE_EXHAUSTED"))).toBe(
      "quota"
    );
    expect(
      classifyGeminiError(new Error("503 Service Unavailable: overloaded"))
    ).toBe("transient");
    expect(
      classifyGeminiError(new Error("TimeoutError: signal timed out"))
    ).toBe("transient");
    expect(classifyGeminiError(new Error("400 INVALID_ARGUMENT"))).toBe(
      "invalid"
    );
  });

  it("ставить модель на cooldown при 429/503, відсуває її в кінець каскаду та відновлює після TTL", () => {
    const t0 = 1_700_000_000_000;
    markModelFailure("gemini-3.6-flash", new Error("429 quota exceeded"), t0);

    expect(isModelInCooldown("gemini-3.6-flash", t0 + 1_000)).toBe(true);
    expect(
      orderModelsByHealth(
        ["gemini-3.6-flash", "gemini-4-hydrogen", "gemini-3.5-flash-lite"],
        t0 + 1_000
      )
    ).toEqual([
      "gemini-4-hydrogen",
      "gemini-3.5-flash-lite",
      "gemini-3.6-flash",
    ]);

    // Через > 5 хв cooldown автоматично знімається
    expect(isModelInCooldown("gemini-3.6-flash", t0 + 6 * 60 * 1000)).toBe(
      false
    );

    // markModelSuccess миттєво знімає cooldown
    markModelFailure("gemini-4-hydrogen", new Error("503 unavailable"), t0);
    expect(isModelInCooldown("gemini-4-hydrogen", t0 + 5_000)).toBe(true);
    markModelSuccess("gemini-4-hydrogen");
    expect(isModelInCooldown("gemini-4-hydrogen", t0 + 5_000)).toBe(false);
  });

  it("зберігає результати інструментів при cross-model fallback без передачі сирого thoughtSignature", async () => {
    const capturedConfigs: Array<{
      model: string;
      systemInstruction?: string;
    }> = [];

    const generateContentMock = vi.fn().mockImplementation(async (req) => {
      capturedConfigs.push({
        model: req.model,
        systemInstruction: req.config?.systemInstruction,
      });

      // Модель 1, Раунд 0: викликає інструмент із thoughtSignature
      if (req.model === "gemini-3.6-flash" && capturedConfigs.length === 1) {
        return {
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
                    thoughtSignature: "model1-secret-signature",
                  },
                ],
              },
            },
          ],
        };
      }

      // Модель 1, Раунд 1: падає з 503
      if (req.model === "gemini-3.6-flash") {
        throw new Error("503 Service Unavailable");
      }

      // Модель 2 (fallback): відповідає одразу з уже переданими даними інструментів
      return {
        text: "Портфель зросте стабільно за базовим сценарієм.",
        functionCalls: [],
      };
    });

    const mockAi = {
      models: { generateContent: generateContentMock },
    } as never;
    const mockSupabase = { from: () => undefined as never };

    const result = await runGeminiToolLoop({
      ai: mockAi,
      supabase: mockSupabase,
      candidateModels: ["gemini-3.6-flash", "gemini-3.5-flash-lite"],
      systemInstruction: "Base system prompt",
      initialContents: [{ role: "user", parts: [{ text: "Прогноз на рік" }] }],
    });

    expect(result).not.toBeNull();
    expect(result?.usedModel).toBe("gemini-3.5-flash-lite");
    expect(result?.modelFallbackOccurred).toBe(true);
    expect(result?.usedTools).toEqual(["Прогноз капіталу"]);
    expect(typeof result?.durationMs).toBe("number");

    // Перевіряємо, що модель 2 отримала зібрані дані в systemInstruction, а не сирий thoughtSignature
    const model2Call = capturedConfigs.find(
      (c) => c.model === "gemini-3.5-flash-lite"
    );
    expect(model2Call?.systemInstruction).toContain(
      "УЖЕ ЗІБРАНІ ДАНІ З ІНСТРУМЕНТІВ БД"
    );
  });

  it("підтримує enableTools=false (ізоляція Demo Mode від БД-інструментів)", async () => {
    const generateContentMock = vi.fn().mockResolvedValueOnce({
      text: "Демо-відповідь без доступу до БД.",
      functionCalls: [],
    });

    const mockAi = {
      models: { generateContent: generateContentMock },
    } as never;
    const mockSupabase = { from: () => undefined as never };

    const result = await runGeminiToolLoop({
      ai: mockAi,
      supabase: mockSupabase,
      candidateModels: ["gemini-3.6-flash"],
      systemInstruction: "Demo prompt",
      initialContents: [{ role: "user", parts: [{ text: "Привіт" }] }],
      enableTools: false,
    });

    expect(result?.text).toContain("Демо-відповідь");
    const callArg = generateContentMock.mock.calls[0][0];
    expect(callArg.config.tools).toBeUndefined();
  });
});
