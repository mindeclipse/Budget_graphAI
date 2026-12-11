export interface CapitalProjectionInput {
  currentInvestmentsUah: number;
  currentSavingsUah: number;
  baseAnnualYieldPct: number;
  months: number;
  monthlyContributionUah: number;
  oneTimeChangeUah?: number;
  avgMonthlyBurnUah?: number;
}

export interface ProjectionScenarioResult {
  label: string;
  annualYieldPct: number;
  endNetWorthUah: number;
  endInvestmentsUah: number;
  endSavingsUah: number;
  endMonthlyPassiveIncomeUah: number;
  totalPassiveEarnedUah: number;
  monthsUntilSavingsDepleted: number | null;
  monthsUntilTotalDepleted: number | null;
}

export interface CapitalProjectionResult {
  months: number;
  startNetWorthUah: number;
  startInvestmentsUah: number;
  startSavingsUah: number;
  monthlyContributionUah: number;
  oneTimeChangeUah: number;
  isStressTest: boolean;
  scenarios: {
    conservative: ProjectionScenarioResult;
    base: ProjectionScenarioResult;
    optimistic: ProjectionScenarioResult;
  };
}

function runSingleScenario(
  label: string,
  annualYieldPct: number,
  params: {
    startInvestments: number;
    startSavings: number;
    months: number;
    monthlyContribution: number;
  }
): ProjectionScenarioResult {
  const safeYield = Math.max(0, Math.min(60, annualYieldPct));
  const monthlyRate = safeYield / 100 / 12;

  let inv = Math.max(0, params.startInvestments);
  let sav = Math.max(0, params.startSavings);
  let totalPassiveEarned = 0;
  let monthsUntilSavingsDepleted: number | null = null;
  let monthsUntilTotalDepleted: number | null = null;

  for (let m = 1; m <= params.months; m++) {
    const monthlyPassive = inv * monthlyRate;
    totalPassiveEarned += monthlyPassive;

    if (params.monthlyContribution >= 0) {
      // Режим накопичення: реінвестуємо пасивний дохід + щомісячне поповнення в активи
      inv += monthlyPassive + params.monthlyContribution;
    } else {
      // Режим стрес-тесту (життя з подушки): пасивний дохід частково перекриває витрати,
      // решта знімається спочатку з подушки (кешу), і лише при вичерпанні кешу — з інвестицій
      const netFlow = monthlyPassive + params.monthlyContribution; // може бути < 0 або >= 0
      if (netFlow >= 0) {
        sav += netFlow;
      } else {
        const deficit = Math.abs(netFlow);
        if (sav >= deficit) {
          sav -= deficit;
        } else {
          const remainder = deficit - sav;
          sav = 0;
          if (monthsUntilSavingsDepleted === null) {
            monthsUntilSavingsDepleted = m;
          }
          inv = Math.max(0, inv - remainder);
          if (inv === 0 && monthsUntilTotalDepleted === null) {
            monthsUntilTotalDepleted = m;
          }
        }
      }
    }
  }

  const endNetWorthUah = Math.round(inv + sav);
  const endMonthlyPassiveIncomeUah = Math.round(inv * monthlyRate);

  return {
    label,
    annualYieldPct: Math.round(safeYield * 10) / 10,
    endNetWorthUah,
    endInvestmentsUah: Math.round(inv),
    endSavingsUah: Math.round(sav),
    endMonthlyPassiveIncomeUah,
    totalPassiveEarnedUah: Math.round(totalPassiveEarned),
    monthsUntilSavingsDepleted,
    monthsUntilTotalDepleted,
  };
}

/**
 * Чистий детермінований симулятор капіталу на 1–60 місяців (3 сценарії).
 * Підтримує як накопичення (+monthlyContributionUah), так і стрес-тест життя з подушки (-monthlyContributionUah).
 */
export function simulateCapitalProjection(
  input: CapitalProjectionInput
): CapitalProjectionResult {
  const months = Math.max(1, Math.min(60, Math.round(input.months || 12)));
  const oneTimeChangeUah = Math.round(input.oneTimeChangeUah || 0);
  const startInvestmentsUah = Math.max(
    0,
    Math.round(input.currentInvestmentsUah + Math.max(0, oneTimeChangeUah))
  );
  const startSavingsUah = Math.max(
    0,
    Math.round(input.currentSavingsUah + Math.min(0, oneTimeChangeUah))
  );
  const startNetWorthUah = startInvestmentsUah + startSavingsUah;
  const baseYield = Math.max(0, Number(input.baseAnnualYieldPct) || 12);
  const monthlyContributionUah = Math.round(input.monthlyContributionUah || 0);

  const conservativeYield = Math.max(0, baseYield - 3);
  const optimisticYield = Math.min(45, baseYield + 2.5);

  return {
    months,
    startNetWorthUah,
    startInvestmentsUah,
    startSavingsUah,
    monthlyContributionUah,
    oneTimeChangeUah,
    isStressTest: monthlyContributionUah < 0,
    scenarios: {
      conservative: runSingleScenario("Обережний", conservativeYield, {
        startInvestments: startInvestmentsUah,
        startSavings: startSavingsUah,
        months,
        monthlyContribution: monthlyContributionUah,
      }),
      base: runSingleScenario("Базовий", baseYield, {
        startInvestments: startInvestmentsUah,
        startSavings: startSavingsUah,
        months,
        monthlyContribution: monthlyContributionUah,
      }),
      optimistic: runSingleScenario("Оптимістичний", optimisticYield, {
        startInvestments: startInvestmentsUah,
        startSavings: startSavingsUah,
        months,
        monthlyContribution: monthlyContributionUah,
      }),
    },
  };
}
