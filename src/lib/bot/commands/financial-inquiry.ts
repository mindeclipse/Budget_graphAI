import { SupabaseClient } from "@supabase/supabase-js";
import { TelegramReplyMarkup } from "@/lib/telegram";
import {
  loadFinancialAssistantContext,
  generateFinancialAssistantResponse,
} from "@/lib/financial-ai-assistant";

/**
 * Обробник фінансового запиту природною мовою через AI
 */
export async function handleTelegramFinancialInquiry(
  query: string,
  supabaseAdmin:
    Pick<SupabaseClient, "from"> | { from: (table: string) => unknown },
  now: Date = new Date()
): Promise<{ replyHtml: string; replyMarkup: TelegramReplyMarkup }> {
  const context = await loadFinancialAssistantContext(
    supabaseAdmin as SupabaseClient,
    now
  );
  return generateFinancialAssistantResponse(
    query,
    context,
    supabaseAdmin as SupabaseClient
  );
}
