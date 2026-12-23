import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, vi } from "vitest";
import {
  GEMINI_MODELS,
  GEMINI_FALLBACK_CHAIN,
  GEMINI_FAST_CHAIN,
  MODEL_FALLBACK_MAP,
  USER_INVESTMENT_POLICY_RULE,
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

  it("isolates client Gemini model constants from @google/genai and excludes hardcoded PII", () => {
    const repoRoot = process.cwd();
    const constantsSrc = fs.readFileSync(
      path.join(repoRoot, "src/constants/gemini-models.ts"),
      "utf8"
    );
    expect(constantsSrc).not.toContain("@google/genai");

    for (const relPath of [
      "src/hooks/useAiAdvisor.ts",
      "src/components/dashboard/AICard.tsx",
      "src/components/ai-drawer/ModelSelector.tsx",
    ]) {
      const clientSrc = fs.readFileSync(path.join(repoRoot, relPath), "utf8");
      expect(clientSrc).not.toContain('@/lib/gemini"');
      expect(clientSrc).toContain('@/constants/gemini-models"');
    }

    expect(USER_INVESTMENT_POLICY_RULE).not.toContain("~$117");
    const migrationSrc = fs.readFileSync(
      path.join(
        repoRoot,
        "supabase/migrations/20261211010000_ai_memory_and_feedback.sql"
      ),
      "utf8"
    );
    expect(migrationSrc).not.toMatch(/INSERT\s+INTO\s+public\.ai_memories/i);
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
    vi.stubEnv("NODE_ENV", "production");
    try {
      expect(
        getSafeErrorMessage(new Error("relation users does not exist"))
      ).toBe("Помилка обробки запиту");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
