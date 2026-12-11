"use client";

import React, {
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
} from "react";
import { X, Sparkles, Brain } from "lucide-react";
import { ChatMessage } from "@/types/ai";
import { generateDynamicQuickPrompts } from "@/lib/client-proactive-alerts";
import { ModalShell } from "@/components/ui/ModalShell";
import {
  AIAnalysisDrawerProps,
  ModelSelector,
  AnalysisReportBody,
  AdvisorChatFeed,
  AdvisorChatInput,
} from "./ai-drawer";

export type { AIAnalysisDrawerProps } from "./ai-drawer";

export function AIAnalysisDrawer({
  isOpen,
  onClose,
  analysis,
  isLoading,
  selectedModel,
  onModelChange,
  onReanalyze: _onReanalyze,
  initialPrompt,
  financialContext,
  onOpenAiMemory,
}: AIAnalysisDrawerProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [isSendingChat, setIsSendingChat] = useState(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const lastSentPromptRef = useRef<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const dynamicQuickQuestions = useMemo(() => {
    const upcomingSub = financialContext?.upcomingSubscriptions?.[0];
    return generateDynamicQuickPrompts({
      remaining: financialContext?.remaining,
      safeDailySpend: financialContext?.safeDailySpend,
      daysRemaining: financialContext?.daysRemaining,
      topCategoryName: financialContext?.topCategories?.[0]?.name,
      upcomingSubscription: upcomingSub
        ? {
            title: upcomingSub.title,
            amount: upcomingSub.amount,
            currency: upcomingSub.currency,
            daysRemaining: upcomingSub.daysRemaining,
          }
        : undefined,
      wishlistCount: financialContext?.wishlistCount,
    });
  }, [financialContext]);

  // Плавний скрол до останнього повідомлення в чаті
  useEffect(() => {
    if (isOpen) {
      chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, isOpen, isSendingChat]);

  // Скидаємо lastSentPromptRef та скасовуємо незавершений запит при закритті Drawer
  useEffect(() => {
    if (!isOpen) {
      lastSentPromptRef.current = null;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    }
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [isOpen]);

  const handleSendMessage = useCallback(
    async (textToSend: string) => {
      if (!textToSend.trim() || isSendingChat) return;

      const userMessage: ChatMessage = {
        id: `user-${Date.now()}`,
        role: "user",
        content: textToSend.trim(),
        createdAt: new Date().toISOString(),
      };

      const newMessages = [...messages, userMessage];
      setMessages(newMessages);
      setChatInput("");
      setIsSendingChat(true);

      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      try {
        const payload = {
          messages: newMessages.map((m) => ({
            role: m.role,
            content: m.content,
          })),
          financialContext: {
            ...financialContext,
            analysisSummary: analysis?.summary,
          },
          preferredModel: selectedModel,
        };

        const res = await fetch("/api/ai/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });

        if (!res.ok) {
          let serverErrMsg: string | null = null;
          try {
            const errJson = await res.json();
            if (typeof errJson?.error === "string" && errJson.error.trim()) {
              serverErrMsg = errJson.error.trim();
            }
          } catch {
            // ignore JSON parse errors
          }
          throw new Error(
            serverErrMsg || "Не вдалося отримати відповідь від асистента"
          );
        }

        const data = await res.json();
        const botMessage: ChatMessage = {
          id: `assistant-${Date.now()}`,
          role: "assistant",
          content: data.reply,
          createdAt: new Date().toISOString(),
          usedModel: data.usedModel,
          modelFallbackOccurred: Boolean(data.modelFallbackOccurred),
          usedTools: Array.isArray(data.usedTools) ? data.usedTools : undefined,
          durationMs:
            typeof data.durationMs === "number" ? data.durationMs : undefined,
        };

        setMessages((prev) => [...prev, botMessage]);
      } catch (err: unknown) {
        if (err instanceof Error && err.name === "AbortError") {
          return;
        }
        const customMessage =
          err instanceof Error &&
          err.message &&
          err.message !== "Не вдалося отримати відповідь від асистента"
            ? err.message
            : "Вибачте, виникла тимчасова затримка зв'язку з моделлю. Спробуйте ще раз через кілька секунд.";
        const errorMessage: ChatMessage = {
          id: `error-${Date.now()}`,
          role: "assistant",
          content: customMessage,
          createdAt: new Date().toISOString(),
        };
        setMessages((prev) => [...prev, errorMessage]);
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        setIsSendingChat(false);
      }
    },
    [isSendingChat, messages, financialContext, analysis, selectedModel]
  );

  // Якщо передано initialPrompt (наприклад з картки або чіпсу) — автоматично відправляємо його (без дублювання)
  useEffect(() => {
    if (isOpen && initialPrompt && initialPrompt.trim()) {
      const trimmed = initialPrompt.trim();
      if (lastSentPromptRef.current !== trimmed) {
        lastSentPromptRef.current = trimmed;
        queueMicrotask(() => {
          void handleSendMessage(trimmed);
        });
      }
    }
  }, [isOpen, initialPrompt, handleSendMessage]);

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    handleSendMessage(chatInput);
  };

  if (!isOpen) return null;

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      ariaLabel="AI Фінансовий аналітик та радник"
      containerClassName="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      panelClassName="relative z-10 flex max-h-[92vh] min-h-0 w-full max-w-2xl flex-col overscroll-contain rounded-t-[28px] border border-zinc-800 bg-zinc-950 p-5 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl sm:max-h-[88vh] sm:rounded-3xl sm:p-6 sm:pb-5"
    >
      {/* Grabber Bar для iOS */}
      <div className="mx-auto mb-3 h-1.5 w-11 shrink-0 rounded-full bg-zinc-700/50 sm:hidden" />

      {/* 1. Заголовок та закриття */}
      <div className="mb-3.5 flex items-center justify-between border-b border-zinc-800/80 pb-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-purple-500/30 bg-purple-500/10 text-purple-400 shadow-[0_0_12px_rgba(168,85,247,0.15)]">
            <Sparkles size={16} />
          </div>
          <div>
            <h2 className="text-base font-bold text-white">
              AI Фінансовий аналітик & Радник
            </h2>
            <span className="text-[11px] text-zinc-400">
              Контекстний аналіз витрат та живий діалог
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {onOpenAiMemory && (
            <button
              type="button"
              onClick={onOpenAiMemory}
              title="Пам'ять AI-радника (персональні правила)"
              aria-label="Пам'ять AI-радника"
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-violet-500/30 bg-violet-500/10 text-violet-300 transition-colors hover:bg-violet-500/20 hover:text-white active:scale-95"
            >
              <Brain size={15} />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрити"
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900/60 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-white active:scale-95"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {/* 2. Селектор моделей */}
      <ModelSelector
        selectedModel={selectedModel}
        onModelChange={onModelChange}
      />

      {/* 3. Скрол-зона: Аналітичний звіт + Follow-up чат */}
      <div className="min-h-0 flex-1 [scrollbar-width:thin] space-y-3.5 overflow-y-auto overscroll-contain pr-1">
        <AnalysisReportBody
          isLoading={isLoading}
          analysis={analysis}
          selectedModel={selectedModel}
        />

        <AdvisorChatFeed
          messages={messages}
          isSendingChat={isSendingChat}
          chatEndRef={chatEndRef}
          quickQuestions={dynamicQuickQuestions}
          onSelectQuickQuestion={handleSendMessage}
        />
      </div>

      {/* 4. Нижня форма відправки повідомлень у чат */}
      <AdvisorChatInput
        chatInput={chatInput}
        isSendingChat={isSendingChat}
        onInputChange={setChatInput}
        onSubmit={handleFormSubmit}
      />
    </ModalShell>
  );
}
