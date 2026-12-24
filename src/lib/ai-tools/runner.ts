import { Content, FunctionDeclaration, GoogleGenAI } from "@google/genai";
import { SupabaseClient } from "@supabase/supabase-js";
import { SupportedGeminiModel } from "@/types/ai";
import {
  GEMINI_MODELS,
  getThinkingConfigForModel,
  getOptionalTemperatureConfig,
} from "@/lib/gemini";
import {
  markModelFailure,
  markModelSuccess,
  orderModelsByHealth,
} from "@/lib/gemini-health";
import { AI_TOOL_DECLARATIONS, AI_TOOL_LABELS } from "./declarations";
import { executeAiTool } from "./executor";

export interface RunGeminiToolLoopParams {
  ai: GoogleGenAI;
  supabase: Pick<SupabaseClient, "from">;
  candidateModels: SupportedGeminiModel[];
  systemInstruction: string;
  initialContents: Content[];
  temperature?: number;
  maxOutputTokens?: number;
  maxToolRounds?: number;
  /** Чи дозволяти Function Calling (false у Demo Mode для повної ізоляції від БД). */
  enableTools?: boolean;
  /** Опціональний набір декларацій інструментів (за замовчуванням 8 read-only інструментів). */
  toolDeclarations?: FunctionDeclaration[];
  /** Опціональний виконавець інструментів (за замовчуванням executeAiTool). */
  executeTool?: (
    name: string,
    args: Record<string, unknown>,
    supabase: Pick<SupabaseClient, "from">
  ) => Promise<Record<string, unknown>>;
  /** Опціональні назви інструментів для логів та UI. */
  toolLabels?: Record<string, string>;
  /** Таймаут на один виклик generateContent (мс, за замовчуванням 12 000). */
  perCallTimeoutMs?: number;
  /** Загальний бюджет часу на весь запит із fallback (мс, за замовчуванням 30 000). */
  totalDeadlineMs?: number;
  logPrefix?: string;
}

export interface RunGeminiToolLoopResult {
  text: string;
  usedModel: SupportedGeminiModel;
  modelFallbackOccurred: boolean;
  usedTools: string[];
  durationMs: number;
}

interface CollectedToolResult {
  name: string;
  label: string;
  result: Record<string, unknown>;
}

const FAST_JUMP_THRESHOLD_MS = 6_000;

function buildCarryoverContext(collected: CollectedToolResult[]): string {
  if (collected.length === 0) return "";
  const blocks = collected.map((item) => {
    const serialized = JSON.stringify(item.result);
    const trimmed =
      serialized.length > 3000 ? `${serialized.slice(0, 3000)}…` : serialized;
    return `• [${item.label} (${item.name})]: ${trimmed}`;
  });
  return [
    ``,
    `[УЖЕ ЗІБРАНІ ДАНІ З ІНСТРУМЕНТІВ БД — НЕ викликай ці інструменти повторно, використай ці цифри для відповіді]:`,
    ...blocks,
  ].join("\n");
}

/**
 * Запускає запит до Gemini із підтримкою Function Calling (до maxToolRounds ітерацій),
 * Health/Cooldown трекером, жорстким бюджетом часу (AbortSignal.timeout)
 * та безпечним збереженням результатів інструментів при cross-model fallback (без конфлікту thoughtSignature).
 */
