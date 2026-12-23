import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { verifySessionToken } from "@/lib/session";
import { calculatePersonalCpi, CpiTransaction } from "@/lib/personal-cpi";
import {
  getKyivCalendarMonthRangeForYearMonth,
  getKyivMonthKey,
  shiftKyivDateByYears,
} from "@/lib/date-kyiv";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    // 1. Криптографічна перевірка сесії (PIN-auth / Biometric)
    const cookieStore = await cookies();
    const session = cookieStore.get("finance_session")?.value;
    const { valid } = await verifySessionToken(session);

    if (!valid) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const now = new Date();

    // Параметри вибірки поточного періоду (за замовчуванням поточний календарний місяць у Europe/Kyiv)
    const yearParam = searchParams.get("year");
    const monthParam = searchParams.get("month"); // 1-12
    const fromParam = searchParams.get("from");
    const toParam = searchParams.get("to");

    let currentStart: Date;
    let currentEnd: Date;
    let yoyStart: Date;
    let yoyEnd: Date;
    let currentPeriodLabel: string;

    if (fromParam && toParam) {
      currentStart = new Date(fromParam);
      currentEnd = new Date(toParam);
      if (isNaN(currentStart.getTime()) || isNaN(currentEnd.getTime())) {
        return NextResponse.json(
          { error: "Invalid date format" },
          { status: 400 }
        );
      }
      yoyStart = shiftKyivDateByYears(currentStart, -1);
      yoyEnd = shiftKyivDateByYears(currentEnd, -1);
      currentPeriodLabel = `${currentStart.toLocaleDateString("uk-UA", { timeZone: "Europe/Kyiv", month: "short" })} – ${currentEnd.toLocaleDateString("uk-UA", { timeZone: "Europe/Kyiv", month: "short", year: "numeric" })}`;
    } else {
      const [kyivYear, kyivMonth] = getKyivMonthKey(now).split("-").map(Number);
      const year = yearParam !== null ? Number(yearParam) : kyivYear;
      const month = monthParam !== null ? Number(monthParam) : kyivMonth;

      if (
        !Number.isInteger(year) ||
        year < 2000 ||
        year > 2100 ||
        !Number.isInteger(month) ||
        month < 1 ||
        month > 12
      ) {
        return NextResponse.json(
          { error: "Invalid year or month parameter" },
          { status: 400 }
        );
      }

      const currRange = getKyivCalendarMonthRangeForYearMonth(year, month);
      const yoyRange = getKyivCalendarMonthRangeForYearMonth(year - 1, month);
      currentStart = currRange.startDate;
      currentEnd = currRange.endDate;
      yoyStart = yoyRange.startDate;
      yoyEnd = yoyRange.endDate;

      currentPeriodLabel = currentStart.toLocaleDateString("uk-UA", {
        timeZone: "Europe/Kyiv",
        month: "long",
        year: "numeric",
      });
    }

    const supabase = getSupabaseAdmin();

    // 2-3. Паралельна вибірка поточного періоду та YoY (з виключенням split-батьків та exclude_from_budget)
    const [
      { data: currData, error: currErr },
      { data: yoyData, error: yoyErr },
    ] = await Promise.all([
      supabase
        .from("transactions")
        .select(
          "id, amount, category_name, created_at, type, exclude_from_budget"
        )
        .is("deleted_at", null)
        .eq("type", "expense")
        .eq("exclude_from_budget", false)
        .gte("created_at", currentStart.toISOString())
        .lte("created_at", currentEnd.toISOString())
        .order("created_at", { ascending: false })
        .limit(2000),
      supabase
        .from("transactions")
        .select(
          "id, amount, category_name, created_at, type, exclude_from_budget"
        )
        .is("deleted_at", null)
        .eq("type", "expense")
        .eq("exclude_from_budget", false)
        .gte("created_at", yoyStart.toISOString())
        .lte("created_at", yoyEnd.toISOString())
        .order("created_at", { ascending: false })
        .limit(2000),
    ]);

    if (currErr || yoyErr) {
      const dbErr = currErr || yoyErr;
      console.error("[API personal-cpi] DB error:", dbErr);
      return NextResponse.json(
        {
          error:
            process.env.NODE_ENV === "production"
              ? "Помилка розрахунку персональної інфляції"
              : dbErr?.message || "DB error",
        },
        { status: 500 }
      );
    }

    let comparisonTransactions: CpiTransaction[] = (yoyData ||
      []) as CpiTransaction[];
    let periodMode: "yoy" | "baseline" = "yoy";
    let previousPeriodLabel = yoyStart.toLocaleDateString("uk-UA", {
      timeZone: "Europe/Kyiv",
      month: "long",
      year: "numeric",
    });

    // 4. Якщо даних за минулий рік ще немає (< 12 місяців обліку), беремо стартовий базовий період (перші 30 днів обліку)
    if (!comparisonTransactions.length) {
      const { data: earliestTx } = await supabase
        .from("transactions")
        .select("created_at")
        .is("deleted_at", null)
        .eq("type", "expense")
        .eq("exclude_from_budget", false)
        .order("created_at", { ascending: true })
        .limit(1);

      if (earliestTx && earliestTx.length > 0) {
        const baseStart = new Date(earliestTx[0].created_at);
        const baseEnd = new Date(
          baseStart.getTime() + 30 * 24 * 60 * 60 * 1000
        ); // перші 30 днів

        const { data: baseData } = await supabase
          .from("transactions")
          .select(
            "id, amount, category_name, created_at, type, exclude_from_budget"
          )
          .is("deleted_at", null)
          .eq("type", "expense")
          .eq("exclude_from_budget", false)
          .gte("created_at", baseStart.toISOString())
          .lte("created_at", baseEnd.toISOString())
          .order("created_at", { ascending: false })
          .limit(2000);

        if (baseData && baseData.length > 0) {
          comparisonTransactions = baseData as CpiTransaction[];
          periodMode = "baseline";
          previousPeriodLabel = `Базовий період (${baseStart.toLocaleDateString("uk-UA", { timeZone: "Europe/Kyiv", month: "short", year: "numeric" })})`;
        }
      }
    }

    // 5. Розрахунок звіту Personal CPI через чистий математичний модуль
    const report = calculatePersonalCpi(
      (currData || []) as CpiTransaction[],
      comparisonTransactions,
      {
        periodMode,
        currentPeriodLabel,
        previousPeriodLabel,
      }
    );

    return NextResponse.json(
      { cpi: report },
      {
        headers: {
          "Cache-Control": "private, max-age=300, stale-while-revalidate=600",
        },
      }
    );
  } catch (error: unknown) {
    console.error("[API personal-cpi error]:", error);
    const devMessage =
      error instanceof Error && error.message
        ? error.message
        : "Internal server error";
    return NextResponse.json(
      {
        error:
          process.env.NODE_ENV === "production"
            ? "Помилка розрахунку персональної інфляції"
            : devMessage,
      },
      { status: 500 }
    );
  }
}
