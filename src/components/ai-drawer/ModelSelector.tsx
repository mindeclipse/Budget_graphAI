"use client";

import React from "react";
import { Zap } from "lucide-react";
import { SupportedGeminiModel } from "@/types/ai";
import { GEMINI_MODEL_OPTIONS } from "@/constants/gemini-models";

interface ModelSelectorProps {
  selectedModel: SupportedGeminiModel;
  onModelChange: (model: SupportedGeminiModel) => void;
}

export function ModelSelector({
  selectedModel,
  onModelChange,
}: ModelSelectorProps) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-900/50 p-1.5">
      <div className="flex items-center gap-1.5 pl-2 text-[11px] font-medium text-zinc-400">
        <Zap size={12} className="text-purple-400" />
        <span>Модель Gemini:</span>
      </div>
      <div className="flex flex-wrap gap-1">
        {GEMINI_MODEL_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => onModelChange(opt.id)}
            className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-all ${
              selectedModel === opt.id
                ? "border border-purple-500/30 bg-zinc-800 text-purple-300 shadow-xs"
                : "text-zinc-500 hover:text-zinc-300"
            }`}
          >
            {opt.shortLabel}
          </button>
        ))}
      </div>
    </div>
  );
}
