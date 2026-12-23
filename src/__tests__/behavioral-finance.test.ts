import { describe, it, expect, vi, afterEach } from "vitest";
import {
  wishlistItemSchema,
  wishlistResolveSchema,
  costPerUseSchema,
  costPerUseActionSchema,
} from "@/lib/validations";
import { calculateRemainingDays } from "@/components/dashboard/wishlist/types";
import { calculateItemCpuMetrics } from "@/components/dashboard/cost-per-use/types";
import { calculateBehavioralMetrics } from "@/lib/behavioral-metrics";

describe("Behavioral Finance & Psychology Unit Tests", () => {
  describe("Wishlist / Anti-Impulse Validations & Calculations", () => {
    it("валідує коректне нове бажання з таймером охолодження", () => {
      const valid = wishlistItemSchema.safeParse({
        title: "Навушники Sony WH-1000XM5",
        estimated_price: 14500,
        currency: "UAH",
        category_name: "Гаджети",
        cooling_days: 14,
        notes: "Побачив огляд, хочу для зосередженої роботи",
        url: "https://rozetka.com.ua/item123",
      });

      expect(valid.success).toBe(true);
      if (valid.success) {
        expect(valid.data.title).toBe("Навушники Sony WH-1000XM5");
        expect(valid.data.estimated_price).toBe(14500);
        expect(valid.data.cooling_days).toBe(14);
      }
    });

    it("відхиляє некоректну ціну або порожню назву", () => {
      const invalid = wishlistItemSchema.safeParse({
        title: "   ",
        estimated_price: -500,
        currency: "UAH",
      });
      expect(invalid.success).toBe(false);
    });

    it("валідує дію вирішення бажання (saved / purchased / extend)", () => {
      const resolveSaved = wishlistResolveSchema.safeParse({
        id: 42,
        action: "saved",
      });
      expect(resolveSaved.success).toBe(true);

      const resolveExtend = wishlistResolveSchema.safeParse({
        id: 42,
        action: "extend",
        extend_days: 7,
      });
      expect(resolveExtend.success).toBe(true);

      const invalidAction = wishlistResolveSchema.safeParse({
        id: 42,
        action: "unknown_action",
      });
      expect(invalidAction.success).toBe(false);
    });

    it("коректно рахує дні охолодження та прогрес через calculateRemainingDays", () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-09-10T10:00:00Z"));

      const cooling = calculateRemainingDays("2026-09-12T10:00:00Z", 7);
      expect(cooling.diffDays).toBe(2);
      expect(cooling.progressPercent).toBe(71);

      const ready = calculateRemainingDays("2026-09-09T10:00:00Z", 7);
      expect(ready.diffDays).toBe(0);
      expect(ready.progressPercent).toBe(100);
    });

    it("calculateBehavioralMetrics коректно агрегує вікна часу доби, вікенд та мікро-витрати", () => {
      const metrics = calculateBehavioralMetrics(
        [
          { amount: 120, created_at: "2026-12-23T07:30:00Z" },
          { amount: 1500, created_at: "2026-12-20T17:00:00Z" },
        ],
        {
          savedAmount: 16500,
          savedCount: 2,
          coolingAmount: 60000,
          coolingCount: 1,
        }
      );

      expect(metrics.totalExpense).toBe(1620);
      expect(metrics.timeProfile.morning.count).toBe(1);
      expect(metrics.timeProfile.evening.count).toBe(1);
      expect(metrics.dayProfile.weekend.amount).toBe(1500);
      expect(metrics.microTransactions.count).toBe(1);
      expect(metrics.wishlist.savedAmount).toBe(16500);
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("Cost-per-Use Validations & Economic Calculations", () => {
    it("валідує додавання речі в трекер окупності", () => {
      const valid = costPerUseSchema.safeParse({
        item_name: "Кавоварка DeLonghi Magnifica",
        category_name: "Кухня та дім",
        purchase_price: 18000,
        currency: "UAH",
        purchase_date: "2026-01-15",
        total_uses: 120,
        benchmark_cost_per_use: 70,
        target_cost_per_use: 50,
        notes: "Замінює щоденну каву з кав'ярні біля дому",
      });

      expect(valid.success).toBe(true);
      if (valid.success) {
        expect(valid.data.item_name).toBe("Кавоварка DeLonghi Magnifica");
        expect(valid.data.purchase_price).toBe(18000);
        expect(valid.data.benchmark_cost_per_use).toBe(70);
      }
    });

    it("валідує дію log_use (+1 використання)", () => {
      const validAction = costPerUseActionSchema.safeParse({
        id: 15,
        action: "log_use",
        increment: 1,
      });
      expect(validAction.success).toBe(true);
    });

    it("коректно рахує вартість за одне використання та економію ROI через calculateItemCpuMetrics", () => {
      const metrics = calculateItemCpuMetrics({
        id: 1,
        item_name: "Кавоварка DeLonghi Magnifica",
        category_name: "Кухня та дім",
        purchase_price: 18000,
        currency: "UAH",
        purchase_date: "2026-01-15",
        total_uses: 300,
        benchmark_cost_per_use: 70,
        created_at: "2026-01-15T00:00:00Z",
      });

      expect(metrics.currentCost).toBe(60);
      expect(metrics.moneySaved).toBe(3000);
      expect(metrics.roiPercent).toBe(117);
    });

    it("коректно захищає від ділення на нуль якщо total_uses = 0", () => {
      const metrics = calculateItemCpuMetrics({
        id: 2,
        item_name: "Інструмент",
        category_name: "Дім",
        purchase_price: 5000,
        currency: "UAH",
        purchase_date: "2026-09-01",
        total_uses: 0,
        created_at: "2026-09-01T00:00:00Z",
      });

      expect(metrics.uses).toBe(1);
      expect(metrics.currentCost).toBe(5000);
      expect(metrics.moneySaved).toBe(0);
    });
  });
});
