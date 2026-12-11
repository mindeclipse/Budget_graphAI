import {
  ExchangeRates,
  PortfolioYieldMetricsResult,
} from "@/lib/portfolio-analytics";
import { WealthSnapshotSummary } from "@/lib/wealth-snapshot";
import { AiMemoryRecord } from "@/lib/ai-memory";

export type UnifiedPromptMode = "chat" | "telegram" | "analyze";

export interface UnifiedContextLoadOptions {
  /** Опціональний UUID конкретного циклу (якщо користувач дивиться не активний цикл). */
  cycleId?: string | null;
  /** Дата/час для детермінованих розрахунків та тестів. */
  now?: Date;
  /** Скільки останніх транзакцій включити в компактний зріз (за замовчуванням 15). */
  recentTransactionsLimit?: number;
}

export interface UnifiedCategoryRow {
  name: string;
  spentUah: number;
  count: number;
  percentOfSpent: number;
  monthlyLimitUah: number | null;
  limitUsedPercent: number | null;
  isOverLimit: boolean;
}

export interface UnifiedInvestmentSummary {
  id: number;
  name: string;
  assetType: string;
  currentValue: number;
  investedAmount: number;
  currency: string;
  currentValueUah: number;
  yieldPercent: number;
  expectedAnnualProfitUah: number;
  maturityDate: string | null;
}

export interface UnifiedSavingsGoalSummary {
  id: number;
  name: string;
  currentAmount: number;
  targetAmount: number | null;
  currency: string;
  currentAmountUah: number;
  targetAmountUah: number | null;
  targetDate: string | null;
  isPiggyBank: boolean;
  progressPercent: number | null;
}

export interface UnifiedUpcomingSubscription {
  title: string;
  amount: number;
  currency: string;
  amountUah: number;
  dayOfMonth: number;
  daysRemaining: number;
  status: string;
}

export interface UnifiedUpcomingEvent {
  dateIso: string;
  type: "ovdp_coupon" | "maturity" | "inzhur_dividend" | "calendar_event";
  title: string;
  amountUah: number | null;
}

export interface UnifiedRecentTransaction {
  date: string;
  merchant: string;
  amount: number;
  category: string;
  type: string;
  tags?: string[];
  comment?: string;
  isEmergency?: boolean;
  amortizationMonths?: number;
  amortizationMonthlyAmount?: number;
}

export interface UnifiedFinancialContext {
  generatedAtIso: string;
  kyivNowStr: string;
  rates: ExchangeRates;

  cycle: {
    id: string | null;
    name: string;
    startDateIso: string;
    endDateIso: string;
    isActive: boolean;
    daysTotal: number;
    daysPassed: number;
    daysRemaining: number;
  };

  budget: {
    totalBudgetLimit: number;
    unpaidRecurringTotal: number;
    variableBudget: number;
    totalSpent: number;
    /** Реальний залишок зі знаком (1-в-1 із карткою UI, може бути від'ємним при дефіциті). */
    remaining: number;
    /** Вільний залишок із моделі темпу (не менше 0). */
    discretionaryRemaining: number;
    spentPercent: number;
    cycleIncomeUah: number;
    cycleInvestedUah: number;
  };

  pacing: {
    safeWeekdaySpend: number;
    safeWeekendSpend: number;
    flatDailySpend: number;
    todaySafeSpend: number;
    isTodayWeekend: boolean;
    statusLabel: string;
    advice: string;
    projectedSurplusUah: number;
    projectedDeficitUah: number;
  };

  categories: UnifiedCategoryRow[];

  /** Метрики 1-в-1 із компонентом CapitalYieldMetrics.tsx */
  capitalYield: PortfolioYieldMetricsResult;
  wealthSnapshot: WealthSnapshotSummary | null;

  investments: UnifiedInvestmentSummary[];
  archivedInvestmentsCount: number;
  savingsGoals: UnifiedSavingsGoalSummary[];
  roundup: {
    monthAmountUah: number;
    totalAmountUah: number;
  };

  wishlist: {
    coolingCount: number;
    readyCount: number;
    pendingAmountUah: number;
    savedCount: number;
    savedAmountUah: number;
  };

  costPerUse: {
    trackedCount: number;
    totalInvestedUah: number;
    totalMoneySavedUah: number;
  };

  upcomingSubscriptions: UnifiedUpcomingSubscription[];
  upcomingCapitalEvents: UnifiedUpcomingEvent[];
  recentTransactions: UnifiedRecentTransaction[];
  topPurchases: Array<{
    date: string;
    merchant: string;
    category: string;
    amount: number;
  }>;

  aiMemories: AiMemoryRecord[];
}
