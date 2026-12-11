import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { checkAuthSession, getSafeErrorMessage } from "@/lib/api-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
};

const categorySchema = z.enum(["investment", "lifestyle", "goal", "rule"]);

const createMemorySchema = z.object({
  category: categorySchema.default("rule"),
  content: z.string().trim().min(3).max(600),
});

const updateMemorySchema = z.object({
  id: z.number().int().positive(),
  category: categorySchema.optional(),
  content: z.string().trim().min(3).max(600).optional(),
  is_active: z.boolean().optional(),
});

export async function GET() {
  try {
    if (!(await checkAuthSession())) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("ai_memories")
      .select(
        "id, category, content, source, is_active, created_at, updated_at"
      )
      .order("is_active", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(50);

    if (error) {
      return NextResponse.json(
        { error: getSafeErrorMessage(error) },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      { memories: data || [] },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return NextResponse.json(
      { error: getSafeErrorMessage(err) },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    if (!(await checkAuthSession())) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }

    const body = await req.json();
    const parsed = createMemorySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Введіть правило довжиною від 3 до 600 символів" },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("ai_memories")
      .insert({
        category: parsed.data.category,
        content: parsed.data.content,
        source: "web",
        is_active: true,
      })
      .select(
        "id, category, content, source, is_active, created_at, updated_at"
      )
      .single();

    if (error) {
      return NextResponse.json(
        { error: getSafeErrorMessage(error) },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      { success: true, memory: data },
      { status: 201, headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return NextResponse.json(
      { error: getSafeErrorMessage(err) },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    if (!(await checkAuthSession())) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }

    const body = await req.json();
    const parsed = updateMemorySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Некоректні дані для оновлення" },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const updates: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    if (parsed.data.category !== undefined) {
      updates.category = parsed.data.category;
    }
    if (parsed.data.content !== undefined) {
      updates.content = parsed.data.content;
    }
    if (parsed.data.is_active !== undefined) {
      updates.is_active = parsed.data.is_active;
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("ai_memories")
      .update(updates)
      .eq("id", parsed.data.id)
      .select(
        "id, category, content, source, is_active, created_at, updated_at"
      )
      .single();

    if (error) {
      return NextResponse.json(
        { error: getSafeErrorMessage(error) },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      { success: true, memory: data },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return NextResponse.json(
      { error: getSafeErrorMessage(err) },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    if (!(await checkAuthSession())) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }

    const idParam = new URL(req.url).searchParams.get("id");
    const id = Number(idParam);
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json(
        { error: "Некоректний ID запису" },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const supabase = getSupabaseAdmin();
    const { error } = await supabase.from("ai_memories").delete().eq("id", id);

    if (error) {
      return NextResponse.json(
        { error: getSafeErrorMessage(error) },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json({ success: true }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return NextResponse.json(
      { error: getSafeErrorMessage(err) },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
