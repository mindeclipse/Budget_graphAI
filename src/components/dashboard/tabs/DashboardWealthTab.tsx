"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { X } from "lucide-react";
import { CapitalYieldMetrics } from "@/components/dashboard/CapitalYieldMetrics";
import { SavingsGoalsCard } from "@/components/dashboard/SavingsGoalsCard";
import { InvestmentsCard } from "@/components/dashboard/InvestmentsCard";
import { WishlistCard } from "@/components/dashboard/WishlistCard";
import { CostPerUseCard } from "@/components/dashboard/CostPerUseCard";
import { AssetAllocationCard } from "@/components/dashboard/AssetAllocationCard";
import {
  InvestmentAsset,
  SavingsGoal,
  WishlistItem,
  CostPerUseItem,
  Transaction,
} from "@/types/finance";

import { ChartSkeleton } from "@/components/ui/ChartSkeleton";
import { ModalShell } from "@/components/ui/ModalShell";

const CapitalHistoryCard = dynamic(
  () =>
    import("@/components/dashboard/CapitalHistoryCard").then(
      (m) => m.CapitalHistoryCard
    ),
  {
    ssr: false,
    loading: () => <ChartSkeleton height="h-52 md:h-60" />,
  }
);

export interface DashboardWealthTabProps {
  investments: InvestmentAsset[];
  savingsGoals: SavingsGoal[];
  commercialRates: {
    USD: number;
    EUR: number;
    PLN: number;
  };
  runwayBurnRate: number;
  runwayCyclesCount: number;
  onRefreshWealth: () => void | Promise<void>;
  wishlistItems: WishlistItem[];
  wishlistSavedAmount: number;
  costPerUseItems: CostPerUseItem[];
  costPerUseSavedAmount: number;
  prefillCostPerUse: Partial<CostPerUseItem> | null;
  setPrefillCostPerUse: (item: Partial<CostPerUseItem> | null) => void;
  capitalTransactions: Transaction[];
  onSelectTransaction: (tx: Transaction) => void;
  onAddCapital: () => void;
  onOpenImportInvestment: () => void;
  onDepositSavingsGoalOptimistic?: (goalId: number, amount: number) => void;
  onUpsertSavingsGoalOptimistic?: (
    goal: Partial<SavingsGoal> & {
      name: string;
      current_amount: number;
      currency: string;
    }
  ) => void;
  onDeleteSavingsGoalOptimistic?: (goalId: number) => void;
  onUpsertInvestmentOptimistic?: (
    asset: Partial<InvestmentAsset> & {
      asset_name: string;
      current_value: number;
      invested_amount: number;
      currency: string;
      asset_type: InvestmentAsset["asset_type"];
    }
  ) => void;
  onDeleteInvestmentOptimistic?: (assetId: number) => void;
  onAddWishlistOptimistic?: (
    item: Partial<WishlistItem> & {
      title: string;
      estimated_price: number;
      currency: string;
      category_name: string;
      cooling_days: number;
    }
  ) => void;
  onResolveWishlistOptimistic?: (
    id: number,
    status: "saved" | "purchased"
  ) => void;
  onDeleteWishlistOptimistic?: (id: number) => void;
  onAddCostPerUseOptimistic?: (
    item: Partial<CostPerUseItem> & {
      item_name: string;
      purchase_price: number;
      currency: string;
      category_name: string;
      total_uses?: number;
      benchmark_cost_per_use?: number | null;
      target_cost_per_use?: number | null;
    }
  ) => void;
  onIncrementCostPerUseOptimistic?: (id: number) => void;
  onDeleteCostPerUseOptimistic?: (id: number) => void;
}

