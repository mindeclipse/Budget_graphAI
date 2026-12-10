import { describe, it, expect } from "vitest";
import {
  GEMINI_MODELS,
  GEMINI_FALLBACK_CHAIN,
  GEMINI_FAST_CHAIN,
  MODEL_FALLBACK_MAP,
  getThinkingConfigForModel,
} from "@/lib/gemini";
import { getKyivDateString, getKyivMonthKey } from "@/lib/date-kyiv";
import { getAppUrl } from "@/lib/app-url";
import { getSafeErrorMessage } from "@/lib/api-auth";

describe("Phase 2: Gemini Models, ThinkingLevel & Shared API Helpers", () => {
  it("uses only current non-deprecated Free Tier Gemini models including Gemini 4 Hydrogen", () => {
    expect(GEMINI_MODELS.FAST).toBe("gemini-3.5-flash-lite");
    expect(GEMINI_MODELS.BALANCED).toBe("gemini-3.6-flash");
    expect(GEMINI_MODELS.REASONING).toBe("gemini-3.8-flash");
    expect(GEMINI_MODELS.NEXT_GEN).toBe("gemini-4-hydrogen");
    expect(GEMINI_FALLBACK_CHAIN).toContain("gemini-4-hydrogen");
    expect(GEMINI_FALLBACK_CHAIN).toContain("gemini-3.5-flash-lite");
    expect(GEMINI_FAST_CHAIN[0]).toBe("gemini-3.6-flash");
    expect(GEMINI_FAST_CHAIN[GEMINI_FAST_CHAIN.length - 1]).toBe(
      "gemini-3.5-flash-lite"
    );
    expect(MODEL_FALLBACK_MAP[GEMINI_MODELS.FAST]).not.toBe(GEMINI_MODELS.FAST);
  });

  it("returns valid thinkingLevel config for each model (never legacy thinkingBudget)", () => {
    expect(
      getThinkingConfigForModel("gemini-3.5-flash-lite").thinkingLevel
    ).toBe("MINIMAL");
    expect(getThinkingConfigForModel("gemini-3.6-flash").thinkingLevel).toBe(
      "LOW"
    );
    expect(getThinkingConfigForModel("gemini-3.8-flash").thinkingLevel).toBe(
      "LOW"
    );
    expect(getThinkingConfigForModel("gemini-4-hydrogen").thinkingLevel).toBe(
      "LOW"
    );
  });

  it("formats Kyiv dates and month keys accurately", () => {
    const d = new Date("2026-12-10T22:30:00.000Z"); // 00:30 Dec 11 in Europe/Kyiv (UTC+2)
    expect(getKyivDateString(d)).toBe("2026-12-11");
    expect(getKyivMonthKey(d)).toBe("2026-12");
  });

  it("getAppUrl strips trailing slash and respects APP_URL", () => {
    const prev = process.env.APP_URL;
    try {
      process.env.APP_URL = "https://finance.example.com///";
      expect(getAppUrl()).toBe("https://finance.example.com");
    } finally {
      if (prev !== undefined) process.env.APP_URL = prev;
      else delete process.env.APP_URL;
    }
  });

  it("getSafeErrorMessage masks raw errors in production", () => {
    const prev = process.env.NODE_ENV;
    try {
      (process.env as any).NODE_ENV = "production";
      expect(
        getSafeErrorMessage(new Error("relation users does not exist"))
      ).toBe("Помилка обробки запиту");
    } finally {
      (process.env as any).NODE_ENV = prev;
    }
  });
});
