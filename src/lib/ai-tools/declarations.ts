import { FunctionDeclaration, Type } from "@google/genai";

export const AI_TOOL_NAMES = {
  SEARCH_TRANSACTIONS: "search_transactions_history",
  CYCLE_HISTORY_TREND: "get_cycle_history_trend",
  SIMULATE_PROJECTION: "simulate_capital_projection",
  UPCOMING_CAPITAL_EVENTS: "get_upcoming_capital_events",
} as const;

export const AI_TOOL_LABELS: Record<string, string> = {
  [AI_TOOL_NAMES.SEARCH_TRANSACTIONS]: "Пошук по історії",
  [AI_TOOL_NAMES.CYCLE_HISTORY_TREND]: "Історія циклів",
  [AI_TOOL_NAMES.SIMULATE_PROJECTION]: "Прогноз капіталу",
  [AI_TOOL_NAMES.UPCOMING_CAPITAL_EVENTS]: "Календар виплат",
};

export const AI_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: AI_TOOL_NAMES.SEARCH_TRANSACTIONS,
    description:
      "Шукає та агрегує витрати користувача по всій історії бази даних Supabase за будь-який період (місяці, рік, конкретний мерчант або категорія). Викликай, коли користувач питає про витрати за минулі місяці, рік або по конкретному мерчанту/категорії поза межами поточного циклу.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description:
            "Ключове слово для пошуку в назві мерчанта (напр. 'Сільпо', 'Uklon', 'аптека', 'кава'). Опціонально.",
        },
        category: {
          type: Type.STRING,
          description:
            "Точна або часткова назва категорії витрат (напр. 'Продукти', 'Транспорт', 'Здоров\\'я', 'Кафе та ресторани'). Опціонально.",
        },
        monthsBack: {
          type: Type.INTEGER,
          description:
            "За скільки останніх місяців шукати (від 1 до 36, за замовчуванням 6).",
        },
      },
    },
  },
  {
    name: AI_TOOL_NAMES.CYCLE_HISTORY_TREND,
    description:
      "Повертає історичну динаміку останніх зарплатних циклів (плановий ліміт, фактичні витрати, профіцит/дефіцит, інвестиції) та збережені знімки чистого капіталу (net_worth_snapshots). Викликай для порівняння циклів і трендів витрат/капіталу.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        limitCycles: {
          type: Type.INTEGER,
          description:
            "Кількість останніх циклів для аналізу (від 2 до 12, за замовчуванням 6).",
        },
      },
    },
  },
  {
    name: AI_TOOL_NAMES.SIMULATE_PROJECTION,
    description:
      "Моделює прогноз чистого капіталу, інвестицій, подушки безпеки та пасивного доходу на 6–36 місяців у 3 сценаріях (Обережний / Базовий / Оптимістичний) з урахуванням реального портфеля користувача. Підтримує стрес-тест життя з подушки (від'ємне значення monthlyContributionUah).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        months: {
          type: Type.INTEGER,
          description: "Горизонт прогнозу в місяцях (напр. 6, 12, 24 або 36).",
        },
        monthlyContributionUah: {
          type: Type.NUMBER,
          description:
            "Щомісячне поповнення активів у гривнях (> 0), 0 якщо без поповнень, або ВІД'ЄМНЕ число (напр. -32000) для стрес-тесту життя з подушки без доходу.",
        },
        annualYieldPct: {
          type: Type.NUMBER,
          description:
            "Опціональна цільова річна доходність інвестицій у % (якщо не задано — береться реальна доходність портфеля користувача).",
        },
        oneTimeChangeUah: {
          type: Type.NUMBER,
          description:
            "Опціональна разова зміна капіталу в ₴ (напр. +15000 при додатковій покупці ОВДП або -20000 при великій разовій витраті).",
        },
      },
      required: ["months", "monthlyContributionUah"],
    },
  },
  {
    name: AI_TOOL_NAMES.UPCOMING_CAPITAL_EVENTS,
    description:
      "Повертає майбутні фінансові події капіталу на найближчі 7–90 днів: купони ОВДП, дати погашення облігацій, дивіденди Inzhur та події з фінансового календаря.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        daysAhead: {
          type: Type.INTEGER,
          description:
            "Горизонт перегляду у днях (від 7 до 90, за замовчуванням 45).",
        },
      },
    },
  },
];
