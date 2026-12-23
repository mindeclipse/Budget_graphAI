import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  sealChallengeToken,
  verifySessionToken,
  createSessionToken,
  revokeSessionToken,
} from "@/lib/session";
import {
  getClientIp,
  sanitizeFormulaInjection,
  escapeLikePattern,
} from "@/lib/security";
import {
  transactionCreateSchema,
  transactionSplitSchema,
  wishlistResolveSchema,
  investmentAssetSchema,
  savingsGoalSchema,
  costPerUseActionSchema,
  financialEventCreateSchema,
} from "@/lib/validations";
import { cleanMerchantRaw, parseFlexibleNumber } from "@/lib/normalize";
import { calculateCapitalYieldMetrics } from "@/lib/portfolio-analytics";
import { validateTelegramSecret } from "@/app/api/webhooks/telegram/auth";
import { formatTelegramAiHtml } from "@/lib/financial-ai-assistant/html-formatter";
import {
  enqueueTransaction,
  syncOfflineQueue,
  getOfflineQueue,
  clearOfflineQueue,
} from "@/lib/offline-queue";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";

describe("Phase 0 Security & Reliability Regressions", () => {
  it("C-01: WebAuthn challenge token MUST NOT validate as a session token", async () => {
    const sealedChallenge = await sealChallengeToken(
      "public-challenge-123",
      [{ id: "cred-1", public_key: "pk-1", counter: 0 }],
      300
    );
    const res = await verifySessionToken(sealedChallenge);
    expect(res.valid).toBe(false);
  });

  it("H-03: Revoked session token is rejected immediately", async () => {
    const token = await createSessionToken("owner");
    expect((await verifySessionToken(token)).valid).toBe(true);
    await revokeSessionToken(token);
    expect((await verifySessionToken(token)).valid).toBe(false);
  });

  it("PWA Share Target: POST /share-target is not blocked by CSRF check on cross-site OS share", async () => {
    const req = new NextRequest("https://app.example/share-target", {
      method: "POST",
      headers: {
        "sec-fetch-site": "cross-site",
      },
    });
    const res = await proxy(req);
    expect(res.status).not.toBe(403);
  });

  it("H-03: Session signing in production fails closed without SESSION_SECRET/APP_API_SECRET even if APP_ACCESS_PIN is set", async () => {
    const origEnv = process.env.NODE_ENV;
    const origSession = process.env.SESSION_SECRET;
    const origApi = process.env.APP_API_SECRET;
    const origPin = process.env.APP_ACCESS_PIN;
    const mutableEnv = process.env as Record<string, string | undefined>;
    try {
      mutableEnv.NODE_ENV = "production";
      delete process.env.SESSION_SECRET;
      delete process.env.APP_API_SECRET;
      process.env.APP_ACCESS_PIN = "1234";
      await expect(createSessionToken("owner")).rejects.toThrow(
        "Critical Security Error"
      );
    } finally {
      mutableEnv.NODE_ENV = origEnv;
      if (origSession !== undefined) process.env.SESSION_SECRET = origSession;
      else delete process.env.SESSION_SECRET;
      if (origApi !== undefined) process.env.APP_API_SECRET = origApi;
      else delete process.env.APP_API_SECRET;
      if (origPin !== undefined) process.env.APP_ACCESS_PIN = origPin;
      else delete process.env.APP_ACCESS_PIN;
    }
  });

  it("C-03: validateTelegramSecret fails closed when TELEGRAM_WEBHOOK_SECRET is unset", () => {
    const prev = process.env.TELEGRAM_WEBHOOK_SECRET;
    try {
      delete process.env.TELEGRAM_WEBHOOK_SECRET;
      const req = new NextRequest("https://app.example/api/webhooks/telegram", {
        method: "POST",
      });
      expect(validateTelegramSecret(req)).toBe(false);
    } finally {
      if (prev !== undefined) process.env.TELEGRAM_WEBHOOK_SECRET = prev;
      else delete process.env.TELEGRAM_WEBHOOK_SECRET;
    }
  });

  it("H-01: getClientIp ignores spoofed leftmost X-Forwarded-For", () => {
    const headers = new Headers({
      "x-forwarded-for": "1.2.3.4, 198.51.100.77",
      "x-real-ip": "198.51.100.77",
    });
    expect(getClientIp(headers)).toBe("198.51.100.77");
  });

  it("H-05: escapeLikePattern escapes %, _, and backslash", () => {
    expect(escapeLikePattern("100% _test\\")).toBe("100\\% \\_test\\\\");
  });

  it("H-06: formatTelegramAiHtml escapes raw HTML / phishing links before Markdown conversion", () => {
    const html = formatTelegramAiHtml(
      '**Привіт** <a href="https://evil.tld">клік</a> <script>alert(1)</script>'
    );
    expect(html).toContain("<b>Привіт</b>");
    expect(html).not.toContain('<a href="https://evil.tld">');
    expect(html).not.toContain("<script>");
  });

  it("H-07: cleanMerchantRaw executes in linear time (<50ms) on adversarial whitespace input (no ReDoS)", () => {
    const t0 = performance.now();
    cleanMerchantRaw(" ".repeat(30_000) + "TERMINAL " + "0".repeat(30_000));
    expect(performance.now() - t0).toBeLessThan(50);
  });

  it("M-01: sanitizeFormulaInjection neutralizes pipe, newline, BOM, and leading-space formulas", () => {
    expect(sanitizeFormulaInjection("|calc")).toBe("'|calc");
    expect(sanitizeFormulaInjection("\n=1+1")).toBe("'=1+1");
    expect(sanitizeFormulaInjection("\uFEFF=SUM(A1)")).toBe("'=SUM(A1)");
    expect(sanitizeFormulaInjection(" =1+1")).toBe("'=1+1");
  });

  it("M-05: Zod schemas reject unbounded DoS payloads and invalid dates", () => {
    expect(
      wishlistResolveSchema.safeParse({
        id: 1,
        action: "extend",
        extend_days: 999_999_999,
      }).success
    ).toBe(false);

    expect(
      transactionSplitSchema.safeParse({
        parent_transaction_id: 1,
        items: Array.from({ length: 100 }, () => ({
          amount: 1,
          category_name: "Продукти",
        })),
      }).success
    ).toBe(false);

    expect(
      investmentAssetSchema.safeParse({
        asset_name: "ОВДП",
        asset_type: "bonds",
        invested_amount: 1000,
        current_value: 1050,
        maturity_date: "<script>alert(1)</script>",
      }).success
    ).toBe(false);

    expect(
      savingsGoalSchema.safeParse({
        name: "Goal",
        target_date: "not-a-date",
      }).success
    ).toBe(false);

    expect(
      costPerUseActionSchema.safeParse({
        id: 1,
        action: "log_use",
        increment: 1_000_000,
      }).success
    ).toBe(false);

    expect(
      financialEventCreateSchema.safeParse({
        title: "Test",
        event_date: "2026-12-25",
        notify_days_before: Array.from({ length: 20 }, () => 1),
      }).success
    ).toBe(false);

    const bigMeta: Record<string, string> = {};
    for (let i = 0; i < 200; i++) bigMeta[`k${i}`] = "x".repeat(200);
    expect(
      transactionCreateSchema.safeParse({
        amount: 100,
        merchant_raw: "Test",
        metadata: bigMeta,
      }).success
    ).toBe(false);
  });

  it("AUDIT-MATH-03: calculateCapitalYieldMetrics excludes archived investments", () => {
    const res = calculateCapitalYieldMetrics({
      investments: [
        {
          id: 1,
          asset_name: "Redeemed OVDP",
          asset_type: "bonds",
          invested_amount: 10000,
          current_value: 10000,
          yield_percent: 16,
          currency: "UAH",
          is_archived: true,
        } as unknown as Parameters<
          typeof calculateCapitalYieldMetrics
        >[0]["investments"][number],
      ],
      savingsGoals: [],
      rates: { USD: 42, EUR: 46, PLN: 11 },
    });
    expect(res.investmentsValueUah).toBe(0);
    expect(res.projectedAnnualProfitUah).toBe(0);
  });

  it("AUDIT-MATH-04: parseFlexibleNumber correctly parses US, EU, and UA number formats", () => {
    expect(parseFlexibleNumber("1,234.56")).toBeCloseTo(1234.56, 2);
    expect(parseFlexibleNumber("1.234,56")).toBeCloseTo(1234.56, 2);
    expect(parseFlexibleNumber("1 234,56 ₴")).toBeCloseTo(1234.56, 2);
    expect(parseFlexibleNumber("-500.25")).toBeCloseTo(-500.25, 2);
  });

  describe("AUDIT-BUG-02: Offline Queue preserves transactions on 401/403/429", () => {
    let mockStorage: Record<string, string> = {};

    beforeEach(() => {
      mockStorage = {};
      vi.stubGlobal("window", {
        dispatchEvent: vi.fn(),
      });
      vi.stubGlobal("localStorage", {
        getItem: vi.fn((k: string) => mockStorage[k] || null),
        setItem: vi.fn((k: string, v: string) => {
          mockStorage[k] = v;
        }),
        removeItem: vi.fn((k: string) => {
          delete mockStorage[k];
        }),
      });
      clearOfflineQueue();
    });

    it("does NOT delete queued transactions when server responds 401 Unauthorized", async () => {
      enqueueTransaction({
        amount: 150,
        merchant_raw: "Coffee",
        category_name: "Кафе та ресторани",
      });
      expect(getOfflineQueue().length).toBe(1);

      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({ ok: false, status: 401 })
      );

      const res = await syncOfflineQueue();
      expect(res.synced).toBe(0);
      expect(res.remaining).toBe(1);
      expect(getOfflineQueue().length).toBe(1);
    });
  });
});
