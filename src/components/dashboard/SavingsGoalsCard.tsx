"use client";

import { useState, memo } from "react";
import dynamic from "next/dynamic";
import { PiggyBank, Plus } from "lucide-react";
import { SavingsGoal } from "@/types/finance";
import { useConfirm } from "@/components/ui/ConfirmDialog";

const SavingsDepositModal = dynamic(
  () =>
    import("@/components/dashboard/modals/SavingsDepositModal").then(
      (m) => m.SavingsDepositModal
    ),
  { ssr: false }
);
const SavingsGoalFormModal = dynamic(
  () =>
    import("@/components/dashboard/modals/SavingsGoalFormModal").then(
      (m) => m.SavingsGoalFormModal
    ),
  { ssr: false }
);
import {
  SavingsGoalsCardProps,
  CURRENCY_SYMBOLS,
  calculateSavingsMetrics,
  convertToUah,
  SavingsMetricsSummary,
  SavingsGoalsList,
} from "./savings-goals";

export { calculateSavingsMetrics, convertToUah, CURRENCY_SYMBOLS };
export type { SavingsMetrics, CurrencyTotalInfo } from "./savings-goals";

export const SavingsGoalsCard = memo(function SavingsGoalsCard({
  goals,
  monthlyBurnRate = 35000,
  runwayCyclesCount = 0,
  rates = { USD: 44.0, EUR: 48.0, PLN: 11.0 },
  onRefresh,
  onDepositOptimistic,
  onUpsertOptimistic,
  onDeleteOptimistic,
}: SavingsGoalsCardProps) {
  const confirm = useConfirm();
  const [goalToDeposit, setGoalToDeposit] = useState<SavingsGoal | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [goalToEdit, setGoalToEdit] = useState<SavingsGoal | null>(null);

  const metrics = calculateSavingsMetrics(goals, monthlyBurnRate, rates);

  const handleDeleteGoal = async (id: number) => {
    const ok = await confirm({
      title: "Видалити ціль заощаджень?",
      description: "Цю скарбничку буде видалено зі списку накопичень.",
      confirmLabel: "Видалити",
      variant: "danger",
    });
    if (!ok) return;
    onDeleteOptimistic?.(id);
    try {
      const res = await fetch(`/api/savings-goals?id=${id}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Помилка видалення");
      await onRefresh();
    } catch (err) {
      console.error(err);
      await onRefresh();
    }
  };

  const openCreateModal = () => {
    setGoalToEdit(null);
    setIsFormOpen(true);
  };

  const openEditModal = (goal: SavingsGoal) => {
    setGoalToEdit(goal);
    setIsFormOpen(true);
  };

  return (
    <div className="rounded-3xl border border-zinc-800/80 bg-zinc-900/50 p-4 shadow-xl backdrop-blur-md sm:p-5">
      {/* Заголовок */}
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-emerald-500/20 bg-emerald-500/10 text-emerald-400">
            <PiggyBank size={20} />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-white">Цілі заощаджень</h3>
            <p className="text-xs leading-snug text-zinc-400">
              Подушка безпеки та фінансові плани
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="flex shrink-0 items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold whitespace-nowrap text-emerald-400 transition-colors hover:bg-emerald-500/20"
        >
          <Plus size={14} />
          <span>Нова ціль</span>
        </button>
      </div>

      {/* Метрики картки */}
      <SavingsMetricsSummary
        metrics={metrics}
        monthlyBurnRate={monthlyBurnRate}
        runwayCyclesCount={runwayCyclesCount}
        rates={rates}
      />

      {/* Список цілей */}
      <SavingsGoalsList
        goals={goals}
        rates={rates}
        onDeposit={setGoalToDeposit}
        onEdit={openEditModal}
        onDelete={handleDeleteGoal}
      />

      {/* Модальні вікна (ліниве завантаження лише при відкритті) */}
      {goalToDeposit && (
        <SavingsDepositModal
          goal={goalToDeposit}
          onClose={() => setGoalToDeposit(null)}
          onRefresh={onRefresh}
          onDepositOptimistic={onDepositOptimistic}
        />
      )}

      {isFormOpen && (
        <SavingsGoalFormModal
          isOpen={isFormOpen}
          goal={goalToEdit}
          onClose={() => {
            setIsFormOpen(false);
            setGoalToEdit(null);
          }}
          onRefresh={onRefresh}
          onUpsertOptimistic={onUpsertOptimistic}
        />
      )}
    </div>
  );
});