export async function runGeminiToolLoop({
  ai,
  supabase,
  candidateModels,
  systemInstruction,
  initialContents,
  temperature = 0.3,
  maxOutputTokens = 2048,
  maxToolRounds = 2,
  enableTools = true,
  toolDeclarations = AI_TOOL_DECLARATIONS,
  executeTool = executeAiTool,
  toolLabels = AI_TOOL_LABELS,
  perCallTimeoutMs = 20_000,
  totalDeadlineMs = 38_000,
  logPrefix = "[AI Tools]",
}: RunGeminiToolLoopParams): Promise<RunGeminiToolLoopResult | null> {
  const startedAt = Date.now();
  const deadlineAt = startedAt + totalDeadlineMs;
  const targetModel = candidateModels[0];

  const orderedModels = orderModelsByHealth(candidateModels, startedAt);
  const triedModels = new Set<SupportedGeminiModel>();
  const usedToolLabels = new Set<string>();
  const collectedToolResultsMap = new Map<string, CollectedToolResult>();

  for (let i = 0; i < orderedModels.length; i++) {
    const remainingMs = deadlineAt - Date.now();
    if (remainingMs <= 1_500) {
      console.warn(
        `${logPrefix} Total deadline budget exhausted (${totalDeadlineMs}ms)`
      );
      break;
    }

    let model = orderedModels[i];
    let jumpedToFast = false;

    // Якщо часу залишилося < 6 с, одразу стрибаємо на найшвидшу гарантовану модель (Lite)
    if (
      remainingMs < FAST_JUMP_THRESHOLD_MS &&
      model !== GEMINI_MODELS.FAST &&
      !triedModels.has(GEMINI_MODELS.FAST) &&
      candidateModels.includes(GEMINI_MODELS.FAST)
    ) {
      model = GEMINI_MODELS.FAST;
      jumpedToFast = true;
    }

    if (triedModels.has(model)) continue;
    triedModels.add(model);

    try {
      const conversation: Content[] = initialContents.map((c) => ({
        role: c.role,
        parts: c.parts ? [...c.parts] : [],
      }));

      // Якщо попередня модель уже зібрала дані з БД перед збоєм — передаємо їх чисто,
      // без сирих modelContent / thoughtSignature, щоб уникнути 400 INVALID_ARGUMENT
      const collectedList = Array.from(collectedToolResultsMap.values());
      const effectiveSystemInstruction =
        collectedList.length > 0
          ? `${systemInstruction}\n${buildCarryoverContext(collectedList)}`
          : systemInstruction;

      const effectiveMaxRounds = enableTools ? maxToolRounds : 0;

      for (let round = 0; round <= effectiveMaxRounds; round++) {
        const roundRemainingMs = deadlineAt - Date.now();
        if (roundRemainingMs <= 1_000) {
          throw new Error("Total deadline exceeded before round start");
        }

        const allowTools = enableTools && round < effectiveMaxRounds;
        const callTimeoutMs = Math.max(
          1_000,
          Math.min(perCallTimeoutMs, roundRemainingMs)
        );
        const abortSignal =
          typeof AbortSignal !== "undefined" &&
          typeof AbortSignal.timeout === "function"
            ? AbortSignal.timeout(callTimeoutMs)
            : undefined;

        const response = await ai.models.generateContent({
          model,
          contents: conversation,
          config: {
            systemInstruction: effectiveSystemInstruction,
            ...(typeof getOptionalTemperatureConfig === "function"
              ? getOptionalTemperatureConfig(model, temperature)
              : {}),
            maxOutputTokens,
            ...(abortSignal ? { abortSignal } : {}),
            httpOptions: { timeout: callTimeoutMs },
            ...(allowTools
              ? { tools: [{ functionDeclarations: toolDeclarations }] }
              : {}),
            ...(typeof getThinkingConfigForModel === "function"
              ? { thinkingConfig: getThinkingConfigForModel(model) }
              : {}),
          },
        });

        const calls = response.functionCalls;
        if (allowTools && Array.isArray(calls) && calls.length > 0) {
          // Зберігаємо оригінальний content поточної моделі (включаючи thought signatures)
          const modelContent = response.candidates?.[0]?.content;
          if (modelContent && modelContent.parts?.length) {
            conversation.push(modelContent);
          } else {
            conversation.push({
              role: "model",
              parts: calls.map((fc) => ({ functionCall: fc })),
            });
          }

          // Паралельне виконання read-only інструментів
          const toolParts = await Promise.all(
            calls.map(async (fc, callIdx) => {
              const name = fc.name || "unknown";
              const label = toolLabels[name] || name;
              if (toolLabels[name])
                usedToolLabels.add(toolLabels[name]);

              const result = await executeTool(
                name,
                (fc.args as Record<string, unknown>) || {},
                supabase
              );

              if (!("error" in result)) {
                if (toolLabels[name]) {
                  usedToolLabels.add(toolLabels[name]);
                }
                const resultKey = `${name}:${JSON.stringify(fc.args || {})}#${callIdx}`;
                collectedToolResultsMap.set(resultKey, { name, label, result });
              }

              return {
                functionResponse: {
                  name,
                  response: result,
                },
              };
            })
          );

          conversation.push({
            role: "user",
            parts: toolParts,
          });
          continue;
        }

        const text = response.text?.trim();
        if (text) {
          markModelSuccess(model);
          return {
            text,
            usedModel: model,
            modelFallbackOccurred: model !== targetModel,
            usedTools: Array.from(usedToolLabels),
            durationMs: Date.now() - startedAt,
          };
        }

        break;
      }
    } catch (err) {
      const errorKind = markModelFailure(model, err);
      console.warn(
        `${logPrefix} Model ${model} failed (${errorKind}, ${Date.now() - startedAt}ms):`,
        err instanceof Error ? err.message : err
      );
      if (jumpedToFast) {
        break;
      }
    }
  }

  return null;
}
