"use client";

import React, { useState, useEffect } from "react";
import { Brain, Plus, Trash2, X, Power, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { ModalShell } from "@/components/ui/ModalShell";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import type { AiMemoryCategory, AiMemoryRecord } from "@/lib/ai-memory";

interface AiMemoryModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const CATEGORIES: Array<{
  id: AiMemoryCategory;
  label: string;
  badgeClass: string;
}> = [
  {
    id: "investment",
    label: "Інвестиції",
    badgeClass: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  },
  {
    id: "lifestyle",
    label: "Спосіб життя",
    badgeClass: "border-sky-500/30 bg-sky-500/10 text-sky-300",
  },
  {
    id: "goal",
    label: "Ціль",
    badgeClass: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  },
  {
    id: "rule",
    label: "Правило",
    badgeClass: "border-violet-500/30 bg-violet-500/10 text-violet-300",
  },
];

const SOURCE_LABELS: Record<string, string> = {
  web: "Веб",
  telegram: "Telegram",
  seed: "Базове",
};

export function AiMemoryModal({ isOpen, onClose }: AiMemoryModalProps) {
  const confirm = useConfirm();
  const [memories, setMemories] = useState<AiMemoryRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [category, setCategory] = useState<AiMemoryCategory>("rule");
  const [content, setContent] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    const load = async () => {
      try {
        const res = await fetch("/api/ai/memories", { cache: "no-store" });
        if (!res.ok) throw new Error("Помилка завантаження");
        const data = await res.json();
        if (!cancelled) {
          setMemories(Array.isArray(data.memories) ? data.memories : []);
        }
      } catch {
        if (!cancelled) {
          toast.error("Не вдалося завантажити пам'ять AI");
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = content.trim();
    if (trimmed.length < 3 || isSubmitting) return;

    setIsSubmitting(true);
    try {
      const res = await fetch("/api/ai/memories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category, content: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Помилка збереження");
      }
      if (data.memory) {
        setMemories((prev) => [data.memory, ...prev]);
      }
      setContent("");
      toast.success("Правило збережено в пам'ять AI");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Не вдалося зберегти правило"
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleActive = async (item: AiMemoryRecord) => {
    const nextActive = !item.is_active;
    setMemories((prev) =>
      prev.map((m) => (m.id === item.id ? { ...m, is_active: nextActive } : m))
    );
    try {
      const res = await fetch("/api/ai/memories", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.id, is_active: nextActive }),
      });
      if (!res.ok) throw new Error("Помилка оновлення");
    } catch {
      setMemories((prev) =>
        prev.map((m) =>
          m.id === item.id ? { ...m, is_active: item.is_active } : m
        )
      );
      toast.error("Не вдалося оновити статус правила");
    }
  };

  const handleDelete = async (item: AiMemoryRecord) => {
    const ok = await confirm({
      title: "Видалити правило з пам'яті AI?",
      description:
        "Gemini більше не враховуватиме цей контекст у звітах та діалогах.",
      confirmLabel: "Видалити",
      variant: "danger",
    });
    if (!ok) return;

    const prev = memories;
    setMemories((list) => list.filter((m) => m.id !== item.id));
    try {
      const res = await fetch(`/api/ai/memories?id=${item.id}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Помилка видалення");
      toast.success("Правило видалено");
    } catch {
      setMemories(prev);
      toast.error("Не вдалося видалити правило");
    }
  };

  const getCategoryMeta = (cat: AiMemoryCategory) =>
    CATEGORIES.find((c) => c.id === cat) || CATEGORIES[3];

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      ariaLabel="Пам'ять AI-радника"
      containerClassName="fixed inset-0 z-[55] flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center sm:p-4"
    >
      <div className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-zinc-800/90 bg-zinc-950 shadow-2xl sm:rounded-3xl">
        {/* Шапка */}
        <div className="flex items-center justify-between border-b border-zinc-800/80 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl border border-violet-500/30 bg-violet-500/15 text-violet-400">
              <Brain size={20} />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">
                Пам&apos;ять AI-радника
              </h2>
              <p className="text-[11px] text-zinc-400">
                Факти й правила, які Gemini враховує в усіх звітах та чатах
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Закрити"
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900 text-zinc-400 transition-colors hover:text-white"
          >
            <X size={16} />
          </button>
        </div>

        {/* Форма додавання */}
        <form
          onSubmit={handleAdd}
          className="border-b border-zinc-800/70 bg-zinc-900/40 px-5 py-4"
        >
          <div className="mb-2.5 flex flex-wrap gap-1.5">
            {CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategory(cat.id)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-all ${
                  category === cat.id
                    ? cat.badgeClass
                    : "border-zinc-800 bg-zinc-900/70 text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              maxLength={600}
              placeholder="Напр.: Восени планую ТО авто на ~15 000 ₴..."
              className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-violet-500/50 focus:outline-none"
            />
            <button
              type="submit"
              disabled={content.trim().length < 3 || isSubmitting}
              className="flex items-center gap-1.5 rounded-xl border border-violet-500/40 bg-violet-500/20 px-3.5 py-2 text-xs font-semibold text-violet-200 transition-colors hover:bg-violet-500/30 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isSubmitting ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Plus size={14} />
              )}
              <span>Запам&apos;ятати</span>
            </button>
          </div>
          <p className="mt-2 text-[10px] text-zinc-500">
            Також можна додавати прямо в Telegram командою{" "}
            <code className="rounded bg-zinc-900 px-1 py-0.5 text-zinc-300">
              /remember текст
            </code>
          </p>
        </form>

        {/* Список правил */}
        <div className="flex-1 space-y-2.5 overflow-y-auto px-5 py-4">
          {isLoading ? (
            <div className="flex items-center justify-center py-10 text-zinc-400">
              <Loader2 size={18} className="mr-2 animate-spin" />
              <span className="text-xs">Завантаження пам&apos;яті...</span>
            </div>
          ) : memories.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-zinc-800 px-4 py-8 text-center">
              <p className="text-xs font-medium text-zinc-300">
                Поки немає збережених правил
              </p>
              <p className="mt-1 text-[11px] text-zinc-500">
                Додайте свої цілі, обмеження чи інвестиційні пріоритети вище —
                Gemini автоматично адаптує аналітику під них.
              </p>
            </div>
          ) : (
            memories.map((item) => {
              const meta = getCategoryMeta(item.category);
              return (
                <div
                  key={item.id}
                  className={`rounded-2xl border p-3 transition-opacity ${
                    item.is_active
                      ? "border-zinc-800/90 bg-zinc-900/50"
                      : "border-zinc-800/40 bg-zinc-950/40 opacity-55"
                  }`}
                >
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${meta.badgeClass}`}
                      >
                        {meta.label}
                      </span>
                      <span className="text-[10px] text-zinc-500">
                        · {SOURCE_LABELS[item.source] || item.source} · #
                        {item.id}
                      </span>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleToggleActive(item)}
                        title={
                          item.is_active
                            ? "Тимчасово вимкнути"
                            : "Увімкнути знову"
                        }
                        className={`flex h-7 w-7 items-center justify-center rounded-lg border transition-colors ${
                          item.is_active
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20"
                            : "border-zinc-800 bg-zinc-900 text-zinc-500 hover:text-zinc-300"
                        }`}
                      >
                        <Power size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(item)}
                        title="Видалити правило"
                        className="flex h-7 w-7 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-400 transition-colors hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-400"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>

                  <p className="text-xs leading-relaxed text-zinc-200">
                    {item.content}
                  </p>
                </div>
              );
            })
          )}
        </div>
      </div>
    </ModalShell>
  );
}
