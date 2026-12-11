"use client";

import React, { RefObject } from "react";
import { MessageSquare, Bot, User, RefreshCw } from "lucide-react";
import { ChatMessage } from "@/types/ai";

interface AdvisorChatFeedProps {
  messages: ChatMessage[];
  isSendingChat: boolean;
  chatEndRef: RefObject<HTMLDivElement | null>;
  quickQuestions: string[];
  onSelectQuickQuestion: (question: string) => void;
}

function renderInlineMarkdown(text: string): React.ReactNode[] {
  // 1. `код` має найвищий пріоритет, потім **жирний**, потім *курсив* (не чіпає 10 * 5 = 50)
  const tokens = text.split(
    /(`[^`\n]+`|\*\*[^*\n]+?\*\*|\*[^\s*\n](?:[^*\n]*?[^\s*\n])?\*)/g
  );
  return tokens.map((token, idx) => {
    if (token.startsWith("`") && token.endsWith("`") && token.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-zinc-800/90 px-1 py-0.5 font-mono text-[11px] text-purple-200"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    if (token.startsWith("**") && token.endsWith("**") && token.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-white">
          {token.slice(2, -2)}
        </strong>
      );
    }
    if (token.startsWith("*") && token.endsWith("*") && token.length > 2) {
      return (
        <em key={idx} className="text-zinc-100 italic">
          {token.slice(1, -1)}
        </em>
      );
    }
    return <span key={idx}>{token}</span>;
  });
}

function FormattedMessageText({ content }: { content: string }) {
  const lines = content.split("\n");

  return (
    <div className="space-y-1">
      {lines.map((line, lineIdx) => {
        const trimmed = line.trim();
        if (!trimmed) {
          return <div key={lineIdx} className="h-1" />;
        }

        // Горизонтальний розділювач ---
        if (/^[-_*]{3,}$/.test(trimmed)) {
          return <hr key={lineIdx} className="my-2 border-zinc-800/80" />;
        }

        // Заголовки # .. ######
        const headingMatch = trimmed.match(/^#{1,6}\s+(.+)$/);
        if (headingMatch) {
          return (
            <p key={lineIdx} className="pt-1 font-semibold text-white">
              {renderInlineMarkdown(headingMatch[1])}
            </p>
          );
        }

        const isBullet = /^[*•-]\s+/.test(trimmed);
        if (isBullet) {
          const textToFormat = trimmed.replace(/^[*•-]\s+/, "");
          return (
            <div key={lineIdx} className="flex items-start gap-1.5 pl-1">
              <span className="mt-1 text-[8px] leading-none text-purple-400 select-none">
                •
              </span>
              <span className="flex-1">
                {renderInlineMarkdown(textToFormat)}
              </span>
            </div>
          );
        }

        const numberedMatch = trimmed.match(/^(\d+\.)\s+(.+)$/);
        if (numberedMatch) {
          return (
            <div key={lineIdx} className="flex items-start gap-1.5 pl-0.5">
              <span className="font-semibold text-purple-300 select-none">
                {numberedMatch[1]}
              </span>
              <span className="flex-1">
                {renderInlineMarkdown(numberedMatch[2])}
              </span>
            </div>
          );
        }

        return <p key={lineIdx}>{renderInlineMarkdown(line)}</p>;
      })}
    </div>
  );
}

export function AdvisorChatFeed({
  messages,
  isSendingChat,
  chatEndRef,
  quickQuestions,
  onSelectQuickQuestion,
}: AdvisorChatFeedProps) {
  return (
    <div className="rounded-2xl border border-purple-900/30 bg-purple-950/10 p-3.5">
      <div className="mb-2.5 flex items-center justify-between border-b border-purple-900/20 pb-2">
        <div className="flex items-center gap-1.5">
          <MessageSquare size={13} className="text-purple-400" />
          <span className="text-xs font-bold tracking-wide text-zinc-200 uppercase">
            Живий діалог з радником
          </span>
        </div>
        <span className="rounded-full bg-purple-500/10 px-2 py-0.5 text-[10px] font-medium text-purple-300">
          Запитай про будь-яку покупку
        </span>
      </div>

      {/* Стрічка повідомлень */}
      <div className="space-y-2.5">
        {messages.length === 0 ? (
          <div className="flex items-start gap-2 rounded-xl bg-zinc-900/40 p-2.5 text-xs text-zinc-400">
            <Bot size={15} className="mt-0.5 shrink-0 text-purple-400" />
            <p className="leading-relaxed">
              Привіт! Я проаналізував твій фінансовий цикл. Запитай мене, чи
              вкладаєшся ти в бюджет, чи можна зробити велику покупку, або як
              оптимізувати витрати.
            </p>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex items-start gap-2 ${
                msg.role === "user" ? "justify-end" : "justify-start"
              }`}
            >
              {msg.role === "assistant" && (
                <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-purple-500/30 bg-purple-500/10 text-purple-400">
                  <Bot size={13} />
                </div>
              )}

              <div
                className={`max-w-[85%] rounded-2xl p-3 text-xs leading-relaxed ${
                  msg.role === "user"
                    ? "bg-purple-600 text-white"
                    : "border border-zinc-800 bg-zinc-900/80 text-zinc-200"
                }`}
              >
                {msg.role === "assistant" ? (
                  <FormattedMessageText content={msg.content} />
                ) : (
                  <p className="whitespace-pre-wrap">{msg.content}</p>
                )}
                {(msg.usedModel ||
                  (msg.usedTools && msg.usedTools.length > 0)) && (
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5 border-t border-zinc-800/60 pt-1">
                    {msg.usedTools && msg.usedTools.length > 0 ? (
                      <span className="inline-flex items-center gap-1 rounded-md border border-violet-500/20 bg-violet-500/10 px-1.5 py-0.5 text-[9px] font-medium text-violet-300">
                        🔧 {msg.usedTools.join(" · ")}
                      </span>
                    ) : (
                      <span />
                    )}
                    {msg.usedModel && (
                      <span className="inline-flex items-center gap-1 font-mono text-[9px] text-zinc-500">
                        {msg.modelFallbackOccurred && (
                          <span
                            title="Спрацював автоматичний резерв моделі"
                            className="text-amber-400/80"
                          >
                            ⚡резерв ·
                          </span>
                        )}
                        {msg.usedModel}
                        {typeof msg.durationMs === "number" &&
                          msg.durationMs > 0 && (
                            <span className="text-zinc-600">
                              · {(msg.durationMs / 1000).toFixed(1)}с
                            </span>
                          )}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {msg.role === "user" && (
                <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-zinc-800 text-zinc-300">
                  <User size={13} />
                </div>
              )}
            </div>
          ))
        )}

        {/* Індикатор генерації відповіді */}
        {isSendingChat && (
          <div className="flex items-center gap-2 py-1 text-xs text-purple-400">
            <RefreshCw size={13} className="animate-spin" />
            <span>Радник аналізує бюджет і формує відповідь...</span>
          </div>
        )}

        <div ref={chatEndRef} />
      </div>

      {/* Швидкі чіпси всередині чату */}
      <div className="mt-3 flex flex-wrap gap-1.5 border-t border-purple-900/20 pt-2.5">
        {quickQuestions.map((q, idx) => (
          <button
            key={idx}
            type="button"
            onClick={() => onSelectQuickQuestion(q)}
            disabled={isSendingChat}
            className="rounded-lg border border-zinc-800 bg-zinc-900/60 px-2 py-1 text-[11px] text-zinc-300 transition-all hover:border-purple-500/30 hover:bg-purple-950/30 hover:text-purple-200 disabled:opacity-40"
          >
            {q}
          </button>
        ))}
      </div>
    </div>
  );
}
