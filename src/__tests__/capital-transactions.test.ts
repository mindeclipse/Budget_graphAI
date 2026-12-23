import { describe, it, expect } from "vitest";
import { Transaction } from "@/types/finance";
import { filterCapitalTransactions } from "@/hooks/useCapitalTransactions";

function makeTx(overrides: Partial<Transaction>): Transaction {
  return {
    id: 1,
    amount: 1000,
    currency: "UAH",
    type: "expense",
    source: "monobank",
    merchant_raw: "Test",
    category_name: "Інше",
    exclude_from_budget: false,
    created_at: "2026-09-10T10:00:00Z",
    ...overrides,
  };
}

describe("useCapitalTransactions: filterCapitalTransactions", () => {
  it("повертає всі незадалені investmentTransactions та відфільтровує deleted_at", () => {
    const investmentTxs: Transaction[] = [
      makeTx({
        id: 101,
        amount: 45000,
        type: "investment",
        source: "inzhur_statement",
        merchant_raw: "Поповнення брокерського рахунку Inzhur",
        category_name: "Інвестиції (Inzhur REIT)",
        created_at: "2026-08-01T12:00:00Z",
      }),
      makeTx({
        id: 102,
        amount: 500,
        type: "investment",
        source: "inzhur_statement",
        merchant_raw: "Видалена інвестиція",
        category_name: "Інвестиції",
        deleted_at: "2026-09-01T12:00:00Z",
        created_at: "2026-08-05T12:00:00Z",
      }),
    ];

    const result = filterCapitalTransactions(investmentTxs, []);
    expect(result.map((t) => t.id)).toEqual([101]);
  });

  it("дедуплікує банківський переказ на Inzhur, якщо у виписці Inzhur є поповнення в межах 3 днів на ту саму суму", () => {
    const investmentTxs: Transaction[] = [
      makeTx({
        id: 201,
        amount: 20000,
        type: "investment",
        source: "inzhur_statement",
        merchant_raw: "Поповнення брокерського рахунку",
        category_name: "Інвестиції (Inzhur)",
        created_at: "2026-09-15T10:00:00Z",
      }),
    ];

    const rawTxs: Transaction[] = [
      // Дублікат із банку Monobank (+1 день) — має відсіятись
      makeTx({
        id: 301,
        amount: 20000,
        type: "investment",
        source: "monobank",
        merchant_raw: "P2P Інжур Брокер",
        category_name: "Інвестиції",
        created_at: "2026-09-14T14:00:00Z",
      }),
      // Незалежне поповнення в інший день/суму — зберігається
      makeTx({
        id: 302,
        amount: 15000,
        type: "investment",
        source: "monobank",
        merchant_raw: "Поповнення Монобанка (ОВДП)",
        category_name: "Інвестиції",
        tags: ["овдп"],
        created_at: "2026-09-18T14:00:00Z",
      }),
      // Звичайна витрата — не має потрапити в Капітал
      makeTx({
        id: 303,
        amount: 350,
        type: "expense",
        source: "monobank",
        merchant_raw: "Сільпо",
        category_name: "Продукти",
        created_at: "2026-09-19T14:00:00Z",
      }),
    ];

    const result = filterCapitalTransactions(investmentTxs, rawTxs);
    expect(result.map((t) => t.id)).toEqual([302, 201]);
  });

  it("включає операції з категорії Заощадження або з тегами #капітал/#купон/#reit і сортує за датою спаданням", () => {
    const rawTxs: Transaction[] = [
      makeTx({
        id: 401,
        amount: 5000,
        type: "expense",
        category_name: "Заощадження на подушку",
        created_at: "2026-09-01T10:00:00Z",
      }),
      makeTx({
        id: 402,
        amount: 1200,
        type: "income",
        category_name: "Інше",
        tags: ["купон"],
        created_at: "2026-09-20T10:00:00Z",
      }),
    ];

    const result = filterCapitalTransactions([], rawTxs);
    expect(result.map((t) => t.id)).toEqual([402, 401]);
  });
});
