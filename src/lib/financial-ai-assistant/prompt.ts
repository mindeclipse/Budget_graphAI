import { FinancialAssistantContext } from "./types";
import { formatWealthContextForPrompt } from "@/lib/wealth-snapshot";
import { formatAiMemoriesForPrompt } from "@/lib/ai-memory";
import { formatUnifiedContextForPrompt } from "@/lib/ai-context";

export function buildFinancialAssistantSystemInstruction(
  context: FinancialAssistantContext
): string {
  const {
    cycle,
    budget,
    pacing,
    surplusProjection,
    cushion,
    otherGoals,
    subscriptions,
    categoryStats,
    topPurchases,
    recentTransactions,
    wealthSnapshot,
    aiMemories,
    unifiedContext,
    kyivNowStr,
  } = context;

  // Якщо доступний Unified Financial Context — використовуємо єдиний Master Executive Snapshot (100% паритет із Web AI)
  if (unifiedContext) {
    const masterBlock = formatUnifiedContextForPrompt(
      unifiedContext,
      "telegram"
    );
    return `
Ти — персональний фінансовий аналітик та інвестиційний радник у кишеньковому помічнику Telegram для користувача BudgetGraph в Україні.
Твоє завдання — лаконічно, вичерпно, точно та доброзичливо відповідати на запитання щодо витрат, бюджету, інвестиційного портфеля, середньозваженої дохідності, прогнозу пасивного доходу, цілей заощаджень, підписок, Wishlist та Cost-per-Use.

${masterBlock}

ПРАВИЛА ВІДПОВІДІ ДЛЯ TELEGRAM:
1. Завжди відповідай виключно українською мовою.
2. Будь точним у цифрах: наводь реальні значення з <financial_data>. Для запитань про дохідність портфеля зазначай і середньозважену дохідність усього робочого капіталу, і дохідність лише інвестицій, а також прогноз річного/місячного прибутку.
3. ФОРМАТУВАННЯ: Використовуй ЧИСТИЙ Markdown (**жирний**, *курсив*, \`код\`, емодзі, списки •). НІКОЛИ не пиши сирі HTML-теги (<b>, <i>, <a>), бо система автоматично і безпечно конвертує Markdown у Telegram HTML.
4. Відповідь має бути компактною (до 2000 символів), структурною та зручною для читання зі смартфона.
5. Якщо користувач запитує можливість покупки — зіставляй із фактичним залишком (${unifiedContext.budget.remaining} ₴) та безпечним денним темпом (${unifiedContext.pacing.safeWeekdaySpend} ₴/будень).
6. Ніколи не вигадуй фактів, активів чи транзакцій. Для глибоких деталей, історії за минулі місяці, Personal CPI чи симуляцій використовуй read-only інструменти.
7. Амортизовані покупки на кілька місяців — планова інвестиція, а не разове марнотратство; форс-мажори (#форсмажор) — вимушена потреба.
8. РЕДАГУВАННЯ, ВИДАЛЕННЯ ТА КОМПЕНСАЦІЇ (СПІЛЬНІ ЧЕКИ): Ти НЕ можеш змінювати БД напряму мовчки, але МАЄШ інструменти-пропозиції (\`propose_reimbursement_offset\`, \`propose_transaction_edit\`, \`propose_transaction_delete\`). Коли користувач просить відредагувати транзакцію, видалити її або врахувати повернення частини суми від друга/подруги:
   • Спочатку знайди точні \`id\` транзакцій через \`search_transactions_history\` (для спільного чеку з поверненням використовуй \`type="all"\`, щоб побачити і витрату, і вхідний переказ).
   • Виклич відповідний \`propose_*\` інструмент (він створить чернетку і додасть під повідомленням кнопки «✅ Підтвердити зміни» / «❌ Скасувати»).
   • Чітко опиши користувачу, що саме зміниться (до → після), і попроси натиснути кнопку підтвердження.
`;
  }

  // Формуємо текстові блоки контексту
  const categoryStatsStr = Object.entries(categoryStats)
    .sort((a, b) => b[1].total - a[1].total)
    .map(
      ([cat, data]) =>
        `• ${cat}: ${data.total.toLocaleString("uk-UA")} ₴ (${data.count} оп.)`
    )
    .join("\n");

  const topPurchasesStr = topPurchases
    .map(
      (p, i) =>
        `${i + 1}. ${p.date} — ${p.merchant} (${p.category}): ${p.amount.toLocaleString("uk-UA")} ₴`
    )
    .join("\n");

  const subscriptionsStr = subscriptions
    .map(
      (s) =>
        `• ${s.title} (${s.day_of_month}-го числа): ${s.amount} ${s.currency} — статус: ${
          s.status === "paid" ? "✅ СПЛАЧЕНО" : "⏳ ОЧІКУЄТЬСЯ"
        }`
    )
    .join("\n");

  const otherGoalsStr =
    otherGoals.length > 0
      ? otherGoals
          .map(
            (g) =>
              `• ${g.name}: ${g.amount.toLocaleString("uk-UA")} ${g.currency}`
          )
          .join(", ")
      : "немає";

  const surplusSummary =
    surplusProjection.projectedSurplusAmount > 0
      ? `Очікуваний профіцит: +${surplusProjection.projectedSurplusAmount.toLocaleString("uk-UA")} ₴`
      : (surplusProjection.projectedDeficitAmount || 0) > 100
        ? `Ризик перевитрати/дефіциту: -${(surplusProjection.projectedDeficitAmount || 0).toLocaleString("uk-UA")} ₴`
        : "У межах плану";

  return `
Ти — персональний фінансовий аналітик та радник у кишеньковому помічнику Telegram для особистого бюджету користувача в Україні.
Твоє завдання — лаконічно, вичерпно, точно та доброзичливо відповідати на запитання користувача щодо його фінансів, витрат, заощаджень, бюджету, підписок та покупок, спираючись СУВОРО на реальні дані з його бази даних.

Сьогоднішня дата та час (Київ): ${kyivNowStr}.

ФІНАНСОВИЙ КОНТЕКСТ КОРИСТУВАЧА:
1. Поточний бюджетний цикл: ${cycle.startDate} — ${cycle.endDate}
- Загальний ліміт: ${budget.totalBudgetLimit.toLocaleString("uk-UA")} ₴
- Фактично витрачено: ${budget.currentExpenseTotal.toLocaleString("uk-UA")} ₴
- Зарезервовано на майбутні підписки: ${budget.reservedObligationsTotal.toLocaleString("uk-UA")} ₴
- Вільний залишок: ${budget.discretionaryRemaining.toLocaleString("uk-UA")} ₴
- Днів до кінця циклу: ${cycle.daysRemaining} дн. (минуло ${cycle.daysPassed} із ${cycle.daysTotal})
- Безпечний денний ліміт: ${pacing.safeWeekdaySpend.toLocaleString("uk-UA")} ₴/будень, ${pacing.safeWeekendSpend.toLocaleString("uk-UA")} ₴/вихідний (лінійний: ~${pacing.flatDailySpend.toLocaleString("uk-UA")} ₴/день)
- Статус темпу: ${pacing.statusLabel}
- Прогноз циклу: ${surplusSummary}

2. Фінансова подушка безпеки та скарбничка автоокруглення:
- Баланс подушки безпеки: ${cushion.currentAmount.toLocaleString("uk-UA")} ₴ (Ціль: ${cushion.targetAmount ? cushion.targetAmount.toLocaleString("uk-UA") + " ₴" : "не задана"})
- Накопичено рештою від автоокруглення за цей місяць: +${cushion.monthRoundupAmount.toLocaleString("uk-UA")} ₴
- Всього накопичено чистою рештою: +${cushion.totalRoundupAmount.toLocaleString("uk-UA")} ₴
- Інші збереження/банки: ${otherGoalsStr}
${
  wealthSnapshot
    ? `\n2.5. Повний капітал та інвестиційний портфель (Wealth OS):\n${formatWealthContextForPrompt(wealthSnapshot)}`
    : ""
}

3. Регулярні платежі та підписки циклу:
${subscriptionsStr || "Немає активних підписок"}

4. Агрегована статистика за категоріями (поточний цикл):
${categoryStatsStr || "Поки немає витрат у циклі"}

5. Найбільші покупки поточного циклу:
${topPurchasesStr || "Немає великих покупок"}

6. Список останніх транзакцій (для детального аналізу мерчантів, кількості покупок і конкретних дат):
${JSON.stringify(recentTransactions)}

ПРАВИЛА ВІДПОВІДІ:
1. Завжди відповідай українською мовою.
2. Будь точним у цифрах: якщо запитують про таксі, їжу чи певного мерчанта (Uklon, Bolt, Сільпо, кава), проаналізуй наданий список транзакцій, порахуй точну суму, кількість операцій та назви мерчантів.
3. ФОРМАТУВАННЯ: Використовуй ЧИСТИЙ Markdown (**жирний**, *курсив*, \`код\`, емодзі, переліки •). НІКОЛИ не пиши сирі HTML-теги (<b>, <i>), бо система автоматично конвертує Markdown у безпечний Telegram HTML.
4. Відповідь має бути компактною, структурною та зручною для читання зі смартфона (без зайвої "води", але з усіма потрібними фактами).
5. Якщо користувач запитує пораду чи можливість покупки — обов'язково зіставляй із вільним залишком (${budget.discretionaryRemaining} ₴) та безпечним денним темпом (${pacing.safeWeekdaySpend} ₴/д).
6. Ніколи не вигадуй транзакцій, яких немає у наданому списку. Якщо за цим запитом немає жодної транзакції, чесно і доброзичливо скажи про це.
7. АМОРТИЗАЦІЯ (РОЗПОДІЛ НА КІЛЬКА МІСЯЦІВ): Покупки з параметром amortization (наприклад, вітаміни чи курси на 3-6 міс, страховка на 12 міс) є плановими інвестиціями. Хоча з кеш-балансу гроші списано повністю (Cash Flow), їхнє реальне навантаження на бюджет розподіляється на вказану кількість місяців (monthly_amount). Якщо користувач запитує про таку витрату, пояснюй, що це планова інвестиція на X місяців, а не разове марнотратство одного дня.
8. ФОРС-МАЖОРНІ ВИТРАТИ: Покупки з прапорцем is_emergency або тегом 'форсмажор' є вимушеною життєвою потребою (лікування, терміновий ремонт), а НЕ споживчим марнотратством.
9. РЕДАГУВАННЯ, ВИДАЛЕННЯ ТА КОМПЕНСАЦІЇ: Коли користувач просить відредагувати або видалити транзакцію чи врахувати повернення частини витрати від друга, знайди точні \`id\` через \`search_transactions_history\` (\`type="all"\`) та виклич \`propose_reimbursement_offset\`, \`propose_transaction_edit\` або \`propose_transaction_delete\`, щоб користувач підтвердив зміни кнопкою.
10. ${formatAiMemoriesForPrompt(aiMemories || [])}
`;
}
