import {
  BudgetCycle,
  Transaction,
  InvestmentAsset,
  SavingsGoal,
} from "@/types/finance";
import { UpdateTransactionPayload } from "@/hooks/transaction-mutations";
import { toast } from "sonner";

interface UseDashboardOperationsProps {
  activeCycle?: BudgetCycle | null;
  updateActiveCycleLimitOptimistic: (newLimit: number) => void;
  invalidateCycles: () => void | Promise<unknown>;
  updateCategoryBudgetOptimistic: (categoryName: string, limit: number) => void;
  deleteCategoryBudgetOptimistic: (categoryName: string) => void;
  invalidateWealth: () => void | Promise<unknown>;
  invalidateTransactions: () => void | Promise<unknown>;
  selectedTx: Transaction | null;
  setSelectedTx: (tx: Transaction | null) => void;
  updateTransaction: (payload: UpdateTransactionPayload) => Promise<unknown>;
  deleteTransaction: (id: number) => Promise<unknown>;
  transactions: Transaction[];
  investments: InvestmentAsset[];
  savingsGoals: SavingsGoal[];
}

export function useDashboardOperations({
  activeCycle,
  updateActiveCycleLimitOptimistic,
  invalidateCycles,
  updateCategoryBudgetOptimistic,
  deleteCategoryBudgetOptimistic,
  invalidateWealth,
  invalidateTransactions,
  selectedTx,
  setSelectedTx,
  updateTransaction,
  deleteTransaction,
  transactions,
  investments,
  savingsGoals,
}: UseDashboardOperationsProps) {
  const handleSaveBudgetLimit = async (newLimit: number) => {
    if (!activeCycle?.id) return;
    updateActiveCycleLimitOptimistic(newLimit);
    try {
      const res = await fetch("/api/cycles", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cycleId: activeCycle.id, limit: newLimit }),
      });
      if (!res.ok) throw new Error("Не вдалося оновити ліміт на сервері");
    } catch (error) {
      console.error("Помилка збереження бюджету:", error);
      toast.error("Не вдалося оновити ліміт бюджету");
      await invalidateCycles();
    }
  };

  const handleUpdateCategory = async (
    txId: number,
    newCategory: string,
    cleanTitle?: string,
    saveAsRule?: boolean
  ) => {
    try {
      await updateTransaction({
        id: txId,
        category_name: newCategory,
        merchant_raw: selectedTx?.merchant_raw,
        clean_title: cleanTitle,
        save_as_rule: saveAsRule,
      });
      setSelectedTx(null);
    } catch (err) {
      console.error("Помилка оновлення категорії:", err);
      throw err;
    }
  };

  const handleDeleteTransaction = async (txId: number) => {
    setSelectedTx(null);
    try {
      await deleteTransaction(txId);
    } catch (err) {
      console.error("Помилка видалення транзакції:", err);
    }
  };

  const handleSaveCategoryBudget = async (
    categoryName: string,
    limit: number
  ) => {
    updateCategoryBudgetOptimistic(categoryName, limit);
    try {
      const res = await fetch("/api/category-budgets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category_name: categoryName,
          monthly_limit: limit,
        }),
      });
      if (!res.ok) {
        throw new Error("Не вдалося зберегти ліміт категорії");
      }
      await invalidateWealth();
    } catch (err) {
      console.error("Помилка збереження ліміту категорії:", err);
      toast.error("Не вдалося зберегти ліміт категорії");
      await invalidateWealth();
    }
  };

  const handleDeleteCategoryBudget = async (categoryName: string) => {
    deleteCategoryBudgetOptimistic(categoryName);
    try {
      const res = await fetch(
        `/api/category-budgets?category_name=${encodeURIComponent(categoryName)}`,
        { method: "DELETE" }
      );
      if (!res.ok) {
        throw new Error("Не вдалося видалити ліміт категорії");
      }
      await invalidateWealth();
    } catch (err) {
      console.error("Помилка видалення ліміту категорії:", err);
      toast.error("Не вдалося видалити ліміт категорії");
      await invalidateWealth();
    }
  };

  const handleExportExcel = async () => {
    try {
      const { exportFinancialDataToExcel } = await import("@/lib/export-excel");
      exportFinancialDataToExcel({
        transactions,
        investments,
        savingsGoals,
      });
    } catch (err) {
      console.error("Помилка експорту в Excel:", err);
    }
  };

  const handleRestoreSuccess = async () => {
    await Promise.all([
      invalidateCycles(),
      invalidateWealth(),
      invalidateTransactions(),
    ]);
  };

  const handleSplitSuccess = async () => {
    await Promise.all([invalidateWealth(), invalidateTransactions()]);
  };

  return {
    handleSaveBudgetLimit,
    handleUpdateCategory,
    handleDeleteTransaction,
    handleSaveCategoryBudget,
    handleDeleteCategoryBudget,
    handleExportExcel,
    handleRestoreSuccess,
    handleSplitSuccess,
  };
}
