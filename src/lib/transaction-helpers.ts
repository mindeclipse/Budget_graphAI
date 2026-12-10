import { Transaction } from "@/types/finance";

/**
 * Єдина евристика визначення інвестиційного доходу (купони ОВДП, дивіденди Inzhur, кешбек).
 * Усуває дублювання між SwipeableTransactionCard та CapitalHistoryItemRow.
 */
export function isInvestmentIncomeTransaction(t: Transaction): boolean {
  if (t.type !== "investment") return false;
  const metaSub = t.metadata?.sub_type;
  if (
    metaSub === "dividend" ||
    metaSub === "coupon" ||
    metaSub === "cashback" ||
    metaSub === "income"
  ) {
    return true;
  }
  const m = (t.merchant_raw || "").toLowerCase();
  return (
    m.includes("дивіденд") ||
    m.includes("купон") ||
    m.includes("виплата") ||
    m.includes("відсотк") ||
    m.includes("дохід") ||
    m.includes("кешбек") ||
    m.includes("погашення")
  );
}

export function formatFileSize(bytes?: number): string {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}