export function DashboardWealthTab({
  investments,
  savingsGoals,
  commercialRates,
  runwayBurnRate,
  runwayCyclesCount,
  onRefreshWealth,
  wishlistItems,
  wishlistSavedAmount,
  costPerUseItems,
  costPerUseSavedAmount,
  prefillCostPerUse,
  setPrefillCostPerUse,
  capitalTransactions,
  onSelectTransaction,
  onAddCapital,
  onOpenImportInvestment,
  onDepositSavingsGoalOptimistic,
  onUpsertSavingsGoalOptimistic,
  onDeleteSavingsGoalOptimistic,
  onUpsertInvestmentOptimistic,
  onDeleteInvestmentOptimistic,
  onAddWishlistOptimistic,
  onResolveWishlistOptimistic,
  onDeleteWishlistOptimistic,
  onAddCostPerUseOptimistic,
  onIncrementCostPerUseOptimistic,
  onDeleteCostPerUseOptimistic,
}: DashboardWealthTabProps) {
  const [isCostPerUseModalOpen, setIsCostPerUseModalOpen] = useState(false);

  return (
    <div className="space-y-6">
      {/* Зведена аналітика капіталу: Середньозважена доходність (%) та Прогноз річного прибутку (грн) */}
      <CapitalYieldMetrics
        investments={investments}
        savingsGoals={savingsGoals}
        rates={commercialRates}
      />

      {/* Ряд 1: Скарбнички та Інвестиційний портфель */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <SavingsGoalsCard
          goals={savingsGoals}
          monthlyBurnRate={runwayBurnRate}
          runwayCyclesCount={runwayCyclesCount}
          rates={commercialRates}
          onRefresh={onRefreshWealth}
          onDepositOptimistic={onDepositSavingsGoalOptimistic}
          onUpsertOptimistic={onUpsertSavingsGoalOptimistic}
          onDeleteOptimistic={onDeleteSavingsGoalOptimistic}
        />
        <InvestmentsCard
          investments={investments}
          rates={commercialRates}
          onRefresh={onRefreshWealth}
          onUpsertOptimistic={onUpsertInvestmentOptimistic}
          onDeleteOptimistic={onDeleteInvestmentOptimistic}
        />
      </div>

      {/* Ряд 2: Лист очікування (з трекером цін) та Алокація активів (Заміна Окупності) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <WishlistCard
          items={wishlistItems}
          savedAmount={wishlistSavedAmount}
          savingsGoals={savingsGoals}
          onRefresh={onRefreshWealth}
          onConvertToCostPerUse={(wish) => {
            setPrefillCostPerUse({
              item_name: wish.title,
              purchase_price: wish.estimated_price,
              currency: wish.currency,
              category_name: wish.category_name,
              notes: wish.notes || undefined,
              total_uses: 1,
              purchase_date: new Date().toISOString().split("T")[0],
            });
            setIsCostPerUseModalOpen(true);
          }}
          onAddOptimistic={onAddWishlistOptimistic}
          onResolveOptimistic={onResolveWishlistOptimistic}
          onDeleteOptimistic={onDeleteWishlistOptimistic}
        />
        <AssetAllocationCard
          investments={investments}
          savingsGoals={savingsGoals}
          rates={commercialRates}
          costPerUseItemCount={costPerUseItems.length}
          onOpenCostPerUse={() => setIsCostPerUseModalOpen(true)}
        />
      </div>

      {/* Ряд 3: Окрема історія операцій капіталу */}
      <CapitalHistoryCard
        transactions={capitalTransactions}
        onSelectTransaction={onSelectTransaction}
        onAddCapital={onAddCapital}
        onImportInzhur={onOpenImportInvestment}
      />

      {/* Модальне вікно для Окупності речей (Cost-per-Use) */}
      <ModalShell
        isOpen={Boolean(isCostPerUseModalOpen || prefillCostPerUse)}
        onClose={() => {
          setIsCostPerUseModalOpen(false);
          setPrefillCostPerUse(null);
        }}
        ariaLabel="Трекер окупності речей"
        containerClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
        panelClassName="relative z-10 max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-zinc-800 bg-zinc-900 p-2 shadow-2xl"
      >
        <div className="flex justify-end pt-2 pr-3">
          <button
            type="button"
            onClick={() => {
              setIsCostPerUseModalOpen(false);
              setPrefillCostPerUse(null);
            }}
            aria-label="Закрити"
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <CostPerUseCard
          items={costPerUseItems}
          totalMoneySaved={costPerUseSavedAmount}
          onRefresh={onRefreshWealth}
          prefillItem={prefillCostPerUse}
          onClearPrefill={() => setPrefillCostPerUse(null)}
          onAddOptimistic={onAddCostPerUseOptimistic}
          onIncrementOptimistic={onIncrementCostPerUseOptimistic}
          onDeleteOptimistic={onDeleteCostPerUseOptimistic}
        />
      </ModalShell>
    </div>
  );
}
