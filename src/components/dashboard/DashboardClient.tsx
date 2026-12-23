"use client";

import { useState, useEffect, useMemo, Suspense, startTransition } from "react";
import dynamic from "next/dynamic";
import { useAuthSession } from "@/hooks/useAuthSession";
import { useFinanceQueries } from "@/hooks/finance-queries";
import { useBudgetMetrics } from "@/hooks/useBudgetMetrics";
import { useTransactionMutations } from "@/hooks/transaction-mutations";
import { useDashboardModals } from "@/hooks/useDashboardModals";
import { useAiAdvisor } from "@/hooks/useAiAdvisor";
import { useHistoryFilters } from "@/hooks/useHistoryFilters";
import { useCapitalTransactions } from "@/hooks/useCapitalTransactions";
import { useRecurringActions } from "@/hooks/useRecurringActions";
import { useCycleComparison } from "@/hooks/useCycleComparison";
import { useDashboardOperations } from "@/hooks/useDashboardOperations";
import { getKyivMonthKey } from "@/lib/date-kyiv";

import { PinAuthScreen } from "@/components/auth/PinAuthScreen";
import { OfflineBanner } from "@/components/dashboard/OfflineBanner";
import { PeriodNav } from "@/components/dashboard/PeriodNav";
import { BudgetSummaryHeader } from "@/components/dashboard/BudgetSummaryHeader";
import { BudgetLimitCard } from "@/components/dashboard/BudgetLimitCard";
import { DashboardModals } from "@/components/dashboard/DashboardModals";
import { MobileBottomBar } from "@/components/dashboard/MobileBottomBar";
import { QuickActionsListener } from "@/components/QuickActionsListener";
import { ShareTargetListener } from "@/components/ShareTargetListener";
import { TabNavigationHeader } from "@/components/dashboard/tabs/TabNavigationHeader";

import { DashboardOverviewTab } from "@/components/dashboard/tabs/DashboardOverviewTab";
import { ChartSkeleton } from "@/components/ui/ChartSkeleton";

const DashboardHistoryTab = dynamic(
  () =>
    import("@/components/dashboard/tabs/DashboardHistoryTab").then(
      (m) => m.DashboardHistoryTab
    ),
  { loading: () => <ChartSkeleton height="h-96" /> }
);

const DashboardWealthTab = dynamic(
  () =>
    import("@/components/dashboard/tabs/DashboardWealthTab").then(
      (m) => m.DashboardWealthTab
    ),
  { loading: () => <ChartSkeleton height="h-96" /> }
);

import {
  Transaction,
  SavingsGoal,
  InvestmentAsset,
  WishlistItem,
  CostPerUseItem,
} from "@/types/finance";
import type { getDemoData } from "@/lib/demo-data";
import {
  findCycleForMonth,
  calculateAveragePreviousCyclesSpend,
} from "@/lib/cycle-utils";

type DemoDataPayload = ReturnType<typeof getDemoData>;

export interface DashboardClientProps {
  initialAuthenticated?: boolean | null;
  initialDemoMode?: boolean;
}

