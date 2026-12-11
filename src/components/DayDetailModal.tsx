"use client";

import { useRef, useState } from "react";
import { Calendar, HelpCircle, Receipt, X } from "lucide-react";
import { Transaction } from "@/types/finance";
import { CATEGORY_COLORS, CATEGORY_ICONS } from "@/constants/categories";
import { ModalShell } from "@/components/ui/ModalShell";
import {
  KYIV_TIMEZONE,
  getKyivDateString,
  kyivDateTimeToUtc,
} from "@/lib/date-kyiv";

interface DayDetailModalProps {
  dateKey: string | null;
  transactions: Transaction[];
  onClose: () => void;
  onSelectTransaction?: (transaction: Transaction) => void;
}

function formatDayHeading(dateKey: string): string {
  const parts = dateKey.split("-").map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
    return dateKey;
  }
  const [year, month, day] = parts;
  const noonUtc = kyivDateTimeToUtc(year, month, day, 12, 0, 0);
  const formatted = new Intl.DateTimeFormat("uk-UA", {
    weekday: "short",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: KYIV_TIMEZONE,
  }).format(noonUtc);

  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

function formatTime(dateStr: string): string {
  const date = new Date(dateStr);
  return new Intl.DateTimeFormat("uk-UA", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: KYIV_TIMEZONE,
  }).format(date);
}

export function DayDetailModal({
  dateKey,
  transactions,
  onClose,
  onSelectTransaction,
}: DayDetailModalProps) {
  // Зберігаємо останню обрану дату під час плавної анімації закриття
  const [displayedDateKey, setDisplayedDateKey] = useState<string | null>(
    dateKey
  );
  const [dragOffsetY, setDragOffsetY] = useState(0);
  const dragStartYRef = useRef<number | null>(null);

  if (dateKey && dateKey !== displayedDateKey) {
    setDisplayedDateKey(dateKey);
  }

  const activeDateKey = dateKey ?? displayedDateKey;
  if (!activeDateKey) return null;

  const isOpen = Boolean(dateKey);

  const dayTransactions = transactions
    .filter((t) => getKyivDateString(new Date(t.created_at)) === activeDateKey)
    .sort(
      (a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );

  const totalAmount = dayTransactions.reduce(
    (sum, t) => sum + Number(t.amount || 0),
    0
  );

  const heading = formatDayHeading(activeDateKey);

  const handleDragStart = (e: React.TouchEvent<HTMLDivElement>) => {
    dragStartYRef.current = e.touches[0]?.clientY ?? null;
  };

  const handleDragMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (dragStartYRef.current === null) return;
    const delta = (e.touches[0]?.clientY ?? 0) - dragStartYRef.current;
    if (delta > 0) {
      setDragOffsetY(delta);
    }
  };

  const handleDragEnd = () => {
    if (dragStartYRef.current === null) return;
    dragStartYRef.current = null;
    if (dragOffsetY > 80) {
      setDragOffsetY(0);
      onClose();
    } else {
      setDragOffsetY(0);
    }
  };

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      transitionPreset="sheet"
      ariaLabel={`Історія витрат за ${heading}`}
      containerClassName="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      panelClassName="relative z-10 flex max-h-[88vh] min-h-0 w-full max-w-lg flex-col overscroll-contain rounded-t-[28px] border border-zinc-800 bg-zinc-950 p-5 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-2xl sm:max-h-[85vh] sm:rounded-3xl sm:p-6 sm:pb-6"
      panelStyle={
        dragOffsetY > 0
          ? {
              transform: `translate3d(0, ${dragOffsetY}px, 0)`,
              animation: "none",
              transition: "none",
            }
          : undefined
      }
    >
      {/* Зона свайпу вниз для iOS-шторки (Grabber + шапка) */}
      <div
        onTouchStart={handleDragStart}
        onTouchMove={handleDragMove}
        onTouchEnd={handleDragEnd}
        className="touch-none"
      >
        {/* Grabber Bar для iOS */}
        <div className="mx-auto mb-3 h-1.5 w-11 shrink-0 rounded-full bg-zinc-700/60 sm:hidden" />

        {/* Заголовок модалки */}
        <div className="mb-4 flex items-center justify-between border-b border-zinc-800/80 pb-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-500/20 bg-emerald-500/10 text-emerald-400">
              <Calendar size={20} />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">{heading}</h2>
              <p className="font-mono text-xs text-zinc-400 tabular-nums">
                Всього:{" "}
                <strong className="font-semibold text-zinc-100">
                  {totalAmount.toLocaleString("uk-UA", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}{" "}
                  ₴
                </strong>{" "}
                <span className="text-zinc-600">•</span>{" "}
                {dayTransactions.length} оп.
              </p>
            </div>
          </div>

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

      {/* Список транзакцій за день */}
      <div className="flex-1 [scrollbar-width:thin] space-y-2 overflow-y-auto overscroll-contain pr-1">
        {dayTransactions.length === 0 ? (
          <div className="py-12 text-center text-zinc-600">
            <Receipt size={32} className="mx-auto mb-2 opacity-30" />
            <p className="text-xs">За цей день витрат не зафіксовано</p>
          </div>
        ) : (
          dayTransactions.map((tx) => {
            const categoryName = tx.category_name || "Інше";
            const IconComponent = CATEGORY_ICONS[categoryName] || HelpCircle;
            const color = CATEGORY_COLORS[categoryName] || "#71717A";

            return (
              <button
                key={tx.id}
                type="button"
                disabled={!onSelectTransaction}
                onClick={() => onSelectTransaction?.(tx)}
                className={`group flex w-full items-center justify-between gap-3 rounded-xl border border-zinc-800/70 bg-zinc-900/30 p-3 text-left transition-all ${
                  onSelectTransaction
                    ? "cursor-pointer hover:border-zinc-700/80 hover:bg-zinc-900/70 active:scale-[0.99]"
                    : ""
                }`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
                    style={{
                      backgroundColor: `${color}20`,
                      color,
                    }}
                  >
                    <IconComponent size={15} />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-zinc-200 group-hover:text-white">
                      {tx.merchant_raw}
                    </p>
                    <p className="flex items-center gap-1.5 text-[10px] text-zinc-500">
                      <span className="truncate">{categoryName}</span>
                      <span className="text-zinc-700">•</span>
                      <span className="shrink-0 font-mono">
                        {formatTime(tx.created_at)}
                      </span>
                    </p>
                  </div>
                </div>

                <div className="shrink-0 text-right">
                  <span className="font-mono text-xs font-semibold whitespace-nowrap text-white tabular-nums">
                    -{Number(tx.amount).toFixed(2)} ₴
                  </span>
                </div>
              </button>
            );
          })
        )}
      </div>
    </ModalShell>
  );
}
