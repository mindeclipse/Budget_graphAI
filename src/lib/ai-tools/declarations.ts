import { FunctionDeclaration, Type } from "@google/genai";

export const AI_TOOL_NAMES = {
  PORTFOLIO_YIELD_DETAILS: "get_portfolio_and_yield_details",
  SAVINGS_GOALS_DETAILS: "get_savings_goals_details",
  BUDGET_AND_CATEGORIES: "get_budget_and_categories_details",
  WISHLIST_AND_ROI: "get_wishlist_and_assets_roi",
  UPCOMING_CAPITAL_EVENTS: "get_subscriptions_and_calendar",
  SEARCH_TRANSACTIONS: "search_transactions_history",
  CYCLE_HISTORY_TREND: "get_cycle_history_trend",
  SIMULATE_PROJECTION: "simulate_capital_projection",
} as const;

export const AI_TOOL_LABELS: Record<string, string> = {
  [AI_TOOL_NAMES.PORTFOLIO_YIELD_DETAILS]: "Портфель і дохідність",
  [AI_TOOL_NAMES.SAVINGS_GOALS_DETAILS]: "Цілі заощаджень",
  [AI_TOOL_NAMES.BUDGET_AND_CATEGORIES]: "Бюджет і CPI",
  [AI_TOOL_NAMES.WISHLIST_AND_ROI]: "Вішліст і ROI",
  [AI_TOOL_NAMES.UPCOMING_CAPITAL_EVENTS]: "Календар і підписки",
  [AI_TOOL_NAMES.SEARCH_TRANSACTIONS]: "Пошук по історії",
  [AI_TOOL_NAMES.CYCLE_HISTORY_TREND]: "Історія циклів",
  [AI_TOOL_NAMES.SIMULATE_PROJECTION]: "Прогноз капіталу",
};

export const AI_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: AI_TOOL_NAMES.PORTFOLIO_YIELD_DETAILS,
    description:
      "Повертає глибокий аудит інвестиційного портфеля: вкладена сума vs поточна вартість (P&L у ₴ та %), детальний розклад купонів, нотатки активів, архівні/погашені облігації та порівняння алокації з цільовими профілями ребалансування. НЕ викликай, якщо потрібні лише загальна дохідність або базовий список активів, які вже є в <financial_data>.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        includeArchived: {
          type: Type.BOOLEAN,
          description:
            "Чи включати архівні/погашені облігації та закриті позиції (за замовчуванням false).",
        },
        strategyPreset: {
          type: Type.STRING,
          enum: ["balanced", "conservative", "growth"],
          description:
            "Цільовий профіль алокації для порівняння ребалансування (за замовчуванням balanced).",
        },
      },
    },
  },
  {
    name: AI_TOOL_NAMES.SAVINGS_GOALS_DETAILS,
    description:
      "Повертає детальний розрахунок усіх цілей заощаджень та вільних скарбничок: прогрес %, залишок до цілі, необхідне щомісячне поповнення до дедлайну, статистику автоокруглення та Runway. НЕ викликай, якщо базових балансів із <financial_data> вже достатньо.",
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: AI_TOOL_NAMES.BUDGET_AND_CATEGORIES,
    description:
      "Повертає повний аудит поточного циклу: усі категорії vs ліміти (category_budgets), амортизовані покупки, форс-мажори, порівняння з попереднім циклом (MoM/CoC) та Персональний індекс інфляції (Personal CPI — зміна середнього чека по продуктах, кафе, курінню). Викликай для питань про інфляцію (CPI), порівняння з минулим циклом або повний аудит лімітів.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        includePersonalCpi: {
          type: Type.BOOLEAN,
          description:
            "Чи обчислювати Personal CPI (середній чек vs минулий рік/базовий період, за замовчуванням true).",
        },
      },
    },
  },
  {
    name: AI_TOOL_NAMES.WISHLIST_AND_ROI,
    description:
      "Повертає деталі конкретних товарів у Wishlist (статус охолодження, історія/падіння ціни, цільова ціна, прив'язка до цілі) та трекера окупності речей Cost-per-Use (ціна за використання, кількість використань, ROI %, економія). НЕ викликай, якщо достатньо загальної суми з <financial_data>.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        includeResolvedWishlist: {
          type: Type.BOOLEAN,
          description:
            "Чи включати вже скасовані (saved) та куплені (purchased) позиції Wishlist (за замовчуванням false — лише активні cooling/ready).",
        },
      },
    },
  },
  {
    name: AI_TOOL_NAMES.UPCOMING_CAPITAL_EVENTS,
    description:
      "Повертає повний календар на 7–180 днів: усі регулярні підписки (статус сплачено/очікується), купони ОВДП, дати погашення облігацій, дивіденди Inzhur та події з фінансового календаря. НЕ викликай для коротких питань у межах 30 днів, якщо відповідь уже є в <financial_data>.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        daysAhead: {
          type: Type.INTEGER,
          description:
            "Горизонт перегляду у днях (від 7 до 180, за замовчуванням 60).",
        },
      },
    },
  },
  {
    name: AI_TOOL_NAMES.SEARCH_TRANSACTIONS,
    description:
      "Шукає та агрегує операції користувача по всій історії БД за будь-який період (місяці, рік, мерчант, категорія, тег #tag, коментар або тип операції: expense/income/investment/transfer). Викликай, коли користувач питає про минулі місяці, конкретний мерчант, тег-проєкт або історію інвестицій/доходів.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description:
            "Ключове слово для пошуку в назві мерчанта, категорії або коментарі (напр. 'Сільпо', 'Uklon', 'ОВДП'). Опціонально.",
        },
        category: {
          type: Type.STRING,
          description:
            "Точна або часткова назва категорії (напр. 'Продукти', 'Транспорт', 'Кафе та ресторани'). Опціонально.",
        },
        tag: {
          type: Type.STRING,
          description:
            "Пошук за тегом/проєктом без символу # (напр. 'авто', 'подарунок', 'форсмажор'). Опціонально.",
        },
        type: {
          type: Type.STRING,
          enum: ["expense", "income", "investment", "transfer", "all"],
          description:
            "Тип операцій для пошуку (за замовчуванням 'expense'; для пошуку інвестицій чи доходів вкажи 'investment', 'income' або 'all').",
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
      "Повертає історичну динаміку останніх зарплатних циклів (ліміт, витрати, профіцит/дефіцит, інвестиції) та знімки чистого капіталу (net_worth_snapshots включно з дохідністю та Runway). Викликай для порівняння кількох циклів і довгострокових трендів.",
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
      "Моделює прогноз чистого капіталу, інвестицій, подушки безпеки та пасивного доходу на 6–60 місяців у 3 сценаріях (Обережний / Базовий / Оптимістичний) із реальною ставкою портфеля користувача. Підтримує стрес-тест життя з подушки (від'ємне значення monthlyContributionUah).",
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
            "Опціональна цільова річна дохідність інвестицій у % (якщо не задано — береться реальна дохідність інвестиційного портфеля користувача).",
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
];
