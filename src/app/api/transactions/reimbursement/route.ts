import { NextRequest, NextResponse } from "next/server";
import { checkAuthSession } from "@/lib/api-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { getSafeErrorMessage } from "../auth";
import { transactionReimbursementSchema } from "@/lib/validations";
import {
  applyReimbursementOffset,
  revertReimbursementOffset,
  ReimbursementError,
} from "@/lib/transactions/reimbursement";

export async function POST(req: NextRequest) {
  try {
    if (!(await checkAuthSession())) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rawBody = await req.json();
    const parsed = transactionReimbursementSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Validation failed", details: parsed.error.issues },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdmin();
    if (parsed.data.action === "apply") {
      const result = await applyReimbursementOffset(supabase, {
        expenseTxId: parsed.data.expenseTxId,
        incomeTxId: parsed.data.incomeTxId,
        offsetAmount: parsed.data.offsetAmount,
      });
      return NextResponse.json({ success: true, ...result });
    }

    const result = await revertReimbursementOffset(
      supabase,
      parsed.data.expenseTxId
    );
    return NextResponse.json({ success: true, ...result });
  } catch (err: unknown) {
    if (err instanceof ReimbursementError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("[API reimbursement POST] Error:", err);
    return NextResponse.json(
      { error: getSafeErrorMessage(err) },
      { status: 500 }
    );
  }
}
