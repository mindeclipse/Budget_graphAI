import { checkAuthSession, getSafeErrorMessage } from "@/lib/api-auth";
import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { getCommercialRates } from "@/lib/currency";
import { WishlistItem, CostPerUseItem, CategoryBudget } from "@/types/finance";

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
    ]);

    // Обробка вішліста та охолодження імпульсивних покупок
    const now = new Date();
    const rawWishlist = (wishlistRes.data || []) as WishlistItem[];
    const wishlistItems = rawWishlist.map((item) => {
      if (item.status === "cooling" && new Date(item.cooling_end_date) <= now) {
        return { ...item, status: "ready" as const };
      }
      return item;
    });

    const wishlistSavedAmount = wishlistItems
      .filter((i) => i.status === "saved")
      .reduce((sum, i) => sum + Number(i.estimated_price || 0), 0);
    const coolingCount = wishlistItems.filter(
      (i) => i.status === "cooling"
    ).length;
    const readyCount = wishlistItems.filter((i) => i.status === "ready").length;
    const pendingAmount = wishlistItems
      .filter((i) => i.status === "cooling" || i.status === "ready")
      .reduce((sum, i) => sum + Number(i.estimated_price || 0), 0);

    // Обробка вартості за використання (Cost-per-use ROI)
    let totalInvested = 0;
    let totalMoneySaved = 0;
    const rawCpu = (costPerUseRes.data || []) as CostPerUseItem[];
    const cpuItems = rawCpu.map((item) => {
      const price = Number(item.purchase_price || 0);
      const uses = Math.max(1, Number(item.total_uses || 1));
      const currentCost = Math.round((price / uses) * 100) / 100;
      totalInvested += price;

      let moneySaved = 0;
      let roiPercent = 0;

      if (
        item.benchmark_cost_per_use &&
        Number(item.benchmark_cost_per_use) > 0
      ) {
        const benchmark = Number(item.benchmark_cost_per_use);
        const totalBenchmarkValue = benchmark * uses;
        moneySaved = Math.max(0, totalBenchmarkValue - price);
        roiPercent = Math.round((totalBenchmarkValue / price) * 100);
        totalMoneySaved += moneySaved;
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
            total_invested: totalInvested,
            total_money_saved: Math.round(totalMoneySaved),
          },
        },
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
