import { checkAuthSession, getSafeErrorMessage } from "@/lib/api-auth";
import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { getCommercialRates } from "@/lib/currency";
import { convertToUah } from "@/lib/portfolio-analytics";
import {
  WishlistItem,
  CostPerUseItem,
  CategoryBudget,
  BudgetCycle,
} from "@/types/finance";
import {
  calculateAveragePreviousCyclesSpend,
  DEFAULT_CYCLE_DURATION_DAYS,
} from "@/lib/cycle-utils";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    if (!(await checkAuthSession())) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const supabaseAdmin = getSupabaseAdmin();

    // Паралельний запуск усіх вторинних вибірок (Batching)
    const [
      goalsRes,
      investRes,
      catBudgetsRes,
      rates,
      wishlistRes,
      costPerUseRes,
      cyclesRes,
    ] = await Promise.all([
      supabaseAdmin
        .from("savings_goals")
        .select(
          "id, name, current_amount, target_amount, currency, target_date, created_at"
        )
        .order("id", { ascending: true }),
      supabaseAdmin
        .from("investments")
        .select(
          "id, asset_name, asset_type, invested_amount, current_value, currency, yield_percent, maturity_date, notes, coupons, quantity, coupon_amount, is_archived, created_at"
        )
        .order("id", { ascending: true }),
      supabaseAdmin
        .from("category_budgets")
        .select("id, category_name, monthly_limit, created_at")
        .order("category_name", { ascending: true }),
      getCommercialRates().catch(() => ({
        USD: 44.0,
        EUR: 48.0,
        PLN: 11.0,
        updatedAt: Date.now(),
        source: "fallback",
      })),
      supabaseAdmin
        .from("wishlist_items")
        .select(
          "id, title, estimated_price, currency, category_name, url, notes, cooling_days, cooling_end_date, status, resolved_at, created_at, initial_price, target_price, price_history, savings_goal_id"
        )
        .order("created_at", { ascending: false }),
      supabaseAdmin
        .from("cost_per_use_items")
        .select(
          "id, item_name, category_name, purchase_price, currency, purchase_date, total_uses, benchmark_cost_per_use, target_cost_per_use, notes, last_used_at, created_at"
        )
        .order("created_at", { ascending: false }),
      Promise.resolve(
        supabaseAdmin
          .from("budget_cycles")
          ?.select("id, name, start_date, end_date, budget_limit, is_active")
          ?.order("start_date", { ascending: true })
      ).catch(() => ({ data: [] as BudgetCycle[], error: null })),
    ]);

    // Серверний розрахунок середніх витрат по всіх попередніх циклах у базі для Runway
    const allCycles = ((cyclesRes?.data || []) as BudgetCycle[]).filter((c) =>
      Boolean(c.start_date)
    );
    const activeCycle = allCycles.find((c) => c.is_active) || null;
    const previousCycles = allCycles.filter(
      (c) =>
        !c.is_active && (activeCycle?.id == null || c.id !== activeCycle.id)
    );

    let historicalRunway = {
      averageCycleSpend: 0,
      completedCyclesCount: 0,
    };

    if (previousCycles.length > 0) {
      const startMsList = previousCycles
        .map((c) => new Date(c.start_date).getTime())
        .filter((ms) => !Number.isNaN(ms));
      const endMsList = previousCycles
        .map((c) =>
          c.end_date
            ? new Date(c.end_date).getTime()
            : new Date(c.start_date).getTime() +
              DEFAULT_CYCLE_DURATION_DAYS * 24 * 60 * 60 * 1000
        )
        .filter((ms) => !Number.isNaN(ms));

      if (startMsList.length > 0 && endMsList.length > 0) {
        const minStartIso = new Date(Math.min(...startMsList)).toISOString();
        const maxEndIso = new Date(Math.max(...endMsList)).toISOString();

        const historicalExpenses: Array<{
          amount: number;
          created_at: string;
          type: "expense";
          exclude_from_budget: boolean;
          deleted_at: null;
        }> = [];

        const CHUNK_SIZE = 1000;
        let offset = 0;
        // Пагінація гарантує врахування всіх попередніх циклів незалежно від кількості транзакцій у БД
        while (offset < 20000) {
          const txQuery = supabaseAdmin
            .from("transactions")
            ?.select("amount, created_at")
            ?.eq("type", "expense")
            ?.eq("exclude_from_budget", false)
            ?.is("deleted_at", null)
            ?.gte("created_at", minStartIso)
            ?.lte("created_at", maxEndIso)
            ?.range(offset, offset + CHUNK_SIZE - 1);

          if (!txQuery) break;
          const { data: chunk, error: chunkErr } = await txQuery;
          if (chunkErr || !chunk || chunk.length === 0) break;

          for (const row of chunk as Array<{
            amount: number;
            created_at: string;
          }>) {
            historicalExpenses.push({
              amount: Number(row.amount) || 0,
              created_at: row.created_at,
              type: "expense",
              exclude_from_budget: false,
              deleted_at: null,
            });
          }

          if (chunk.length < CHUNK_SIZE) break;
          offset += chunk.length;
        }

        historicalRunway = calculateAveragePreviousCyclesSpend(
          allCycles,
          historicalExpenses,
          activeCycle
        );
      }
    }

    // Обробка вішліста та охолодження імпульсивних покупок
    const now = new Date();
    const rawWishlist = (wishlistRes.data || []) as WishlistItem[];
    const wishlistItems = rawWishlist.map((item) => {
      if (item.status === "cooling" && new Date(item.cooling_end_date) <= now) {
        return { ...item, status: "ready" as const };
      }
      return item;
    });

    const wishlistSavedAmount = Math.round(
      wishlistItems
        .filter((i) => i.status === "saved")
        .reduce(
          (sum, i) =>
            sum +
            convertToUah(Number(i.estimated_price || 0), i.currency, rates),
          0
        )
    );
    const coolingCount = wishlistItems.filter(
      (i) => i.status === "cooling"
    ).length;
    const readyCount = wishlistItems.filter((i) => i.status === "ready").length;
    const pendingAmount = Math.round(
      wishlistItems
        .filter((i) => i.status === "cooling" || i.status === "ready")
        .reduce(
          (sum, i) =>
            sum +
            convertToUah(Number(i.estimated_price || 0), i.currency, rates),
          0
        )
    );

    // Обробка вартості за використання (Cost-per-use ROI, без фейкового ROI при 0 використань)
    let totalInvested = 0;
    let totalMoneySaved = 0;
    const rawCpu = (costPerUseRes.data || []) as CostPerUseItem[];
    const cpuItems = rawCpu.map((item) => {
      const price = Number(item.purchase_price || 0);
      const uses = Math.max(0, Number(item.total_uses ?? 0));
      const currentCost =
        uses > 0
          ? Math.round((price / uses) * 100) / 100
          : Math.round(price * 100) / 100;
      totalInvested += convertToUah(price, item.currency, rates);

      let moneySaved = 0;
      let roiPercent = 0;

      if (
        uses > 0 &&
        price > 0 &&
        item.benchmark_cost_per_use &&
        Number(item.benchmark_cost_per_use) > 0
      ) {
        const benchmark = Number(item.benchmark_cost_per_use);
        const totalBenchmarkValue = benchmark * uses;
        moneySaved = Math.max(0, totalBenchmarkValue - price);
        roiPercent = Math.round((totalBenchmarkValue / price) * 100);
        totalMoneySaved += convertToUah(moneySaved, item.currency, rates);
      }

      return {
        ...item,
        current_cost_per_use: currentCost,
        money_saved: moneySaved,
        roi_percent: roiPercent,
      };
    });

    // Мапа категорійних лімітів
    const categoryBudgetsMap: Record<string, number> = {};
    ((catBudgetsRes.data || []) as CategoryBudget[]).forEach((b) => {
      categoryBudgetsMap[b.category_name] = Number(b.monthly_limit);
    });

    const reqCache =
      req?.headers?.get("cache-control") || req?.headers?.get("pragma") || "";
    const isNoCache =
      reqCache.includes("no-cache") || reqCache.includes("no-store");

    return NextResponse.json(
      {
        success: true,
        goals: goalsRes.data || [],
        investments: investRes.data || [],
        budgets: catBudgetsRes.data || [],
        categoryBudgets: categoryBudgetsMap,
        rates,
        wishlist: {
          items: wishlistItems,
          metrics: {
            saved_amount: wishlistSavedAmount,
            cooling_count: coolingCount,
            ready_count: readyCount,
            pending_amount: pendingAmount,
          },
        },
        costPerUse: {
          items: cpuItems,
          metrics: {
            total_tracked_assets: cpuItems.length,
            total_invested: Math.round(totalInvested),
            total_money_saved: Math.round(totalMoneySaved),
          },
        },
        historicalRunway,
      },
      {
        headers: {
          "Cache-Control": isNoCache
            ? "private, no-cache, no-store, max-age=0, must-revalidate"
            : "private, max-age=60, stale-while-revalidate=300",
        },
      }
    );
  } catch (error: unknown) {
    console.error("[API wealth/summary GET error]:", error);
    return NextResponse.json(
      { error: getSafeErrorMessage(error) },
      { status: 500 }
    );
  }
}
