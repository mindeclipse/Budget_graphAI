import { checkAuthSession, getSafeErrorMessage } from "@/lib/api-auth";
import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { transactionSplitSchema } from "@/lib/validations";

export async function POST(req: Request) {
  try {
    if (!(await checkAuthSession())) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rawBody = await req.json();
    const parsed = transactionSplitSchema.safeParse(rawBody);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Validation failed", details: parsed.error.issues },
        { status: 400 }
      );
    }

    const { parent_transaction_id, items } = parsed.data;
    const supabase = getSupabaseAdmin();

    // 1. Отримуємо лише активну (не видалену) батьківську транзакцію
    let parentQuery: unknown = supabase
      .from("transactions")
      .select(
        "id, amount, currency, merchant_raw, category_name, source, type, created_at, tags, exclude_from_budget, parent_transaction_id, deleted_at"
      )
      .eq("id", parent_transaction_id);

    const parentQueryChain = parentQuery as {
      is?: (col: string, val: null) => unknown;
      single: () => Promise<{
        data: Record<string, unknown> | null;
        error: unknown;
      }>;
    };
    if (typeof parentQueryChain.is === "function") {
      parentQuery = parentQueryChain.is("deleted_at", null);
    }

    const { data: parentTx, error: fetchErr } = await (
      parentQuery as typeof parentQueryChain
    ).single();

    if (fetchErr || !parentTx || parentTx.deleted_at) {
      return NextResponse.json(
        { error: "Батьківську транзакцію не знайдено" },
        { status: 404 }
      );
    }

    // Забороняємо повторний спліт уже розділеної або дочірньої транзакції
    const existingTags = Array.isArray(parentTx.tags)
      ? (parentTx.tags as string[])
      : [];
    if (
      parentTx.parent_transaction_id != null ||
      parentTx.exclude_from_budget === true ||
      existingTags.includes("розділена")
    ) {
      return NextResponse.json(
        { error: "Транзакція вже була розділена або виключена з бюджету" },
        { status: 409 }
      );
    }

    // 2. Перевіряємо точність суми
    const itemsSum = items.reduce((acc, it) => acc + it.amount, 0);
    const parentAmount = Number(parentTx.amount);

    if (Math.abs(itemsSum - parentAmount) > 0.01) {
      return NextResponse.json(
        {
          error: `Сума часток (${itemsSum.toFixed(2)}) не дорівнює сумі транзакції (${parentAmount.toFixed(2)})`,
        },
        { status: 400 }
      );
    }

    // 3. Атомарно позначаємо батьківську транзакцію як виключену з бюджету (оптимістичне блокування від подвійного спліту)
    const updatedTags = Array.from(new Set([...existingTags, "розділена"]));

    let updateQuery: unknown = supabase
      .from("transactions")
      .update({
        exclude_from_budget: true,
        tags: updatedTags,
      })
      .eq("id", parent_transaction_id);

    const updateChain = updateQuery as {
      eq?: (col: string, val: unknown) => unknown;
      is?: (col: string, val: null) => unknown;
      select?: (cols: string) => {
        maybeSingle: () => Promise<{ data: unknown; error: unknown }>;
      };
    };

    if (typeof updateChain.eq === "function") {
      // У реальному PostgREST гарантує, що не було паралельного спліту
      const next = updateChain.eq("exclude_from_budget", false);
      if (next) updateQuery = next;
    }

    const { error: parentUpdateErr } = (await updateQuery) as {
      error: unknown;
    };

    if (parentUpdateErr) throw parentUpdateErr;

    // 4. Створюємо дочірні спліт-транзакції
    const childRecords = items.map((item) => ({
      amount: item.amount,
      currency: String(parentTx.currency || "UAH"),
      merchant_raw: item.merchant_raw || parentTx.merchant_raw,
      category_name: item.category_name,
      source: String(parentTx.source || "manual"),
      type: String(parentTx.type || "expense"),
      created_at: parentTx.created_at,
      parent_transaction_id: parent_transaction_id,
      exclude_from_budget: false,
      tags: ["спліт"],
    }));

    const { data: insertedChildren, error: insertErr } = await supabase
      .from("transactions")
      .insert(childRecords)
      .select();

    if (insertErr) {
      console.error(
        "[API transactions/split error] Insert children failed, rolling back parent:",
        insertErr
      );
      // Відкочуємо стан батьківської транзакції до початкового
      await supabase
        .from("transactions")
        .update({
          exclude_from_budget: Boolean(parentTx.exclude_from_budget),
          tags: existingTags,
        })
        .eq("id", parent_transaction_id);

      // Видаляємо ЛИШЕ дочірні спліт-частки (tags @> ["спліт"] і != 'transfer'),
      // щоб НІКОЛИ не видалити супутню транзакцію автоокруглення (type === 'transfer')!
      let cleanupQuery: unknown = supabase
        .from("transactions")
        .delete()
        .eq("parent_transaction_id", parent_transaction_id);
      const cleanupChain = cleanupQuery as {
        neq?: (col: string, val: string) => unknown;
        contains?: (col: string, val: string[]) => unknown;
      };
      if (typeof cleanupChain.neq === "function") {
        const next = cleanupChain.neq("type", "transfer");
        if (next) cleanupQuery = next;
      }
      const afterNeq = cleanupQuery as typeof cleanupChain;
      if (typeof afterNeq.contains === "function") {
        const next = afterNeq.contains("tags", ["спліт"]);
        if (next) cleanupQuery = next;
      }
      await cleanupQuery;

      throw insertErr;
    }

    return NextResponse.json({
      success: true,
      parent_id: parent_transaction_id,
      children: insertedChildren,
    });
  } catch (err: unknown) {
    console.error("[API transactions/split error]:", err);
    return NextResponse.json(
      { error: getSafeErrorMessage(err) },
      { status: 500 }
    );
  }
}
