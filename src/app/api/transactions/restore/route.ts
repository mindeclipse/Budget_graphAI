import { checkAuthSession, getSafeErrorMessage } from "@/lib/api-auth";
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { syncRoundupGoalForParentLifecycle } from "@/lib/roundup-utils";

export async function POST(req: NextRequest) {
  try {
    if (!(await checkAuthSession())) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const { searchParams } = new URL(req.url);
    const id = body.id || searchParams.get("id");
    const numId = Number(id);

    if (!id || isNaN(numId) || numId <= 0 || !Number.isInteger(numId)) {
      return NextResponse.json(
        { error: "Valid numeric Transaction ID required" },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdmin();

    // Повторно зараховуємо супутнє автоокруглення назад у «Фінансову подушку» (до зняття deleted_at з дочірніх)
    await syncRoundupGoalForParentLifecycle(supabase, numId, "reapply");

    const { data, error } = await supabase
      .from("transactions")
      .update({ deleted_at: null })
      .eq("id", numId)
      .select()
      .maybeSingle();

    if (
      error &&
      (error.code === "42703" || error.message?.includes("deleted_at"))
    ) {
      return NextResponse.json(
        { error: "Колонка deleted_at ще не налаштована в базі даних" },
        { status: 400 }
      );
    }

    if (error) {
      console.error("[API restore POST] DB error:", error);
      throw error;
    }

    // Каскадне відновлення: якщо відновлюється батьківська транзакція, відновлюємо всі її дочірні частки
    await supabase
      .from("transactions")
      .update({ deleted_at: null })
      .eq("parent_transaction_id", numId);

    // Якщо відновлюється дочірня транзакція, відновлюємо і батьківську транзакцію, щоб уникнути осиротіння
    if (data?.parent_transaction_id) {
      await supabase
        .from("transactions")
        .update({ deleted_at: null })
        .eq("id", data.parent_transaction_id);
    }

    return NextResponse.json({
      success: true,
      restored: data,
      message: "Транзакцію успішно відновлено з кошика",
    });
  } catch (err: unknown) {
    console.error("Transaction restore POST error:", err);
    return NextResponse.json(
      { error: getSafeErrorMessage(err) },
      { status: 500 }
    );
  }
}
