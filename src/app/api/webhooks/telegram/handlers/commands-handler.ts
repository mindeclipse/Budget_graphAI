import { SupabaseClient } from "@supabase/supabase-js";
import {
  sendTelegramMessage,
  sendTelegramPhoto,
  getPersistentReplyKeyboard,
  escapeHtml,
} from "@/lib/telegram";
import {
  loadActiveAiMemories,
  AI_MEMORY_CATEGORY_LABELS,
} from "@/lib/ai-memory";
import { loadWealthSnapshotContext } from "@/lib/wealth-snapshot";
import { simulateCapitalProjection } from "@/lib/ai-tools";
import { formatAmount } from "@/lib/behavioral-metrics";
import {
  isPaceInquiry,
  isCycleSummaryInquiry,
  isChartInquiry,
  isEmergencyFundInquiry,
  isWhatIfGuideInquiry,
  parseWhatIfPurchaseQuery,
  handleTelegramPaceCommand,
  handleTelegramCycleSummaryCommand,
  handleTelegramChartCommand,
  handleTelegramEmergencyFundCommand,
  handleTelegramWhatIfGuideCommand,
  handleTelegramWhatIfCommand,
} from "@/lib/telegram-bot";

import { getAppUrl } from "@/lib/app-url";

export async function handleStartHelpCommand(): Promise<void> {
  const welcomeText = [
    `👋 <b>Вітаю у BudgetGraph Bot!</b>`,
    ``,
    `Я допоможу вам зручно фіксувати фінанси та тримати здоровий ритм витрат:`,
    ``,
    `💬 <b>Запис витрат і доходів:</b>`,
    `• <code>таксі 240</code>`,
    `• <code>вчора аптека 480 вітаміни</code>`,
    `• <code>Сільпо 1250 продукти</code>`,
    `• <code>кава 85</code>`,
    `• <code>зарплата 45000</code>`,
    ``,
    `🎯 <b>Швидкі дії на клавіатурі внизу:</b>`,
    `• 🎯 <b>Мій темп</b> — актуальний ліміт на день (будні vs вихідні) та прогноз`,
    `• 📊 <b>Залишок циклу</b> — загальний ліміт, витрати, прогрес і залишок`,
    `• 📈 <b>Графік</b> (/chart) — графічна картка темпу зі спідометром витрат`,
    `• 🛡️ <b>Подушка</b> — баланс скарбнички автоокруглення та резерви`,
    `• 💡 <b>Що якщо...?</b> — симулятор покупок перед здійсненням витрат`,
    ``,
    `🧾 <b>Електронні чеки та PDF:</b>`,
    `• Надішліть скріншот чека (Сільпо, Monobank, Checkbox тощо).`,
    `• Надішліть PDF-квитанцію або платіжну інструкцію.`,
    ``,
    `🏷 <b>Керування категоріями:</b>`,
    `Під кожним повідомленням доступні кнопки швидкої зміни категорії, скасування або розбиття чеку на окремі позиції.`,
    ``,
    `🧠 <b>Пам'ять AI-радника та прогнози:</b>`,
    `• <code>/remember текст</code> — запам'ятати правило чи ціль для Gemini`,
    `• <code>/memory</code> — переглянути всі активні правила`,
    `• <code>/forget ID</code> — видалити правило за номером`,
    `• <code>/forecast</code> — прогноз капіталу на 12 міс. та стрес-тест подушки`,
  ].join("\n");

  await sendTelegramMessage(welcomeText, getPersistentReplyKeyboard());
}

