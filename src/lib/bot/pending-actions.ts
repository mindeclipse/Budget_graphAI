import { SupabaseClient } from "@supabase/supabase-js";

export type TelegramPendingActionType =
  | "attach_receipt"
  | "ai_edit_transaction"
  | "ai_reimbursement_offset"
  | "ai_soft_delete_transaction";

export interface TelegramPendingActionRow<
  T = Record<string, unknown>,
> {
  id: number;
  chat_id: string;
  message_id: number | null;
  action_type: TelegramPendingActionType;
  payload: T;
  status: "pending" | "consumed" | "cancelled" | "expired";
  expires_at: string;
  consumed_at: string | null;
  created_at: string;
}

type DbLike = Pick<SupabaseClient, "from"> & {
  rpc?: SupabaseClient["rpc"];
};

/**
 * Зберігає відкладену дію в БД із TTL та прив'язкою до chat_id.
 */
export async function createTelegramPendingAction<T extends Record<string, unknown>>(
  supabaseAdmin: DbLike,
  params: {
    chatId: string | number;
    messageId?: number | null;
    actionType: TelegramPendingActionType;
    payload: T;
    ttlMinutes?: number;
  }
): Promise<number | null> {
  if (!supabaseAdmin || typeof supabaseAdmin.from !== "function") {
    return null;
  }

  const ttlMs = Math.max(1, Math.min(60, params.ttlMinutes ?? 15)) * 60_000;
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();

  try {
    const { data, error } = await supabaseAdmin
      .from("telegram_pending_actions")
      .insert({
        chat_id: String(params.chatId),
        message_id: params.messageId ?? null,
        action_type: params.actionType,
        payload: params.payload,
        status: "pending",
        expires_at: expiresAt,
      })
      .select("id")
      .single();

    if (error || !data?.id) {
      console.warn("[PendingActions] Failed to insert pending action:", error);
      return null;
    }

    return Number(data.id);
  } catch (err) {
    console.warn("[PendingActions] Exception inserting pending action:", err);
    return null;
  }
}

/**
 * Атомарно споживає pending-дію (одноразово, із перевіркою chat_id та TTL).
 */
export async function consumeTelegramPendingAction<
  T = Record<string, unknown>,
>(
  supabaseAdmin: DbLike,
  id: number,
  chatId: string | number,
  nextStatus: "consumed" | "cancelled" = "consumed"
): Promise<TelegramPendingActionRow<T> | null> {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  if (!supabaseAdmin) return null;

  const chatIdStr = String(chatId);

  if (typeof supabaseAdmin.rpc === "function") {
    const { data, error } = await supabaseAdmin.rpc(
      "consume_telegram_pending_action",
      {
        p_id: id,
        p_chat_id: chatIdStr,
        p_next_status: nextStatus,
      }
    );

    if (error) {
      console.warn("[PendingActions] RPC consume failed:", error);
      return null;
    }

    const row = Array.isArray(data) ? data[0] : data;
    return (row as TelegramPendingActionRow<T> | undefined) ?? null;
  }

  // Fallback для тестів, які мокають лише .from()
  if (typeof supabaseAdmin.from !== "function") return null;

  const { data, error } = await supabaseAdmin
    .from("telegram_pending_actions")
    .update({
      status: nextStatus,
      consumed_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("chat_id", chatIdStr)
    .eq("status", "pending")
    .gt("expires_at", new Date().toISOString())
    .select()
    .maybeSingle();

  if (error || !data) return null;
  return data as TelegramPendingActionRow<T>;
}
