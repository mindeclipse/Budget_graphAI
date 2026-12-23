export interface CpiTransaction {
  id?: number;
  amount: number;
  category_name: string;
  created_at: string;
  type?: string;
  exclude_from_budget?: boolean | null;
  deleted_at?: string | null;
}

export interface CpiCategoryStats {
  categoryKey: string;
  categoryName: string;
  icon: string;
  currentAvgCheck: number;
  previousAvgCheck: number;
  currentTxCount: number;
  previousTxCount: number;
  inflationRate: number | null; // percentage change (e.g. 5.2 for +5.2%)
}

export interface PersonalCpiReport {
  overallInflationRate: number | null;
  periodMode: "yoy" | "baseline" | "mom";
  periodLabel: string;
  previousPeriodLabel: string;
  basketStats: CpiCategoryStats[];
  totalCurrentBasketSpend: number;
  totalPreviousBasketSpend: number;
  totalCurrentTransactions: number;
  totalPreviousTransactions: number;
}

export interface CpiCategoryConfig {
  key: string;
  label: string;
  icon: string;
  matches: (categoryName: string) => boolean;
}

export const DEFAULT_STAPLE_CATEGORIES: CpiCategoryConfig[] = [
  {
    key: "groceries",
    label: "Супермаркети",
    icon: "shopping-cart",
    matches: (name: string) => {
      const lower = (name || "").toLowerCase().trim();
      return (
        lower === "продукти" ||
        lower === "супермаркети" ||
        lower.includes("продукт")
      );
    },
  },
  {
    key: "smoking",
    label: "Куріння",
    icon: "cigarette",
    matches: (name: string) => {
      const lower = (name || "").toLowerCase().trim();
      return (
        lower === "куріння" ||
        lower.includes("тютюн") ||
        lower.includes("сигарет") ||
        lower.includes("курін")
      );
    },
  },
  {
    key: "dining",
    label: "Кафе та ресторани",
    icon: "utensils",
    matches: (name: string) => {
      const lower = (name || "").toLowerCase().trim();
      return (
        lower === "кафе та ресторани" ||
        lower.includes("кафе") ||
        lower.includes("ресторан") ||
        lower.includes("кав'ярн") ||
        lower.includes("харчування") ||
        lower.includes("фастфуд")
      );
    },
  },
];

export interface CalculateCpiOptions {
  minAmount?: number; // Minimum transaction threshold (default: 0 UAH - all valid expenses)
  periodMode?: "yoy" | "baseline" | "mom";
  currentPeriodLabel?: string;
  previousPeriodLabel?: string;
  categories?: CpiCategoryConfig[];
}

/**
 * Розраховує Персональний індекс інфляції (Personal CPI) на основі реального середнього чека
 * у базових категоріях повсякденного попиту (індекс Ласпейреса з фіксованими вагами базового періоду
 * для уникнення парадоксу Сімпсона при зміні частоти покупок між категоріями).
 */
export function calculatePersonalCpi(
  currentTransactions: CpiTransaction[],
  previousTransactions: CpiTransaction[],
  options: CalculateCpiOptions = {}
): PersonalCpiReport {
  const minAmount = options.minAmount ?? 0;
  const periodMode = options.periodMode ?? "baseline";
  const periodLabel = options.currentPeriodLabel ?? "Поточний період";
  const previousPeriodLabel = options.previousPeriodLabel ?? "Базовий період";
  const categories = options.categories ?? DEFAULT_STAPLE_CATEGORIES;

  // Фільтруємо лише активні бюджетні витратні транзакції (без виключених/батьківських сплітів та видалених)
  const filterTxs = (txs: CpiTransaction[]) =>
    txs.filter((tx) => {
      if (tx.deleted_at) return false;
      if (tx.exclude_from_budget) return false;
      if (tx.type && tx.type !== "expense") return false;
      const amt = Number(tx.amount) || 0;
      return minAmount > 0 ? amt >= minAmount : amt > 0;
    });

  const validCurrent = filterTxs(currentTransactions);
  const validPrev = filterTxs(previousTransactions);

  let totalCurrBasketSum = 0;
  let totalCurrBasketCount = 0;
  let totalPrevBasketSum = 0;
  let totalPrevBasketCount = 0;
  let laspeyresWeightedCurrent = 0;
  let laspeyresBaseExpenditure = 0;

  const basketStats: CpiCategoryStats[] = categories.map((catConfig) => {
    // Поточні транзакції для даної категорії
    const currCatTxs = validCurrent.filter((tx) =>
      catConfig.matches(tx.category_name)
    );
    const currSum = currCatTxs.reduce(
      (sum, tx) => sum + (Number(tx.amount) || 0),
      0
    );
    const currCount = currCatTxs.length;
    const currAvg = currCount > 0 ? currSum / currCount : 0;

    // Попередні транзакції для даної категорії
    const prevCatTxs = validPrev.filter((tx) =>
      catConfig.matches(tx.category_name)
    );
    const prevSum = prevCatTxs.reduce(
      (sum, tx) => sum + (Number(tx.amount) || 0),
      0
    );
    const prevCount = prevCatTxs.length;
    const prevAvg = prevCount > 0 ? prevSum / prevCount : 0;

    // Агрегуємо в загальний кошик
    totalCurrBasketSum += currSum;
    totalCurrBasketCount += currCount;
    totalPrevBasketSum += prevSum;
    totalPrevBasketCount += prevCount;

    // Відсоткова зміна середнього чека та внесок у індекс Ласпейреса (фіксовані ваги базового періоду)
    let inflationRate: number | null = null;
    if (prevAvg > 0 && currAvg > 0) {
      inflationRate = Number(
        (((currAvg - prevAvg) / prevAvg) * 100).toFixed(1)
      );
      // I_L = sum(prevSum_i * (currAvg_i / prevAvg_i)) / sum(prevSum_i) - 1
      laspeyresWeightedCurrent += prevSum * (currAvg / prevAvg);
      laspeyresBaseExpenditure += prevSum;
    }

    return {
      categoryKey: catConfig.key,
      categoryName: catConfig.label,
      icon: catConfig.icon,
      currentAvgCheck: Math.round(currAvg),
      previousAvgCheck: Math.round(prevAvg),
      currentTxCount: currCount,
      previousTxCount: prevCount,
      inflationRate,
    };
  });

  // Загальний зважений індекс Ласпейреса (стійкий до парадоксу Сімпсона)
  let overallInflationRate: number | null = null;
  if (laspeyresBaseExpenditure > 0) {
    overallInflationRate = Number(
      (
        ((laspeyresWeightedCurrent - laspeyresBaseExpenditure) /
          laspeyresBaseExpenditure) *
        100
      ).toFixed(1)
    );
  }

  return {
    overallInflationRate,
    periodMode,
    periodLabel,
    previousPeriodLabel,
    basketStats,
    totalCurrentBasketSpend: Math.round(totalCurrBasketSum),
    totalPreviousBasketSpend: Math.round(totalPrevBasketSum),
    totalCurrentTransactions: totalCurrBasketCount,
    totalPreviousTransactions: totalPrevBasketCount,
  };
}
