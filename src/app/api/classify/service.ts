import { SupabaseClient } from "@supabase/supabase-js";
import { cleanMerchantRaw, matchMerchantRule } from "@/lib/normalize";
import {
  getGeminiClient,
  GEMINI_MODELS,
  getThinkingConfigForModel,
  getOptionalTemperatureConfig,
} from "@/lib/gemini";
import { sanitizePromptText } from "@/lib/ai-context/sanitize";
import { CATEGORIES, INCOME_CATEGORIES } from "@/constants/categories";
import { getFastMerchantMatch } from "./heuristics";
import { classifySchema, CLASSIFY_SYSTEM_INSTRUCTION } from "./schemas";

const ALLOWED_CATEGORIES_SET = new Set<string>([
  ...CATEGORIES,
  ...INCOME_CATEGORIES,
]);

export interface ClassificationResult {
  cleanTitle: string;
  categoryName: string;
  classificationSource:
    "fast_heuristics" | "rule_engine" | "gemini_ai" | "fallback";
  cleaned: string;
}

export async function classifyMerchant(
  supabaseAdmin: SupabaseClient,
  rawMerchant: string,
  amount: number
): Promise<ClassificationResult> {
  const cleaned = cleanMerchantRaw(rawMerchant);
  let cleanTitle = cleaned;
  let categoryName = "Інше";
  let classificationSource: ClassificationResult["classificationSource"] =
    "fallback";

  // --- ЕШЕЛОН 0: Користувацькі правила merchant_rules (вищий пріоритет над хардкод-евристиками) ---
  try {
    const { data: rules } = await supabaseAdmin
      .from("merchant_rules")
      .select("pattern, clean_merchant, category_name");

    if (rules && rules.length > 0) {
      const matchedRule = matchMerchantRule(rules, rawMerchant, cleaned);

      if (matchedRule) {
        return {
          cleanTitle: matchedRule.clean_merchant || cleaned,
          categoryName: matchedRule.category_name || "Інше",
          classificationSource: "rule_engine",
          cleaned,
        };
      }
    }
  } catch (ruleErr) {
    console.warn(
      "[Classify] merchant_rules lookup failed, continuing:",
      ruleErr
    );
  }

  // --- ЕШЕЛОН 1: Миттєве евристичне розпізнавання популярних українських мерчантів (0 мс) ---
  const fastMatched = getFastMerchantMatch(rawMerchant, cleaned);
  if (fastMatched) {
    return {
      cleanTitle: fastMatched.cleanTitle,
      categoryName: fastMatched.categoryName,
      classificationSource: "fast_heuristics",
      cleaned,
    };
  }

  // --- ЕШЕЛОН 2: Gemini API, якщо правило не спрацювало ---
  const safeRawMerchant = sanitizePromptText(rawMerchant, 150);
  const safeCleaned = sanitizePromptText(cleaned, 150);
  const prompt = `Мерчант: "${safeRawMerchant}". Очищений вигляд: "${safeCleaned}". Сума: ${amount || 0} ₴`;

  try {
    const ai = getGeminiClient();
    const callTimeoutMs = 10_000;
    const buildConfig = (model: string) => {
      const abortSignal =
        typeof AbortSignal !== "undefined" &&
        typeof AbortSignal.timeout === "function"
          ? AbortSignal.timeout(callTimeoutMs)
          : undefined;
      return {
        systemInstruction: CLASSIFY_SYSTEM_INSTRUCTION,
        responseMimeType: "application/json",
        responseSchema: classifySchema,
        ...getOptionalTemperatureConfig(model, 0.1),
        maxOutputTokens: 1024,
        ...(abortSignal ? { abortSignal } : {}),
        httpOptions: { timeout: callTimeoutMs },
        thinkingConfig: getThinkingConfigForModel(model),
      };
    };

    let response;
    try {
      response = await ai.models.generateContent({
        model: GEMINI_MODELS.CLASSIFICATION,
        contents: prompt,
        config: buildConfig(GEMINI_MODELS.CLASSIFICATION),
      });
    } catch (primaryErr) {
      console.warn(
        `Primary classification model ${GEMINI_MODELS.CLASSIFICATION} failed, falling back to ${GEMINI_MODELS.NEXT_GEN}:`,
        primaryErr
      );
      response = await ai.models.generateContent({
        model: GEMINI_MODELS.NEXT_GEN,
        contents: prompt,
        config: buildConfig(GEMINI_MODELS.NEXT_GEN),
      });
    }

    const parsed = JSON.parse(response.text || "{}");
    const rawCleanTitle =
      typeof parsed.cleanTitle === "string" && parsed.cleanTitle.trim()
        ? sanitizePromptText(parsed.cleanTitle, 150) || cleaned
        : cleaned;
    const rawCategoryName =
      typeof parsed.categoryName === "string" ? parsed.categoryName.trim() : "";

    cleanTitle = rawCleanTitle;
    // Валідація категорії від AI по allowlist (захист від prompt-injection отруєння merchant_rules)
    categoryName = ALLOWED_CATEGORIES_SET.has(rawCategoryName)
      ? rawCategoryName
      : "Інше";
    classificationSource = "gemini_ai";

    // Кешуємо нове правило в базу (лише з валідною категорією)
    const patternToSave = cleanMerchantRaw(rawMerchant || cleaned)
      .trim()
      .toLowerCase();

    if (patternToSave && ALLOWED_CATEGORIES_SET.has(categoryName)) {
      const { data: existingRule } = await supabaseAdmin
        .from("merchant_rules")
        .select("id")
        .eq("pattern", patternToSave)
        .maybeSingle();

      if (existingRule) {
        await supabaseAdmin
          .from("merchant_rules")
          .update({
            pattern: patternToSave,
            clean_merchant: cleanTitle,
            category_name: categoryName,
          })
          .eq("id", existingRule.id);
      } else {
        await supabaseAdmin.from("merchant_rules").insert({
          pattern: patternToSave,
          clean_merchant: cleanTitle,
          category_name: categoryName,
        });
      }
    }
  } catch (aiErr) {
    console.error("Gemini classification failed, using fallbacks:", aiErr);
  }

  return {
    cleanTitle,
    categoryName,
    classificationSource,
    cleaned,
  };
}