export async function handleBotInquiry(
  text: string,
  supabaseAdmin: Pick<SupabaseClient, "from"> | SupabaseClient
): Promise<boolean> {
  const appUrl = getAppUrl();
  const trimmed = text.trim();

  // 0. Команди керування довготривалою пам'яттю AI (/remember, /memory, /forget)
  if (/^\/remember(\s+|$)/i.test(trimmed)) {
    const content = trimmed.replace(/^\/remember\s*/i, "").trim();
    if (content.length < 3 || content.length > 600) {
      await sendTelegramMessage(
        `🧠 Напишіть правило після команди, наприклад:\n<code>/remember Восени планую ТО авто ~15 000 ₴</code>`
      );
      return true;
    }

    const lower = content.toLowerCase();
    const category =
      lower.includes("овдп") ||
      lower.includes("inzhur") ||
      lower.includes("інвест") ||
      lower.includes("etf") ||
      lower.includes("крипт") ||
      lower.includes("акці")
        ? "investment"
        : lower.includes("ціль") ||
            lower.includes("накопич") ||
            lower.includes("планую")
          ? "goal"
          : "rule";

    const { data, error } = await supabaseAdmin
      .from("ai_memories")
      .insert({
        category,
        content,
        source: "telegram",
        is_active: true,
      })
      .select("id")
      .single();

    if (error) {
      await sendTelegramMessage(
        `❌ Не вдалося зберегти правило в пам'ять AI. Перевірте, чи виконано міграцію <code>ai_memories</code>.`
      );
      return true;
    }

    await sendTelegramMessage(
      `🧠 <b>Запам'ятав!</b> (#${data?.id})\n<i>${escapeHtml(content)}</i>\n\nGemini враховуватиме це в усіх звітах та діалогах. Переглянути список: /memory`
    );
    return true;
  }

  if (/^\/memory$/i.test(trimmed)) {
    const memories = await loadActiveAiMemories(supabaseAdmin, 30);
    if (memories.length === 0) {
      await sendTelegramMessage(
        `🧠 <b>Пам'ять AI поки порожня.</b>\nДодайте перше правило командою:\n<code>/remember Ваш факт або фінансове правило</code>`
      );
      return true;
    }

    const lines = [
      `🧠 <b>Активна пам'ять AI (${memories.length}):</b>`,
      ``,
      ...memories.map(
        (m) =>
          `• <b>#${m.id}</b> [${AI_MEMORY_CATEGORY_LABELS[m.category] || "Правило"}]: ${escapeHtml(m.content)}`
      ),
      ``,
      `<i>Додати:</i> <code>/remember текст</code> · <i>Видалити:</i> <code>/forget ID</code>`,
    ];
    await sendTelegramMessage(lines.join("\n"));
    return true;
  }

  if (/^\/forget(\s+|$)/i.test(trimmed)) {
    const id = Number(trimmed.replace(/^\/forget\s*/i, "").trim());
    if (!Number.isInteger(id) || id <= 0) {
      await sendTelegramMessage(
        `🧠 Вкажіть номер правила для видалення, наприклад: <code>/forget 3</code>\nСписок номерів: /memory`
      );
      return true;
    }

    const { error } = await supabaseAdmin
      .from("ai_memories")
      .delete()
      .eq("id", id);

    if (error) {
      await sendTelegramMessage(`❌ Не вдалося видалити правило #${id}.`);
      return true;
    }

    await sendTelegramMessage(`🗑 Правило <b>#${id}</b> видалено з пам'яті AI.`);
    return true;
  }

  // 0.5. Миттєвий прогноз капіталу та стрес-тест подушки (/forecast)
  if (/^\/forecast$/i.test(trimmed)) {
    const snap = await loadWealthSnapshotContext(supabaseAdmin, {
      snapshotType: "cycle",
    });
    if (!snap || snap.netWorthUah <= 0) {
      await sendTelegramMessage(
        `🔮 <b>Прогноз капіталу поки недоступний</b> — додайте активи або скарбнички в застосунку.`
      );
      return true;
    }

    const burn = snap.avgCycleSpendUah > 0 ? snap.avgCycleSpendUah : 35000;
    const baseAnnualYieldPct =
      snap.investmentsOnlyYieldPct > 0
        ? snap.investmentsOnlyYieldPct
        : snap.weightedYieldPct > 0
          ? snap.weightedYieldPct
          : 12;

    const hold12m = simulateCapitalProjection({
      currentInvestmentsUah: snap.investmentsUah,
      currentSavingsUah: snap.savingsUah,
      baseAnnualYieldPct,
      months: 12,
      monthlyContributionUah: 0,
    });
    const stress6m = simulateCapitalProjection({
      currentInvestmentsUah: snap.investmentsUah,
      currentSavingsUah: snap.savingsUah,
      baseAnnualYieldPct,
      months: 6,
      monthlyContributionUah: -burn,
    });

    const lines = [
      `🔮 <b>Прогноз капіталу &amp; Стрес-тест</b>`,
      `💎 Зараз: <b>${formatAmount(snap.netWorthUah)} ₴</b> (≈ ${formatAmount(snap.netWorthUsd)} $) · Пасивний дохід: <b>~${formatAmount(snap.passiveIncomeMonthlyUah)} ₴/міс</b>`,
      ``,
      `📈 <b>Сценарій «Без нових поповнень» (12 міс., реінвестування купонів):</b>`,
      `• Обережний (${hold12m.scenarios.conservative.annualYieldPct}%): <b>${formatAmount(hold12m.scenarios.conservative.endNetWorthUah)} ₴</b>`,
      `• Базовий (${hold12m.scenarios.base.annualYieldPct}%): <b>${formatAmount(hold12m.scenarios.base.endNetWorthUah)} ₴</b> (+${formatAmount(hold12m.scenarios.base.totalPassiveEarnedUah)} ₴ доходу)`,
      `• Оптимістичний (${hold12m.scenarios.optimistic.annualYieldPct}%): <b>${formatAmount(hold12m.scenarios.optimistic.endNetWorthUah)} ₴</b>`,
      ``,
      `🛡️ <b>Стрес-тест «6 міс. з подушки» (витрати ~${formatAmount(burn)} ₴/міс):</b>`,
      `• Залишок кешу через 6 міс.: <b>${formatAmount(stress6m.scenarios.base.endSavingsUah)} ₴</b>`,
      `• Залишок загального капіталу: <b>${formatAmount(stress6m.scenarios.base.endNetWorthUah)} ₴</b>`,
      stress6m.scenarios.base.monthsUntilSavingsDepleted
        ? `• ⚠️ Кеш-подушка вичерпається на <b>${stress6m.scenarios.base.monthsUntilSavingsDepleted}-му місяці</b> (далі підключаються активи).`
        : `• ✅ Кеш-подушки вистачає на всі 6 місяців без продажу активів!`,
      ``,
      `<i>Можете також спитати будь-який свій сценарій звичайним текстом, напр.: «Що буде через 2 роки, якщо відкладатиму по 15 000 ₴/міс?»</i>`,
    ];

    await sendTelegramMessage(lines.join("\n"), {
      inline_keyboard: [[{ text: "📊 Відкрити BudgetGraph", url: appUrl }]],
    });
    return true;
  }

  // 1. Запит про стан та зважений темп бюджету
  if (isPaceInquiry(text)) {
    const paceReply = await handleTelegramPaceCommand(supabaseAdmin);
    await sendTelegramMessage(paceReply, {
      inline_keyboard: [
        [
          { text: "🔄 Оновити темп", callback_data: "tg_refresh_pace" },
          { text: "📊 Залишок циклу", callback_data: "tg_cycle_summary" },
        ],
        [
          { text: "📈 Графік", callback_data: "tg_send_chart" },
          { text: "📊 Відкрити BudgetGraph", url: appUrl },
        ],
      ],
    });
    return true;
  }

  // 2. Запит про підсумок та залишок циклу
  if (isCycleSummaryInquiry(text)) {
    const cycleReply = await handleTelegramCycleSummaryCommand(supabaseAdmin);
    await sendTelegramMessage(cycleReply, {
      inline_keyboard: [
        [
          { text: "🔄 Оновити", callback_data: "tg_cycle_summary" },
          { text: "🎯 Мій темп", callback_data: "tg_refresh_pace" },
        ],
        [
          { text: "📈 Графік", callback_data: "tg_send_chart" },
          { text: "📊 Відкрити BudgetGraph", url: appUrl },
        ],
      ],
    });
    return true;
  }

  // 3. Запит про графік / візуальний дашборд
  if (isChartInquiry(text)) {
    const { photoBuffer, caption, replyMarkup } =
      await handleTelegramChartCommand(supabaseAdmin);
    await sendTelegramPhoto(photoBuffer, caption, replyMarkup);
    return true;
  }

  // 4. Запит про фінансову подушку безпеки
  if (isEmergencyFundInquiry(text)) {
    const cushionReply =
      await handleTelegramEmergencyFundCommand(supabaseAdmin);
    await sendTelegramMessage(cushionReply, {
      inline_keyboard: [
        [
          { text: "🔄 Оновити", callback_data: "tg_cushion_summary" },
          { text: "📊 Залишок циклу", callback_data: "tg_cycle_summary" },
        ],
        [
          { text: "📈 Графік", callback_data: "tg_send_chart" },
          { text: "📊 Відкрити BudgetGraph", url: appUrl },
        ],
      ],
    });
    return true;
  }

  // 5. Інструкція щодо симулятора What-If
  if (isWhatIfGuideInquiry(text)) {
    const guideReply = handleTelegramWhatIfGuideCommand();
    await sendTelegramMessage(guideReply, {
      inline_keyboard: [
        [
          { text: "🎯 Мій темп", callback_data: "tg_refresh_pace" },
          { text: "📊 Залишок циклу", callback_data: "tg_cycle_summary" },
        ],
        [{ text: "📊 Відкрити BudgetGraph", url: appUrl }],
      ],
    });
    return true;
  }

  // 6. Симулятор покупок What-If
  const whatIf = parseWhatIfPurchaseQuery(text);
  if (whatIf) {
    const whatIfReply = await handleTelegramWhatIfCommand(
      whatIf.amount,
      whatIf.item,
      supabaseAdmin
    );
    await sendTelegramMessage(whatIfReply, {
      inline_keyboard: [
        [
          { text: "📊 Переглянути бюджет", url: appUrl },
          { text: "🎯 Мій темп", callback_data: "tg_refresh_pace" },
        ],
      ],
    });
    return true;
  }

  return false;
}