export function DashboardClient({
  initialAuthenticated = null,
  initialDemoMode = false,
}: DashboardClientProps) {
  // 1. Автентифікація та сесія (з серверною гідратацією стану сесії)
  const {
    isAuthenticated,
    isVerifyingPin,
    isBiometricSupported,
    isOnline,
    pinInput,
    setPinInput,
    pinError,
    handleLogin,
    handleBiometricLogin,
    handleRegisterDevice,
    handleLogout,
  } = useAuthSession(initialAuthenticated);

  // 2. Завантаження кешованих даних
  const {
    transactions: rawTransactions,
    invalidateTransactions,
    investmentTransactions,
    invalidateInvestmentTransactions,
    recurring,
    invalidateRecurring,
    radar: radarData,
    isLoadingRadar,
    invalidateRadar,
    markRecurringPaidOptimistic,
    cycles,
    activeCycle,
    wealthData,
    invalidateCycles,
    invalidateWealth,
    updateActiveCycleLimitOptimistic,
    createCycleOptimistic,
    updateCategoryBudgetOptimistic,
    deleteCategoryBudgetOptimistic,
    depositSavingsGoalOptimistic,
    upsertSavingsGoalOptimistic,
    deleteSavingsGoalOptimistic,
    upsertInvestmentOptimistic,
    deleteInvestmentOptimistic,
    addWishlistOptimistic,
    resolveWishlistOptimistic,
    deleteWishlistOptimistic,
    addCostPerUseOptimistic,
    incrementCostPerUseOptimistic,
    deleteCostPerUseOptimistic,
    upsertRecurringOptimistic,
    deleteRecurringOptimistic,
  } = useFinanceQueries(isAuthenticated);

  // Демо-режим (ліниве завантаження масиву demo-data.ts лише при активації)
  const [isDemoMode, setIsDemoMode] = useState<boolean>(initialDemoMode);
  const [isDemoBannerDismissed, setIsDemoBannerDismissed] =
    useState<boolean>(false);
  const [demoData, setDemoData] = useState<DemoDataPayload | null>(null);

  useEffect(() => {
    if (!isDemoMode || demoData) return;
    let cancelled = false;
    import("@/lib/demo-data").then((m) => {
      if (!cancelled) {
        setDemoData(m.getDemoData());
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isDemoMode, demoData]);

  // Відфільтровуємо транзакції, виключені з бюджету
  const effectiveRawTransactions = useMemo(() => {
    if (isDemoMode && demoData) return demoData.transactions;
    return rawTransactions;
  }, [isDemoMode, demoData, rawTransactions]);

  const transactions = useMemo(() => {
    return effectiveRawTransactions.filter(
      (t: Transaction) => !t.exclude_from_budget
    );
  }, [effectiveRawTransactions]);

  const effectiveActiveCycle = useMemo(() => {
    if (isDemoMode && demoData) return demoData.activeCycle;
    return activeCycle;
  }, [isDemoMode, demoData, activeCycle]);

  const effectiveCycles = useMemo(() => {
    if (isDemoMode && demoData) return demoData.cycles;
    return cycles;
  }, [isDemoMode, demoData, cycles]);

  const effectiveRecurring = useMemo(() => {
    if (isDemoMode && demoData) return demoData.recurring;
    return recurring;
  }, [isDemoMode, demoData, recurring]);

  const effectiveRadarData = useMemo(() => {
    if (isDemoMode && demoData) return demoData.radarData;
    return radarData;
  }, [isDemoMode, demoData, radarData]);

  // 3. Стан вкладок і періодів
  const [activeTab, setActiveTab] = useState<"overview" | "wealth" | "history">(
    "overview"
  );
  const [selectedDate, setSelectedDate] = useState(() => {
    const [year, month] = getKyivMonthKey(new Date()).split("-").map(Number);
    return new Date(Date.UTC(year, month - 1, 15, 12, 0, 0));
  });

  // 4. Стан капіталу з TanStack Query
  const savingsGoals = useMemo<SavingsGoal[]>(() => {
    if (isDemoMode && demoData) return demoData.savingsGoals;
    return Array.isArray(wealthData?.goals) ? wealthData.goals : [];
  }, [isDemoMode, demoData, wealthData]);

  const investments = useMemo<InvestmentAsset[]>(() => {
    if (isDemoMode && demoData) return demoData.investments;
    return Array.isArray(wealthData?.investments) ? wealthData.investments : [];
  }, [isDemoMode, demoData, wealthData]);

  const categoryBudgets = useMemo<Record<string, number>>(() => {
    if (isDemoMode && demoData) return demoData.categoryBudgets;
    return wealthData?.categoryBudgets &&
      typeof wealthData.categoryBudgets === "object"
      ? wealthData.categoryBudgets
      : {};
  }, [isDemoMode, demoData, wealthData]);

  const commercialRates = useMemo<{
    USD: number;
    EUR: number;
    PLN: number;
  }>(() => {
    if (isDemoMode && demoData) return demoData.commercialRates;
    return (
      wealthData?.rates || {
        USD: 44.0,
        EUR: 48.0,
        PLN: 11.0,
      }
    );
  }, [isDemoMode, demoData, wealthData?.rates]);

  // Стан для Wishlist & Cost-per-Use
  const wishlistItems = useMemo<WishlistItem[]>(() => {
    if (isDemoMode && demoData) return demoData.wishlistItems;
    return wealthData?.wishlist?.items || [];
  }, [isDemoMode, demoData, wealthData?.wishlist?.items]);

  const wishlistSavedAmount = useMemo<number>(() => {
    if (isDemoMode && demoData) return demoData.wishlistSavedAmount;
    return wealthData?.wishlist?.metrics?.saved_amount ?? 0;
  }, [isDemoMode, demoData, wealthData?.wishlist?.metrics?.saved_amount]);

  const costPerUseItems = useMemo<CostPerUseItem[]>(() => {
    if (isDemoMode && demoData) return demoData.costPerUseItems;
    return wealthData?.costPerUse?.items || [];
  }, [isDemoMode, demoData, wealthData?.costPerUse?.items]);

  const costPerUseSavedAmount = useMemo<number>(() => {
    if (isDemoMode && demoData) return demoData.costPerUseSavedAmount;
    return wealthData?.costPerUse?.metrics?.total_money_saved ?? 0;
  }, [
    isDemoMode,
    demoData,
    wealthData?.costPerUse?.metrics?.total_money_saved,
  ]);

  // 5. Модальні вікна
  const {
    isCycleModalOpen,
    openCycleModal,
    closeCycleModal,
    isImportModalOpen,
    importModalType,
    importModalFile,
    openImportModal,
    closeImportModal,
    isCreateExpenseOpen,
    createTxInitialType,
    createTxInitialCategory,
    openCreateExpense,
    closeCreateExpense,
    isTrashOpen,
    openTrash,
    closeTrash,
    isMerchantRulesOpen,
    openMerchantRules,
    closeMerchantRules,
    isAiMemoryOpen,
    openAiMemory,
    closeAiMemory,
    isCalendarOpen,
    openCalendar,
    closeCalendar,
    isAiDrawerOpen,
    aiInitialPrompt,
    openAiDrawer,
    closeAiDrawer,
    selectedTx,
    setSelectedTx,
    splitTx,
    setSplitTx,
    selectedCategory,
    setSelectedCategory,
    selectedDay,
    setSelectedDay,
    selectedProjectTag,
    setSelectedProjectTag,
    isAddingRecurring,
    editingRecurring,
    openAddRecurring,
    openEditRecurring,
    closeRecurringModal,
    prefillCostPerUse,
    setPrefillCostPerUse,
  } = useDashboardModals();

  // 6. Оптимістичні мутації транзакцій
  const {
    updateTransactionAsync,
    createTransaction,
    deleteTransactionAsync,
    syncQueue,
    isSyncing,
  } = useTransactionMutations();

  // Цикл, що відповідає обраному місяцю (активний для поточного місяця або історичний з таблиці budget_cycles)
  const selectedCycle = useMemo(() => {
    return findCycleForMonth(
      effectiveCycles,
      effectiveActiveCycle,
      selectedDate
    );
  }, [effectiveCycles, effectiveActiveCycle, selectedDate]);

  // 7. Розрахунок аналітичних показників
  const {
    selectedMonthKey,
    monthLabel,
    monthTransactions,
    filteredTransactions,
    previousMonthTransactions,
    recurringTotal,
    totalSpent,
    budgetMetrics,
    categoryStats,
    dailyStats,
    effectiveLimit,
  } = useBudgetMetrics({
    transactions,
    recurring: effectiveRecurring,
    budgetLimit:
      selectedCycle?.budget_limit ||
      effectiveActiveCycle?.budget_limit ||
      35000,
    selectedDate,
    activeCycle: selectedCycle,
    usdRate: commercialRates.USD,
  });

  // Середній темп витрат по всіх попередніх циклах у БД для Запасу автономності (Runway)
  const historicalRunway = useMemo(() => {
    const serverRunway = !isDemoMode ? wealthData?.historicalRunway : null;
    if (
      serverRunway &&
      serverRunway.completedCyclesCount > 0 &&
      serverRunway.averageCycleSpend > 0
    ) {
      return {
        burnRate: serverRunway.averageCycleSpend,
        cyclesCount: serverRunway.completedCyclesCount,
      };
    }

    const clientRunway = calculateAveragePreviousCyclesSpend(
      effectiveCycles,
      transactions,
      effectiveActiveCycle
    );
    if (
      clientRunway.completedCyclesCount > 0 &&
      clientRunway.averageCycleSpend > 0
    ) {
      return {
        burnRate: clientRunway.averageCycleSpend,
        cyclesCount: clientRunway.completedCyclesCount,
      };
    }

    return {
      burnRate: effectiveLimit,
      cyclesCount: 0,
    };
  }, [
    isDemoMode,
    wealthData?.historicalRunway,
    effectiveCycles,
    transactions,
    effectiveActiveCycle,
    effectiveLimit,
  ]);

  // Фільтрація транзакцій за зарплатними циклами для MoM-порівняння
  const {
    cycleCurrentTransactions,
    cyclePreviousTransactions,
    cycleCurrentLabel,
    cyclePreviousLabel,
  } = useCycleComparison({
    cycles: effectiveCycles,
    activeCycle: selectedCycle,
    transactions,
    monthTransactions,
    previousMonthTransactions,
    monthLabel,
  });

  // 8. Бізнес-логіка операцій дашборду
  const {
    handleSaveBudgetLimit,
    handleUpdateCategory,
    handleDeleteTransaction,
    handleSaveCategoryBudget,
    handleDeleteCategoryBudget,
    handleExportExcel,
    handleRestoreSuccess,
    handleSplitSuccess,
  } = useDashboardOperations({
    activeCycle: selectedCycle || activeCycle,
    updateActiveCycleLimitOptimistic,
    invalidateCycles,
    updateCategoryBudgetOptimistic,
    deleteCategoryBudgetOptimistic,
    invalidateWealth,
    invalidateTransactions,
    selectedTx,
    setSelectedTx,
    updateTransaction: updateTransactionAsync,
    deleteTransaction: deleteTransactionAsync,
    transactions,
    investments,
    savingsGoals,
  });

  // 9. Виділені хуки бізнес-логіки
  const {
    aiAnalysis,
    isAiLoading,
    selectedAiModel,
    setSelectedAiModel,
    aiFinancialContext,
    handleRunAiAnalysis,
  } = useAiAdvisor({
    activeCycle: selectedCycle,
    effectiveLimit,
    recurringTotal,
    totalSpent,
    budgetMetrics,
    categoryStats,
    filteredTransactions,
    wishlistItems,
    wishlistSavedAmount,
    costPerUseItems,
    costPerUseSavedAmount,
    radarData: effectiveRadarData,
    isDemoMode,
    openAiDrawer,
  });

  const {
    searchQuery,
    setSearchQuery,
    activeTag,
    setActiveTag,
    availableTags,
    displayedTransactions,
  } = useHistoryFilters({
    filteredTransactions,
  });

  const capitalTransactions = useCapitalTransactions({
    investmentTransactions,
    rawTransactions,
  });

  const {
    handleSaveRecurring,
    handleDeleteRecurring,
    handleExecuteRecurring,
    handleAddDetectedFromRadar,
    handleDismissDetectedFromRadar,
  } = useRecurringActions({
    commercialRates,
    markRecurringPaidOptimistic,
    createTransaction,
    invalidateRecurring,
    invalidateRadar,
    openEditRecurring,
    closeRecurringModal,
    upsertRecurringOptimistic,
    deleteRecurringOptimistic,
  });

  // Форматування відображення витрат
  const [spentWhole, spentCents] = totalSpent
    .toLocaleString("uk-UA", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
    .split(",");

  const handlePrevMonth = () => {
    startTransition(() => {
      setSelectedDate((prev) => {
        const [y, m] = getKyivMonthKey(prev).split("-").map(Number);
        return new Date(Date.UTC(y, m - 2, 15, 12, 0, 0));
      });
    });
  };

  const handleNextMonth = () => {
    startTransition(() => {
      setSelectedDate((prev) => {
        const [y, m] = getKyivMonthKey(prev).split("-").map(Number);
        return new Date(Date.UTC(y, m, 15, 12, 0, 0));
      });
    });
  };

  const handleTabChange = (tab: "overview" | "history" | "wealth") => {
    startTransition(() => {
      setActiveTab(tab);
    });
  };

  // Екран автентифікації, якщо користувач не залогінений і не в демо-режимі
  if (!isAuthenticated && !isDemoMode) {
    return (
      <PinAuthScreen
        isLoading={isAuthenticated === null}
        pinInput={pinInput}
        onPinChange={setPinInput}
        pinError={pinError}
        isVerifyingPin={isVerifyingPin}
        onLogin={handleLogin}
        onBiometricLogin={handleBiometricLogin}
        isBiometricSupported={isBiometricSupported}
        isOnline={isOnline}
        onEnterDemoMode={() => setIsDemoMode(true)}
      />
    );
  }

  return (
    <main className="mx-auto min-h-screen max-w-screen-2xl px-4 pt-[calc(env(safe-area-inset-top)+1rem)] pb-[calc(5.5rem+env(safe-area-inset-bottom))] font-sans text-white antialiased sm:px-8 md:pt-10 md:pb-[calc(1.5rem+env(safe-area-inset-bottom))] lg:px-12">
      {/* Індикатор демо-режиму для ознайомлення */}
      {isDemoMode && !isDemoBannerDismissed && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-500/30 bg-sky-950/40 p-3.5 shadow-lg backdrop-blur-md">
          <div className="flex items-center gap-2 text-xs font-medium text-sky-200">
            <span className="flex h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-sky-400" />
            <span>
              ✨ <b>Демо-режим активний:</b> завантажено демонстраційні дані для
              ознайомлення з можливостями платформи (ваша база даних захищена й
              не змінюється).
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setIsDemoMode(false);
                if (
                  typeof window !== "undefined" &&
                  window.location.search.includes("demo=true")
                ) {
                  window.history.replaceState({}, "", window.location.pathname);
                }
              }}
              className="shrink-0 rounded-xl border border-sky-400/40 bg-sky-500/20 px-3 py-1.5 text-xs font-bold text-sky-300 transition-colors hover:bg-sky-500/30"
            >
              Вийти з демо
            </button>
            <button
              type="button"
              onClick={() => setIsDemoBannerDismissed(true)}
              title="Приховати банер"
              aria-label="Приховати банер"
              className="flex h-7 w-7 items-center justify-center rounded-xl border border-sky-400/30 bg-sky-500/10 text-xs font-bold text-sky-300 transition-colors hover:bg-sky-500/25 hover:text-white"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      <Suspense fallback={null}>
        <QuickActionsListener onAddExpense={openCreateExpense} />
        <ShareTargetListener
          onOpenReceipt={(file) => openImportModal("expense", file)}
          onOpenSharedText={(text) =>
            openAiDrawer(
              `Розпізнай витрату з цього тексту або посилання:\n${text}`
            )
          }
        />
      </Suspense>

      {/* Офлайн банер та черга несинхронізованих транзакцій */}
      <OfflineBanner onSync={syncQueue} isSyncing={isSyncing} />

      {/* 1. Компактний навігатор періодів */}
      <PeriodNav
        monthLabel={monthLabel}
        onPrevMonth={handlePrevMonth}
        onNextMonth={handleNextMonth}
      />

      {/* 2. Головна шапка підсумку витрат та меню */}
      <BudgetSummaryHeader
        spentWhole={spentWhole}
        spentCents={spentCents}
        recurringTotal={recurringTotal}
        transactionCount={filteredTransactions.length}
        onOpenNewCycle={openCycleModal}
        onOpenImport={() => openImportModal("expense")}
        onRegisterDevice={handleRegisterDevice}
        onLogout={handleLogout}
        onExportExcel={handleExportExcel}
        onRestoreSuccess={handleRestoreSuccess}
        onOpenTrash={openTrash}
        onOpenMerchantRules={openMerchantRules}
        onOpenAiMemory={!isDemoMode ? openAiMemory : undefined}
      />

      {/* 3. Картка місячного ліміту бюджету */}
      <BudgetLimitCard
        effectiveLimit={effectiveLimit}
        budgetMetrics={budgetMetrics}
        onSaveBudget={handleSaveBudgetLimit}
        onOpenCalendar={openCalendar}
      />

      {/* Навігація між вкладками для десктопу */}
      <TabNavigationHeader
        activeTab={activeTab}
        onTabChange={handleTabChange}
      />

      {/* Вкладка 1: Аналітика & Бюджет */}
      {activeTab === "overview" && (
        <DashboardOverviewTab
          dailyStats={dailyStats}
          onSelectDay={setSelectedDay}
          categoryStats={categoryStats}
          categoryBudgets={categoryBudgets}
          onSelectCategory={setSelectedCategory}
          onSaveCategoryBudget={handleSaveCategoryBudget}
          onDeleteCategoryBudget={handleDeleteCategoryBudget}
          recurring={effectiveRecurring}
          radarData={effectiveRadarData}
          isLoadingRadar={isLoadingRadar}
          onAddRecurring={openAddRecurring}
          onEditRecurring={openEditRecurring}
          onExecuteRecurring={handleExecuteRecurring}
          onAddDetectedFromRadar={handleAddDetectedFromRadar}
          onDismissDetectedFromRadar={handleDismissDetectedFromRadar}
          filteredTransactions={filteredTransactions}
          effectiveLimit={effectiveLimit}
          recurringTotal={recurringTotal}
          selectedMonthKey={selectedMonthKey}
          commercialRates={commercialRates}
          activeCycle={selectedCycle}
          cycleCurrentTransactions={cycleCurrentTransactions}
          cyclePreviousTransactions={cyclePreviousTransactions}
          cycleCurrentLabel={cycleCurrentLabel}
          cyclePreviousLabel={cyclePreviousLabel}
          aiAnalysis={aiAnalysis}
          isAiLoading={isAiLoading}
          budgetMetrics={budgetMetrics}
          selectedAiModel={selectedAiModel}
          onModelChange={(model) => {
            setSelectedAiModel(model);
            handleRunAiAnalysis(model, undefined, true);
          }}
          onRunAiAnalysis={handleRunAiAnalysis}
          isDemoMode={isDemoMode}
        />
      )}

      {/* Вкладка 2: Історія операцій */}
      {activeTab === "history" && (
        <DashboardHistoryTab
          filteredTransactions={filteredTransactions}
          displayedTransactions={displayedTransactions}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          availableTags={availableTags}
          activeTag={activeTag}
          onTagChange={setActiveTag}
          onOpenCreateExpense={openCreateExpense}
          onSelectTransaction={setSelectedTx}
          onDeleteTransaction={handleDeleteTransaction}
          onOpenSplitTransaction={(tx) => setSplitTx(tx)}
          onOpenTrash={openTrash}
          onOpenMerchantRules={openMerchantRules}
          onOpenTagProject={setSelectedProjectTag}
          periodLabel={selectedCycle?.name || monthLabel}
        />
      )}

      {/* Вкладка 3: Капітал & Цілі */}
      {activeTab === "wealth" && (
        <DashboardWealthTab
          investments={investments}
          savingsGoals={savingsGoals}
          commercialRates={commercialRates}
          runwayBurnRate={historicalRunway.burnRate}
          runwayCyclesCount={historicalRunway.cyclesCount}
          onRefreshWealth={invalidateWealth}
          wishlistItems={wishlistItems}
          wishlistSavedAmount={wishlistSavedAmount}
          costPerUseItems={costPerUseItems}
          costPerUseSavedAmount={costPerUseSavedAmount}
          prefillCostPerUse={prefillCostPerUse}
          setPrefillCostPerUse={setPrefillCostPerUse}
          capitalTransactions={capitalTransactions}
          onSelectTransaction={setSelectedTx}
          onAddCapital={() => openCreateExpense("income", "Інвестиції")}
          onOpenImportInvestment={() => openImportModal("investment")}
          onDepositSavingsGoalOptimistic={depositSavingsGoalOptimistic}
          onUpsertSavingsGoalOptimistic={upsertSavingsGoalOptimistic}
          onDeleteSavingsGoalOptimistic={deleteSavingsGoalOptimistic}
          onUpsertInvestmentOptimistic={upsertInvestmentOptimistic}
          onDeleteInvestmentOptimistic={deleteInvestmentOptimistic}
          onAddWishlistOptimistic={addWishlistOptimistic}
          onResolveWishlistOptimistic={resolveWishlistOptimistic}
          onDeleteWishlistOptimistic={deleteWishlistOptimistic}
          onAddCostPerUseOptimistic={addCostPerUseOptimistic}
          onIncrementCostPerUseOptimistic={incrementCostPerUseOptimistic}
          onDeleteCostPerUseOptimistic={deleteCostPerUseOptimistic}
        />
      )}

      {/* Глобальні модальні вікна та шторки */}
      <DashboardModals
        selectedCategory={selectedCategory}
        filteredTransactions={filteredTransactions}
        onCloseCategory={() => setSelectedCategory(null)}
        selectedDay={selectedDay}
        onCloseDay={() => setSelectedDay(null)}
        selectedProjectTag={selectedProjectTag}
        transactions={transactions}
        onCloseProjectTag={() => setSelectedProjectTag(null)}
        isCreateExpenseOpen={isCreateExpenseOpen}
        onCloseCreateExpense={closeCreateExpense}
        createTxInitialType={createTxInitialType}
        createTxInitialCategory={createTxInitialCategory}
        isAddingRecurring={isAddingRecurring}
        editingRecurring={editingRecurring}
        onCloseRecurring={closeRecurringModal}
        onSaveRecurring={handleSaveRecurring}
        onDeleteRecurring={handleDeleteRecurring}
        selectedTx={selectedTx}
        onCloseSelectedTx={() => setSelectedTx(null)}
        onUpdateCategory={handleUpdateCategory}
        onDeleteTransaction={handleDeleteTransaction}
        onOpenSplit={(tx) => setSplitTx(tx)}
        onOpenTagProject={setSelectedProjectTag}
        onReceiptUpdated={() => {
          invalidateTransactions();
          invalidateInvestmentTransactions();
        }}
        onUpdateTransaction={(payload) => updateTransactionAsync(payload)}
        splitTx={splitTx}
        onCloseSplit={() => setSplitTx(null)}
        onSplitSuccess={handleSplitSuccess}
        isCycleModalOpen={isCycleModalOpen}
        onCloseCycleModal={closeCycleModal}
        activeCycle={effectiveActiveCycle}
        effectiveLimit={effectiveLimit}
        onCycleStarted={invalidateCycles}
        onCreateCycleOptimistic={createCycleOptimistic}
        isAiDrawerOpen={isAiDrawerOpen}
        onCloseAiDrawer={closeAiDrawer}
        aiAnalysis={aiAnalysis}
        isAiLoading={isAiLoading}
        selectedAiModel={selectedAiModel}
        onAiModelChange={(model) => {
          setSelectedAiModel(model);
          handleRunAiAnalysis(model, undefined, true);
        }}
        onAiReanalyze={() =>
          handleRunAiAnalysis(selectedAiModel, undefined, true)
        }
        aiInitialPrompt={aiInitialPrompt}
        aiFinancialContext={aiFinancialContext}
        isImportModalOpen={isImportModalOpen}
        onCloseImportModal={closeImportModal}
        onImportSuccess={() => {
          closeImportModal();
          invalidateTransactions();
          invalidateInvestmentTransactions();
          invalidateWealth();
        }}
        investments={investments}
        importModalType={importModalType}
        importModalFile={importModalFile}
        onInvestmentsChange={invalidateWealth}
        isTrashOpen={isTrashOpen}
        onCloseTrash={closeTrash}
        isMerchantRulesOpen={isMerchantRulesOpen}
        onCloseMerchantRules={closeMerchantRules}
        isAiMemoryOpen={isAiMemoryOpen}
        onOpenAiMemory={!isDemoMode ? openAiMemory : undefined}
        onCloseAiMemory={closeAiMemory}
        isCalendarOpen={isCalendarOpen}
        onCloseCalendar={closeCalendar}
        daysRemaining={budgetMetrics.daysRemaining}
        onSelectTransaction={setSelectedTx}
      />

      {/* Ергономічна мобільна панель дій під великий палець */}
      <MobileBottomBar
        activeTab={activeTab}
        onTabChange={handleTabChange}
        onAddExpense={openCreateExpense}
        onOpenAi={() => openAiDrawer()}
      />
    </main>
  );
}
