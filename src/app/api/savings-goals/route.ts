import { checkAuthSession, getSafeErrorMessage } from "@/lib/api-auth";
import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { savingsGoalSchema, savingsGoalUpdateSchema } from "@/lib/validations";
import { adjustSavingsGoalBalance } from "@/lib/roundup-utils";
import { z } from "zod";

const depositActionSchema = z.object({
  action: z.literal("deposit"),
  goal_id: z.number().int().positive(),
  amount: z.number().positive("Сума поповнення має бути більшою за нуль"),
});

export async function GET() {
  try {
    if (!(await checkAuthSession())) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const supabaseAdmin = getSupabaseAdmin();
    const { data, error } = await supabaseAdmin
      .from("savings_goals")
      .select(
        "id, name, current_amount, target_amount, currency, target_date, created_at"
      )
      .order("id", { ascending: true });

    if (error) throw error;
    return NextResponse.json(
      { goals: data || [] },
      {
        headers: {
          "Cache-Control":
            "private, no-cache, no-store, max-age=0, must-revalidate",
        },
      }
    );
  } catch (error: unknown) {
    console.error("[API savings-goals GET error]:", error);
    return NextResponse.json(
      { error: getSafeErrorMessage(error) },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    if (!(await checkAuthSession())) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rawBody = await req.json();

    // Перевірка на дію "deposit" (атомарне поповнення скарбнички через RPC)
    const depositParsed = depositActionSchema.safeParse(rawBody);
    if (depositParsed.success) {
      const { goal_id, amount } = depositParsed.data;
      const supabaseAdmin = getSupabaseAdmin();

      const { data: currentGoal, error: fetchErr } = await supabaseAdmin
        .from("savings_goals")
        .select("*")
        .eq("id", goal_id)
        .single();

      if (fetchErr || !currentGoal) {
        return NextResponse.json(
          { error: "Скарбничку не знайдено" },
          { status: 404 }
        );
      }

      const adj = await adjustSavingsGoalBalance(
        supabaseAdmin,
        goal_id,
        Number(currentGoal.current_amount || 0),
        amount
      );
      if (!adj.updated) {
        throw new Error("Не вдалося оновити баланс скарбнички");
      }

      const { data: refreshedGoal } = await supabaseAdmin
        .from("savings_goals")
        .select("*")
        .eq("id", goal_id)
        .single();

      return NextResponse.json({
        success: true,
        goal: refreshedGoal || {
          ...currentGoal,
          current_amount: adj.newBalance,
        },
      });
    }

    // Звичайне створення нової цілі
    const parsed = savingsGoalSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Validation failed", details: parsed.error.issues },
        { status: 400 }
      );
    }

    const supabaseAdmin = getSupabaseAdmin();
    const insertPayload = {
      ...parsed.data,
      target_amount: parsed.data.target_amount ?? null,
    };

    const { data, error } = await supabaseAdmin
      .from("savings_goals")
      .insert([insertPayload])
      .select()
      .single();

    if (error) {
      if (error.code === "23502") {
        return NextResponse.json(
          {
            error:
              "Схема бази даних потребує оновлення міграції для скарбничок без фіксованої цілі.",
          },
          { status: 400 }
        );
      }
      throw error;
    }

    return NextResponse.json({ success: true, goal: data });
  } catch (error: unknown) {
    console.error("[API savings-goals POST error]:", error);
    return NextResponse.json(
      { error: getSafeErrorMessage(error) },
      { status: 500 }
    );
  }
}

export async function PATCH(req: Request) {
  try {
    if (!(await checkAuthSession())) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rawBody = await req.json();
    const parsed = savingsGoalUpdateSchema.safeParse(rawBody);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Validation failed", details: parsed.error.issues },
        { status: 400 }
      );
    }

    const { id, ...updateData } = parsed.data;
    const supabaseAdmin = getSupabaseAdmin();

    const updatePayload = {
      ...updateData,
      ...(updateData.target_amount !== undefined
        ? { target_amount: updateData.target_amount ?? null }
        : {}),
    };

    const { data, error } = await supabaseAdmin
      .from("savings_goals")
      .update(updatePayload)
      .eq("id", id)
      .select()
      .single();

    if (error) {
      if (error.code === "23502") {
        return NextResponse.json(
          {
            error:
              "Схема бази даних потребує оновлення міграції для скарбничок без фіксованої цілі.",
          },
          { status: 400 }
        );
      }
      if (error.code === "PGRST116") {
        return NextResponse.json(
          { error: "Скарбничку не знайдено" },
          { status: 404 }
        );
      }
      throw error;
    }

    return NextResponse.json({ success: true, goal: data });
  } catch (error: unknown) {
    console.error("[API savings-goals PATCH error]:", error);
    return NextResponse.json(
      { error: getSafeErrorMessage(error) },
      { status: 500 }
    );
  }
}

export async function PUT(req: Request) {
  return PATCH(req);
}

export async function DELETE(req: Request) {
  try {
    if (!(await checkAuthSession())) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    const numId = Number(id);

    if (!id || isNaN(numId) || numId <= 0 || !Number.isInteger(numId)) {
      return NextResponse.json(
        { error: "Valid numeric ID is required" },
        { status: 400 }
      );
    }

    const supabaseAdmin = getSupabaseAdmin();
    const { error } = await supabaseAdmin
      .from("savings_goals")
      .delete()
      .eq("id", numId);

    if (error) throw error;

    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    console.error("[API savings-goals DELETE error]:", error);
    return NextResponse.json(
      { error: getSafeErrorMessage(error) },
      { status: 500 }
    );
  }
}
