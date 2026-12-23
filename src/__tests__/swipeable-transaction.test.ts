import { describe, it, expect, vi, beforeEach } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/lib/haptics", () => ({
  triggerHaptic: vi.fn(),
}));

import {
  SwipeableTransactionCard,
  SWIPE_THRESHOLD,
  MAX_RUBBER_BAND,
  calculateRubberBandOffset,
  detectSwipeIntent,
} from "@/components/dashboard/SwipeableTransactionCard";
import { Transaction } from "@/types/finance";

function makeTransaction(overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: 101,
    amount: 190,
    currency: "UAH",
    type: "expense",
    source: "monobank",
    merchant_raw: "Doner Kebab",
    category_name: "Кафе та ресторани",
    exclude_from_budget: false,
    created_at: "2026-12-21T15:02:00.000Z",
    tags: [],
    metadata: {},
    ...overrides,
  };
}

describe("SwipeableTransactionCard Physics & Render", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("Чиста фізика свайпу та rubber-band", () => {
    it("не застосовує демпфування до SWIPE_THRESHOLD і обмежує зміщення MAX_RUBBER_BAND", () => {
      expect(calculateRubberBandOffset(40)).toBe(40);
      expect(calculateRubberBandOffset(-SWIPE_THRESHOLD)).toBe(
        -SWIPE_THRESHOLD
      );

      const dampedRight = calculateRubberBandOffset(250);
      expect(dampedRight).toBeGreaterThan(SWIPE_THRESHOLD);
      expect(dampedRight).toBeLessThanOrEqual(MAX_RUBBER_BAND);

      const extremeLeft = calculateRubberBandOffset(-2000);
      expect(extremeLeft).toBe(-MAX_RUBBER_BAND);
    });

    it("розрізняє горизонтальний свайп та вертикальний скрол лише після 8px порогу", () => {
      expect(detectSwipeIntent(5, 4)).toBeNull();
      expect(detectSwipeIntent(22, 6)).toBe("horizontal");
      expect(detectSwipeIntent(-30, 8)).toBe("horizontal");
      expect(detectSwipeIntent(4, 24)).toBe("vertical");
      expect(detectSwipeIntent(9, -15)).toBe("vertical");
    });
  });

  describe("Реальний HTML-рендер SwipeableTransactionCard", () => {
    it("рендерить витрату без вкладених <button> усередині overlay-кнопки та з окремими #tag кнопками", () => {
      const html = renderToStaticMarkup(
        React.createElement(SwipeableTransactionCard, {
          transaction: makeTransaction({
            tags: ["киця", "подарунок"],
            metadata: {
              comment: "Перший лежак",
              receipt: {
                storagePath: "receipts/101.pdf",
                fileName: "101.pdf",
                fileSize: 2048,
                mimeType: "application/pdf",
              },
            },
          }),
          onSelect: vi.fn(),
          onDelete: vi.fn(),
          onOpenTagProject: vi.fn(),
        })
      );

      expect(html).toContain("Doner Kebab");
      expect(html).toContain("Кафе та ресторани");
      expect(html).toContain("-190.00 ₴");
      expect(html).toContain('aria-label="Відкрити операцію: Doner Kebab"');
      expect(html).toContain("#киця");
      expect(html).toContain("#подарунок");
      expect(html).toContain("Перший лежак");
      expect(html).toContain("Долучено оригінал чека / квитанції");

      // Перевірка семантичного HTML: overlay-кнопка самозакривається (></button>) до текстового блоку без вкладених <button>
      expect(html).toMatch(
        /<button[^>]*aria-label="Відкрити операцію: Doner Kebab"[^>]*><\/button>/
      );
      expect(html).toContain("pointer-events-auto relative z-20");
    });

    it("показує зелений + для інвестиційного доходу та бейджі Форс-мажор і Амортизації", () => {
      const incomeHtml = renderToStaticMarkup(
        React.createElement(SwipeableTransactionCard, {
          transaction: makeTransaction({
            id: 202,
            type: "investment",
            amount: 5000,
            merchant_raw: "Дивіденди Inzhur REIT",
            category_name: "Інвестиційний дохід",
            metadata: { sub_type: "dividend" },
          }),
          onSelect: vi.fn(),
        })
      );
      expect(incomeHtml).toContain("+5000.00 ₴");
      expect(incomeHtml).toContain("text-emerald-400");

      const emergencyHtml = renderToStaticMarkup(
        React.createElement(SwipeableTransactionCard, {
          transaction: makeTransaction({
            id: 303,
            amount: 2400,
            tags: ["форсмажор", "ремонт"],
            metadata: { is_emergency: true },
          }),
          onSelect: vi.fn(),
        })
      );
      expect(emergencyHtml).toContain("🛡️ Форс-мажор");
      expect(emergencyHtml).not.toContain("#форсмажор");
      expect(emergencyHtml).toContain("#ремонт");

      const amortHtml = renderToStaticMarkup(
        React.createElement(SwipeableTransactionCard, {
          transaction: makeTransaction({
            id: 404,
            amount: 6000,
            metadata: {
              amortization: { months: 6, monthly_amount: 1000 },
              receipt_items: [
                { name: "Item A", amount: 3000 },
                { name: "Item B", amount: 3000 },
              ],
            },
          }),
          onSelect: vi.fn(),
        })
      );
      expect(amortHtml).toContain("6 міс");
      expect(amortHtml).toContain("1000.00 ₴/міс");
      expect(amortHtml).toContain("Split");
    });
  });
});
