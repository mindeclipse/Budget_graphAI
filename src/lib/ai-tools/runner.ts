import { Content, GoogleGenAI } from "@google/genai";
import { SupabaseClient } from "@supabase/supabase-js";
import { SupportedGeminiModel } from "@/types/ai";
import { getThinkingConfigForModel } from "@/lib/gemini";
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
  logPrefix?: string;
}

export interface RunGeminiToolLoopResult {
  text: string;
  usedModel: SupportedGeminiModel;
  modelFallbackOccurred: boolean;
  usedTools: string[];
}

/**
 * Запускає запит до Gemini із підтримкою Function Calling (до maxToolRounds ітерацій)
 * та автоматичним fallback по каскаду моделей.
 */
export async function runGeminiToolLoop({
  ai,
  supabase,
  candidateModels,
  systemInstruction,
  initialContents,
  temperature = 0.3,
  maxOutputTokens = 1400,
  maxToolRounds = 3,
  logPrefix = "[AI Tools]",
}: RunGeminiToolLoopParams): Promise<RunGeminiToolLoopResult | null> {
  const targetModel = candidateModels[0];

  for (const model of candidateModels) {
    try {
      const conversation: Content[] = initialContents.map((c) => ({
        role: c.role,
        parts: c.parts ? [...c.parts] : [],
      }));
      const usedToolLabels = new Set<string>();

      for (let round = 0; round <= maxToolRounds; round++) {
        const allowTools = round < maxToolRounds;
        const response = await ai.models.generateContent({
          model,
          contents: conversation,
          config: {
            systemInstruction,
            temperature,
            maxOutputTokens,
            ...(allowTools
              ? { tools: [{ functionDeclarations: AI_TOOL_DECLARATIONS }] }
              : {}),
            ...(typeof getThinkingConfigForModel === "function"
              ? { thinkingConfig: getThinkingConfigForModel(model) }
              : {}),
          },
        });

        const calls = response.functionCalls;
        if (allowTools && Array.isArray(calls) && calls.length > 0) {
          // Зберігаємо оригінальний content моделі (включаючи thought signatures, якщо є)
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
            calls.map(async (fc) => {
              const name = fc.name || "unknown";
              const label = AI_TOOL_LABELS[name];
              if (label) usedToolLabels.add(label);

              const result = await executeAiTool(
                name,
                (fc.args as Record<string, unknown>) || {},
                supabase
              );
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
          return {
            text,
            usedModel: model,
            modelFallbackOccurred: model !== targetModel,
            usedTools: Array.from(usedToolLabels),
          };
        }

        break;
      }
    } catch (err) {
      console.warn(
        `${logPrefix} Model ${model} failed:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  return null;
}
