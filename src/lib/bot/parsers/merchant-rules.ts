import { CategoryType } from "@/constants/categories";
import { normalizeCategory } from "@/lib/bot/formatters";
import {
  cleanMerchantRaw,
  matchMerchantRule,
  MerchantRuleCandidate,
} from "@/lib/normalize";

interface MerchantRulesTableClient {
  from: (table: string) => {
    select: (columns: string) =>
      | PromiseLike<{
          data?: MerchantRuleCandidate[] | null;
        }>
      | { data?: MerchantRuleCandidate[] | null };
  };
}

/**
 * Застосовує правила користувача з таблиці merchant_rules
 */
export async function applyMerchantRules(
  merchantRaw: string,
  supabaseAdmin: MerchantRulesTableClient
): Promise<{
  merchant: string;
  category?: CategoryType;
  ruleMatched: boolean;
}> {
  try {
    const cleaned = cleanMerchantRaw(merchantRaw);
    const { data: rules } = await supabaseAdmin
      .from("merchant_rules")
      .select("pattern, clean_merchant, category_name");

    const matched = matchMerchantRule(rules, merchantRaw, cleaned);
    if (matched) {
      return {
        merchant:
          matched.clean_merchant || matched.normalized_name || merchantRaw,
        category: matched.category_name
          ? normalizeCategory(matched.category_name)
          : undefined,
        ruleMatched: true,
      };
    }
  } catch (err) {
    console.error("[Telegram Bot] Merchant rules query error:", err);
  }

  return { merchant: merchantRaw, ruleMatched: false };
}
