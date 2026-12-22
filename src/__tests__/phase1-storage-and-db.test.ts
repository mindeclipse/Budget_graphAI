import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { stripReceiptBase64 } from "@/lib/receipt-storage";
import { getRollingHabitBaselineIso } from "@/lib/cycle-utils";
import { Transaction } from "@/types/finance";

describe("Phase 1: Storage Offload, Rolling Baseline & SW Hardening", () => {
  it("stripReceiptBase64 removes base64 blob while preserving receipt metadata & hasContent", () => {
    const tx: Partial<Transaction> = {
      id: 42,
      amount: 500,
      merchant_raw: "Silpo",
      metadata: {
        note: "Groceries",
        receipt: {
          fileName: "check.pdf",
          fileSize: 2_500_000,
          mimeType: "application/pdf",
          base64: "JVBERi0xLjQKJ...".repeat(100),
        },
      },
    };

    const stripped = stripReceiptBase64(tx);
    expect(stripped.metadata?.receipt?.base64).toBeUndefined();
    expect(stripped.metadata?.receipt?.fileName).toBe("check.pdf");
    expect(stripped.metadata?.receipt?.fileSize).toBe(2_500_000);
    expect(stripped.metadata?.receipt?.hasContent).toBe(true);
    expect(stripped.metadata?.note).toBe("Groceries");
  });

  it("stripReceiptBase64 leaves transactions without receipt unchanged", () => {
    const tx = { id: 1, amount: 100, metadata: { comment: "ok" } };
    expect(stripReceiptBase64(tx)).toEqual(tx);
  });

  it("getRollingHabitBaselineIso bounds lookback to rolling 120d window and includes cycleStartDate", () => {
    const now = new Date("2027-06-15T12:00:00.000Z");
    const recentCycleStart = new Date("2027-06-01T00:00:00.000Z");
    const iso = getRollingHabitBaselineIso(recentCycleStart, now, 120);
    const diffDays =
      (now.getTime() - new Date(iso).getTime()) / (1000 * 60 * 60 * 24);
    expect(Math.round(diffDays)).toBe(120);

    const oldCycleStart = new Date("2026-12-01T00:00:00.000Z");
    expect(getRollingHabitBaselineIso(oldCycleStart, now, 120)).toBe(
      oldCycleStart.toISOString()
    );
  });

  it("public/sw.js enforces same-origin, eviction, unauthenticated root shell, share-target receipt filter, and CLEAR_DATA_CACHE", () => {
    const swPath = path.resolve(import.meta.dirname, "../../public/sw.js");
    const swCode = fs.readFileSync(swPath, "utf-8");
    expect(swCode).toContain('CACHE_VERSION = "v8"');
    expect(swCode).toContain("url.origin !== self.location.origin");
    expect(swCode).toContain("CLEAR_DATA_CACHE");
    expect(swCode).toContain("cacheUnauthenticatedRootShell");
    expect(swCode).toContain("isAllowedSharedReceiptFile");
    expect(swCode).toContain("trimCache");
    expect(swCode).not.toContain("/icons/icon-512.svg");
  });
});
