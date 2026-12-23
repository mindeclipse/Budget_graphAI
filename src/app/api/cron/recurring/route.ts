import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { getCommercialRates } from "@/lib/currency";
import { convertToUah } from "@/lib/portfolio-analytics";
import { getKyivCalendarMonthRange, getKyivDateString } from "@/lib/date-kyiv";
import { timingSafeEqual } from "@/lib/security";

export const dynamic = "force-dynamic";

const FOREIGN_CURRENCY_SYMBOL: Record<string, string> = {
  USD: "$",
  EUR: "€",
  PLN: "zł",
};

export async function GET(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization");
    const cronSecret = process.env.CRON_SECRET;

    if (process.env.NODE_ENV === "production" || cronSecret) {
      if (
        !cronSecret ||
        !authHeader ||
        !timingSafeEqual(authHeader, `Bearer ${cronSecret}`)
      ) {
        return NextResponse.json(
          { error: "Unauthorized cron trigger" },
          { status: 401 }
        );
      }
    }

    const now = new Date();
    const kyivTodayStr = getKyivDateString(now);
    const kyivMonthKey = kyivTodayStr.slice(0, 7);
    const [kyivYear, kyivMonth, kyivDay] = kyivTodayStr.split("-").map(Number);
    const daysInKyivMonth = new Date(
      Date.UTC(kyivYear, kyivMonth, 0)
    ).getUTCDate();
    const isLastDayOfMonth = kyivDay === daysInKyivMonth;

    const { startDate: startOfMonthDate, endDate: endOfMonthDate } =
      getKyivCalendarMonthRange(now);
    const startOfMonth = startOfMonthDate.toISOString();
    const endOfMonth = endOfMonthDate.toISOString();

    const supabaseAdmin = getSupabaseAdmin();

    // 1. Автоматичне очищення кошика: остаточне видалення транзакцій, які перебувають у кошику понад 10 днів
    const tenDaysAgo = new Date(
      now.getTime() - 10 * 24 * 60 * 60 * 1000
    ).toISOString();
    let purgedTrashCount = 0;
    try {
      const { data: purgedData, error: purgeError } = await supabaseAdmin
        .from("transactions")
        .delete()
        .not("deleted_at", "is", null)
        .lt("deleted_at", tenDaysAgo)
        .select("id");

      if (!purgeError && purgedData) {
        purgedTrashCount = purgedData.length;
        if (purgedTrashCount > 0) {
          console.log(
            `[Cron recurring] Автоматично очищено з кошика ${purgedTrashCount} транзакцій (>10 днів)`
          );
        }
      }
    } catch (trashErr) {
      console.warn(
        "[Cron recurring] Trash purge check skipped or failed:",
        trashErr
      );
    }

    // 2. В останній день коротшого місяця (напр., 28 лют або 30 вер) спрацьовують також шаблони на 29/30/31 число
    const baseTemplateQuery = supabaseAdmin
      .from("recurring_templates")
      .select(
        "id, title, amount, currency, category_name, day_of_month, is_active"
      )
      .eq("is_active", true);

    const { data: templates, error: templatesError } = isLastDayOfMonth
      ? await baseTemplateQuery.gte("day_of_month", kyivDay)
      : await baseTemplateQuery.eq("day_of_month", kyivDay);

    if (templatesError) throw templatesError;
    if (!templates || templates.length === 0) {
      return NextResponse.json({
        message: "No recurring expenses scheduled for today",
        processed: 0,
        purgedTrashCount,
      });
    }

    // 3. Визначаємо межі активного циклу
    const { data: activeCycle } = await supabaseAdmin
      .from("budget_cycles")
      .select("start_date")
      .eq("is_active", true)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const periodStart = activeCycle?.start_date
      ? new Date(activeCycle.start_date).toISOString()
      : startOfMonth;

    // Перевіряємо вже записані регулярні транзакції в циклі/місяці (за external_id, metadata.recurring_id і merchant_raw)
    const { data: existingTransactions, error: txError } = await supabaseAdmin
      .from("transactions")
      .select("merchant_raw, metadata, external_id, created_at")
      .eq("source", "recurring")
      .is("deleted_at", null)
      .gte("created_at", periodStart)
      .lte("created_at", endOfMonth);

    if (txError) throw txError;

    const candidateExternalIds = templates.map(
      (t) => `recurring_${t.id}_${kyivMonthKey}`
    );
    const { data: existingExternalRows } = await supabaseAdmin
      .from("transactions")
      .select("external_id")
      .in("external_id", candidateExternalIds);

    const existingExternalIdSet = new Set<string>();
    const existingRecurringIds = new Set<number>();
    const existingMerchants = new Set<string>();

    for (const row of existingExternalRows || []) {
      if (row.external_id) existingExternalIdSet.add(row.external_id);
    }
    for (const t of existingTransactions || []) {
      if (t.external_id) existingExternalIdSet.add(t.external_id);
      const recId = (t.metadata as { recurring_id?: unknown } | null)
        ?.recurring_id;
      if (recId != null && Number.isFinite(Number(recId))) {
        existingRecurringIds.add(Number(recId));
      }
      if (typeof t.merchant_raw === "string" && t.merchant_raw.trim()) {
        existingMerchants.add(t.merchant_raw.trim().toLowerCase());
      }
    }

    const pendingTemplates = templates.filter((tmpl) => {
      const extId = `recurring_${tmpl.id}_${kyivMonthKey}`;
      if (existingExternalIdSet.has(extId)) return false;
      if (existingRecurringIds.has(Number(tmpl.id))) return false;
      const titleLower = String(tmpl.title || "")
        .trim()
        .toLowerCase();
      if (!titleLower) return false;
      if (existingMerchants.has(titleLower)) return false;
      for (const m of existingMerchants) {
        if (m.startsWith(`${titleLower} (`)) return false;
      }
      return true;
    });

    if (pendingTemplates.length === 0) {
      return NextResponse.json({
        message: "All scheduled expenses already recorded this month",
        processed: 0,
        purgedTrashCount,
      });
    }

    // Отримуємо курси валют, якщо є хоча б одна не-UAH підписка (USD / EUR / PLN)
    const hasForeignCurrency = pendingTemplates.some(
      (t) =>
        String(t.currency || "UAH")
          .trim()
          .toUpperCase() !== "UAH"
    );
    const rates = hasForeignCurrency ? await getCommercialRates() : null;

    const toInsert = pendingTemplates.map((tmpl) => {
      const rawCurrency = String(tmpl.currency || "UAH")
        .trim()
        .toUpperCase();
      const origAmount = Number(tmpl.amount);
      const isForeign = rawCurrency !== "UAH" && rates !== null;
      const finalAmount = isForeign
        ? Math.round(convertToUah(origAmount, rawCurrency, rates) * 100) / 100
        : origAmount;

      const symbol = FOREIGN_CURRENCY_SYMBOL[rawCurrency] || rawCurrency;
      const merchantLabel = isForeign
        ? `${tmpl.title} (${symbol}${origAmount})`
        : tmpl.title;

      return {
        amount: finalAmount,
        currency: "UAH",
        original_amount: isForeign ? origAmount : null,
        original_currency: isForeign ? rawCurrency : null,
        merchant_raw: merchantLabel,
        category_name: tmpl.category_name,
        source: "recurring",
        type: "expense",
        external_id: `recurring_${tmpl.id}_${kyivMonthKey}`,
        exclude_from_budget: false,
        metadata: {
          recurring_id: tmpl.id,
        },
      };
    });

    const { data: inserted, error: insertError } = await supabaseAdmin
      .from("transactions")
      .insert(toInsert)
      .select();

    if (insertError) throw insertError;

    return NextResponse.json({
      success: true,
      processed: inserted.length,
      usdRate: rates?.USD ?? null,
      rates: rates ? { USD: rates.USD, EUR: rates.EUR, PLN: rates.PLN } : null,
      purgedTrashCount,
      inserted,
    });
  } catch (error: unknown) {
    console.error("Cron recurring execution error:", error);
    const devMessage =
      error instanceof Error ? error.message : "Internal server error";
    return NextResponse.json(
      {
        error:
          process.env.NODE_ENV === "production"
            ? "Помилка виконання запланованого завдання"
            : devMessage,
      },
      { status: 500 }
    );
  }
}
