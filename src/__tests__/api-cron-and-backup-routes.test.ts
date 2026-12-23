import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const mockIsCronOrSessionAuthorized = vi.hoisted(() => vi.fn());
const mockGenerateFridayRadarAlert = vi.hoisted(() => vi.fn());
const mockGenerateMondayResetAlert = vi.hoisted(() => vi.fn());
const mockGenerateWeeklyDigest = vi.hoisted(() => vi.fn());
const mockGenerateCycleSummary = vi.hoisted(() => vi.fn());
const mockSendBackupToTelegram = vi.hoisted(() => vi.fn());
const mockActiveCycleMaybeSingle = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api-auth", () => ({
  isCronOrSessionAuthorized: mockIsCronOrSessionAuthorized,
  getSafeErrorMessage: (err: unknown) =>
    err instanceof Error ? err.message : "Unknown error",
}));

vi.mock("@/lib/pacing-alerts", () => ({
  generateFridayRadarAlert: mockGenerateFridayRadarAlert,
  generateMondayResetAlert: mockGenerateMondayResetAlert,
}));

vi.mock("@/lib/telegram-digest", () => ({
  generateWeeklyDigest: mockGenerateWeeklyDigest,
  generateCycleSummary: mockGenerateCycleSummary,
}));

vi.mock("@/lib/backup-service", () => ({
  sendBackupToTelegram: mockSendBackupToTelegram,
}));

vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdmin: () => ({
    from: (table: string) => {
      if (table === "budget_cycles") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: mockActiveCycleMaybeSingle,
            }),
          }),
        };
      }
      return { select: () => ({}) };
    },
  }),
}));

describe("Cron & Telegram Backup Routes Integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsCronOrSessionAuthorized.mockResolvedValue(true);
    mockGenerateFridayRadarAlert.mockResolvedValue({ sent: true });
    mockGenerateMondayResetAlert.mockResolvedValue({ sent: true });
    mockGenerateWeeklyDigest.mockResolvedValue({ sent: true });
    mockGenerateCycleSummary.mockResolvedValue({ sent: true });
    mockSendBackupToTelegram.mockResolvedValue({
      success: true,
      fileName: "budget-backup-2026-12-23.json",
    });
    mockActiveCycleMaybeSingle.mockResolvedValue({ data: null, error: null });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  describe("/api/cron/pacing-alerts", () => {
    it("повертає 401 без авторизації, а POST делегує в GET", async () => {
      const { GET, POST } = await import("@/app/api/cron/pacing-alerts/route");

      mockIsCronOrSessionAuthorized.mockResolvedValueOnce(false);
      const unauth = await GET(
        new NextRequest("http://localhost/api/cron/pacing-alerts")
      );
      expect(unauth.status).toBe(401);

      const fridayRes = await POST(
        new NextRequest(
          "http://localhost/api/cron/pacing-alerts?type=friday&force=true",
          {
            method: "POST",
          }
        )
      );
      expect(fridayRes.status).toBe(200);
      expect(mockGenerateFridayRadarAlert).toHaveBeenCalledWith({
        force: true,
      });
    });

    it("викликає автоматичні алерти у п'ятницю та понеділок за Києвом", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-25T10:00:00.000Z")); // П'ятниця

      const { GET } = await import("@/app/api/cron/pacing-alerts/route");
      const res = await GET(
        new NextRequest("http://localhost/api/cron/pacing-alerts")
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.executedActions).toEqual(["friday_radar_sent"]);
      expect(mockGenerateMondayResetAlert).not.toHaveBeenCalled();

      vi.setSystemTime(new Date("2026-12-28T07:00:00.000Z")); // Понеділок
      const resMon = await GET(
        new NextRequest("http://localhost/api/cron/pacing-alerts")
      );
      expect((await resMon.json()).executedActions).toEqual([
        "monday_reset_sent",
      ]);
    });
  });

  describe("/api/cron/digest", () => {
    it("повертає 401 без авторизації та обробляє ?type=weekly і ?type=cycle", async () => {
      const { GET } = await import("@/app/api/cron/digest/route");

      mockIsCronOrSessionAuthorized.mockResolvedValueOnce(false);
      const unauth = await GET(
        new NextRequest("http://localhost/api/cron/digest")
      );
      expect(unauth.status).toBe(401);

      const weekly = await GET(
        new NextRequest(
          "http://localhost/api/cron/digest?type=weekly&force=true"
        )
      );
      expect(weekly.status).toBe(200);
      expect(mockGenerateWeeklyDigest).toHaveBeenCalledWith({ force: true });

      const cycle = await GET(
        new NextRequest(
          "http://localhost/api/cron/digest?type=cycle&cycleId=c-12"
        )
      );
      expect(cycle.status).toBe(200);
      expect(mockGenerateCycleSummary).toHaveBeenCalledWith("c-12", {
        force: false,
      });
    });

    it("у плановому запуску відправляє weekly в неділю та cycle summary після end_date", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-27T17:00:00.000Z")); // Неділя 19:00 Київ
      mockActiveCycleMaybeSingle.mockResolvedValueOnce({
        data: {
          id: "cycle-dec",
          start_date: "2026-12-01T00:00:00.000Z",
          end_date: "2026-12-27T16:00:00.000Z",
          is_active: true,
        },
        error: null,
      });

      const { GET } = await import("@/app/api/cron/digest/route");
      const res = await GET(
        new NextRequest("http://localhost/api/cron/digest")
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.executedActions).toEqual([
        "weekly_digest_sent",
        "cycle_summary_sent_cycle-dec",
      ]);
    });
  });

  describe("/api/backup/telegram & /api/cron/recurring auth guards", () => {
    it("POST /api/backup/telegram перевіряє 401, успішну відправку та 429 cooldown", async () => {
      vi.resetModules();
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-23T12:00:00.000Z"));

      const { POST } = await import("@/app/api/backup/telegram/route");

      mockIsCronOrSessionAuthorized.mockResolvedValueOnce(false);
      const unauth = await POST(
        new NextRequest("http://localhost/api/backup/telegram", {
          method: "POST",
        })
      );
      expect(unauth.status).toBe(401);

      const okRes = await POST(
        new NextRequest("http://localhost/api/backup/telegram", {
          method: "POST",
        })
      );
      expect(okRes.status).toBe(200);
      expect((await okRes.json()).fileName).toBe(
        "budget-backup-2026-12-23.json"
      );

      const cooldownRes = await POST(
        new NextRequest("http://localhost/api/backup/telegram", {
          method: "POST",
        })
      );
      expect(cooldownRes.status).toBe(429);

      vi.advanceTimersByTime(31_000);
      mockSendBackupToTelegram.mockResolvedValueOnce({
        success: false,
        error: "Telegram API timeout",
      });
      const failRes = await POST(
        new NextRequest("http://localhost/api/backup/telegram", {
          method: "POST",
        })
      );
      expect(failRes.status).toBe(500);
    });

    it("GET /api/cron/recurring повертає 401 при невірному Bearer токені CRON_SECRET", async () => {
      vi.stubEnv("CRON_SECRET", "recurring-cron-secret");
      const { GET } = await import("@/app/api/cron/recurring/route");
      const res = await GET(
        new NextRequest("http://localhost/api/cron/recurring", {
          headers: { Authorization: "Bearer wrong-secret" },
        })
      );
      expect(res.status).toBe(401);
    });
  });
});
