import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import {
  formatAiMemoriesForPrompt,
  formatDigestHistoryForPrompt,
  AiMemoryRecord,
  AiDigestHistoryRecord,
} from "@/lib/ai-memory";

const mockCheckAuthSession = vi.fn();
vi.mock("@/lib/api-auth", () => ({
  checkAuthSession: () => mockCheckAuthSession(),
  getSafeErrorMessage: (err: unknown) =>
    err instanceof Error ? err.message : "Internal error",
}));

vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdmin: () => ({
    from: vi.fn(),
  }),
}));

import { GET, POST } from "@/app/api/ai/memories/route";

describe("AI Memory & Digest Feedback Loop (Stage 2)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("formatAiMemoriesForPrompt формує структурований блок персональних правил", () => {
    const memories: AiMemoryRecord[] = [
      {
        id: 1,
        category: "lifestyle",
        content:
          "Головний пріоритет — збереження ліквідності та контроль Runway на 6 місяців.",
        source: "seed",
        is_active: true,
        created_at: "2026-12-11T00:00:00.000Z",
      },
      {
        id: 2,
        category: "investment",
        content: "Акції/ETF не в пріоритеті, фокус на ОВДП та Inzhur.",
        source: "seed",
        is_active: true,
        created_at: "2026-12-11T00:00:00.000Z",
      },
    ];

    const block = formatAiMemoriesForPrompt(memories);
    expect(block).toContain("ПЕРСОНАЛЬНА ПАМ'ЯТЬ ТА ПРАВИЛА КОРИСТУВАЧА");
    expect(block).toContain("[Спосіб життя]");
    expect(block).toContain("[Інвестиції]");
    expect(block).toContain("Runway");
  });

  it("formatAiMemoriesForPrompt повертає fallback при порожній пам'яті", () => {
    const block = formatAiMemoriesForPrompt([]);
    expect(block).toContain("ІНВЕСТИЦІЙНА ПОЛІТИКА КОРИСТУВАЧА");
  });

  it("formatDigestHistoryForPrompt включає оцінки 👍 та 👎 для адаптації Gemini", () => {
    const history: AiDigestHistoryRecord[] = [
      {
        id: 10,
        digest_type: "weekly",
        period_key: "weekly_digest_2026_W49",
        summary_text: "Витрати на продукти стабільні, подушка зросла.",
        feedback: "helpful",
        created_at: "2026-12-01T00:00:00.000Z",
      },
      {
        id: 9,
        digest_type: "weekly",
        period_key: "weekly_digest_2026_W48",
        summary_text: "Забагато кави ввечері.",
        feedback: "not_helpful",
        created_at: "2026-11-24T00:00:00.000Z",
      },
    ];

    const text = formatDigestHistoryForPrompt(history);
    expect(text).toContain("👍 Користувачу сподобалось");
    expect(text).toContain("👎 Користувачу НЕ зайшло");
    expect(text).toContain("НЕ повторюй дослівно старі тези");
  });

  it("GET /api/ai/memories повертає 401 Unauthorized без активної сесії", async () => {
    mockCheckAuthSession.mockResolvedValue(false);
    const res = await GET();
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("POST /api/ai/memories відхиляє занадто коротке правило (400)", async () => {
    mockCheckAuthSession.mockResolvedValue(true);
    const req = new NextRequest("http://localhost/api/ai/memories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category: "rule", content: "ab" }),
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
  });
});
