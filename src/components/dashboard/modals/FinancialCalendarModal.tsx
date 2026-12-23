"use client";

import React from "react";
import {
  X,
  ChevronLeft,
  ChevronRight,
  Calendar as CalendarIcon,
  Plus,
  Trash2,
  CheckCircle2,
  Circle,
  Bell,
  TrendingUp,
  CreditCard,
  Flag,
  Send,
  Loader2,
  CalendarDays,
} from "lucide-react";
import { triggerHaptic } from "@/lib/haptics";
import { BudgetCycle } from "@/types/finance";
import { ModalShell } from "@/components/ui/ModalShell";
import {
  MONTH_NAMES_UK,
  WEEKDAY_NAMES_UK,
} from "./financial-calendar/constants";
import { useFinancialCalendar } from "./financial-calendar/useFinancialCalendar";

interface FinancialCalendarModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeCycle?: BudgetCycle | null;
  daysRemaining?: number;
}

export function FinancialCalendarModal({
  isOpen,
  onClose,
  activeCycle,
  daysRemaining,
}: FinancialCalendarModalProps) {
  const {
    currentYear,
    currentMonth,
    selectedDateIso,
    setSelectedDateIso,
    currentCycle,
    isLoading,
    isSendingTelegram,
    isAddingEvent,
    setIsAddingEvent,
    newTitle,
    setNewTitle,
    newAmount,
    setNewAmount,
    newType,
    setNewType,
    newIsRecurring,
    setNewIsRecurring,
    isSubmittingEvent,
    calendarGrid,
    eventsByDate,
    selectedDayEvents,
    dayExpenses,
    dayIncome,
    handlePrevMonth,
    handleNextMonth,
    handleGoToday,
    handleCreateEvent,
    handleToggleCompleted,
    handleDeleteEvent,
    handleSendTestTelegram,
  } = useFinancialCalendar(isOpen, activeCycle);

  if (!isOpen) return null;

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      ariaLabel="Фінансовий Календар"
      containerClassName="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-md transition-opacity sm:items-center sm:p-4"
      panelClassName="relative z-10 flex max-h-[92vh] w-full max-w-xl flex-col rounded-t-3xl border border-zinc-800 bg-zinc-950 p-4 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] text-zinc-100 shadow-2xl sm:rounded-3xl sm:p-6"
    >
      {/* Заголовок модалки */}
      <div className="mb-3 flex items-center justify-between border-b border-zinc-800/80 pb-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-400">
            <CalendarDays size={20} />
          </div>
          <div>
            <h2 className="text-base font-bold text-white sm:text-lg">
              Фінансовий Календар
            </h2>
            <p className="text-xs text-zinc-400">
              Горизонт бюджетного циклу, підписок та виплат
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleSendTestTelegram}
            disabled={isSendingTelegram}
            title="Надіслати тестовий радар у Telegram"
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900/80 text-zinc-400 transition-colors hover:border-sky-500/50 hover:text-sky-400 active:scale-95 disabled:opacity-50"
          >
            {isSendingTelegram ? (
              <Loader2 size={15} className="animate-spin text-sky-400" />
            ) : (
              <Send size={15} />
            )}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрити"
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900/80 text-zinc-400 transition-colors hover:border-zinc-700 hover:text-white active:scale-95"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {/* Інформаційна плашка активного циклу */}
      {currentCycle && (
        <div className="mb-3 flex items-center justify-between rounded-xl border border-emerald-900/40 bg-emerald-950/20 px-3 py-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
            <span className="font-medium text-emerald-300">
              {currentCycle.name}
            </span>
          </div>
          <div className="flex items-center gap-2 text-zinc-400">
            {daysRemaining !== undefined && (
              <span className="rounded-md bg-emerald-950/60 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-400">
                Залишилось {daysRemaining} дн.
              </span>
            )}
            <span className="font-mono text-[11px] text-zinc-400">
              {(() => {
                const s = currentCycle.start_date?.slice(0, 10);
                const e = currentCycle.end_date?.slice(0, 10);
                if (!s) return "";
                const sParts = s.split("-");
                const sFormatted = `${sParts[2]}.${sParts[1]}`;
                if (!e) return `${sFormatted} → ∞`;
                const eParts = e.split("-");
                const eFormatted = `${eParts[2]}.${eParts[1]}`;
                const isEstimated = Boolean(currentCycle.is_estimated_end);
                const isExtended = Boolean(currentCycle.is_extended);
                return isExtended
                  ? `${sFormatted} → ${eFormatted} (продовжено)`
                  : isEstimated
                    ? `${sFormatted} → ~${eFormatted}`
                    : `${sFormatted} → ${eFormatted}`;
              })()}
            </span>
          </div>
        </div>
      )}

      {/* Навігація по місяцях */}
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <h3 className="text-sm font-bold text-white">
            {MONTH_NAMES_UK[currentMonth]} {currentYear}
          </h3>
          <button
            type="button"
            onClick={handleGoToday}
            className="rounded-lg border border-zinc-800 bg-zinc-900/60 px-2 py-0.5 text-[11px] text-zinc-400 hover:border-zinc-700 hover:text-white"
          >
            Сьогодні
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handlePrevMonth}
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900/60 text-zinc-400 hover:text-white active:scale-95"
          >
            <ChevronLeft size={15} />
          </button>
          <button
            type="button"
            onClick={handleNextMonth}
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900/60 text-zinc-400 hover:text-white active:scale-95"
          >
            <ChevronRight size={15} />
          </button>
        </div>
      </div>

      {/* Сітка календаря */}
      <div className="mb-3 rounded-2xl border border-zinc-800/80 bg-zinc-900/30 p-2.5 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.03)]">
        {/* Дні тижня */}
        <div className="mb-1 grid grid-cols-7 text-center text-[11px] font-semibold text-zinc-500">
          {WEEKDAY_NAMES_UK.map((d, i) => (
            <div
              key={d}
              className={i >= 5 ? "text-amber-500/80" : "text-zinc-400"}
            >
              {d}
            </div>
          ))}
        </div>

        {/* Дні */}
        <div className="grid grid-cols-7 gap-1">
          {calendarGrid.map((cell, idx) => {
            const dayEvents = eventsByDate.get(cell.dateIso) || [];
            const isSelected = cell.dateIso === selectedDateIso;

            return (
              <button
                key={`${cell.dateIso}-${idx}`}
                type="button"
                onClick={() => {
                  triggerHaptic("selection");
                  setSelectedDateIso(cell.dateIso);
                }}
                className={`relative flex min-h-[48px] flex-col items-center justify-between rounded-xl p-1 text-xs transition-all ${
                  !cell.isCurrentMonth
                    ? "text-zinc-600 opacity-30 hover:opacity-60"
                    : cell.isInActiveCycle
                      ? "bg-emerald-500/[0.04] font-medium text-zinc-100"
                      : "text-zinc-500"
                } ${
                  isSelected
                    ? "border border-emerald-500/60 bg-emerald-950/70 font-bold text-white shadow-[0_0_12px_rgba(16,185,129,0.18)]"
                    : cell.isToday
                      ? "border border-emerald-500/30 bg-emerald-950/20 font-bold text-emerald-400"
                      : "border border-transparent hover:border-zinc-800 hover:bg-zinc-800/40"
                }`}
              >
                <span className="tabular-nums">{cell.dayNumber}</span>

                {/* Маркери подій */}
                <div className="flex h-3 items-center justify-center gap-0.5">
                  {dayEvents.slice(0, 3).map((ev) => {
                    let dotColor = "bg-sky-400";
                    if (ev.source === "recurring") dotColor = "bg-rose-400";
                    if (ev.source === "investment") dotColor = "bg-emerald-400";
                    if (ev.source === "cycle") dotColor = "bg-amber-400";
                    if (ev.source === "custom") dotColor = "bg-violet-400";

                    return (
                      <span
                        key={ev.id}
                        className={`h-1.5 w-1.5 rounded-full ${dotColor} ${
                          ev.isCompleted ? "line-through opacity-30" : ""
                        }`}
                      />
                    );
                  })}
                  {dayEvents.length > 3 && (
                    <span className="text-[9px] font-bold text-zinc-400">
                      +{dayEvents.length - 3}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Легенда маркерів */}
      <div className="mb-3 flex flex-wrap items-center justify-center gap-3 text-[11px] text-zinc-400">
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-rose-400" /> Підписка /
          Регулярні
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-emerald-400" /> Інвестиції /
          Виплата
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-violet-400" /> Власні події
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-amber-400" /> Межі циклу
        </span>
      </div>

      {/* Панель вибраного дня */}
      <div className="flex-1 overflow-y-auto rounded-2xl border border-zinc-800/80 bg-zinc-900/30 p-3 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.03)]">
        <div className="mb-2 flex items-center justify-between border-b border-zinc-800/80 pb-2">
          <div>
            <p className="text-xs font-semibold text-white capitalize">
              {(() => {
                const [y, m, d] = selectedDateIso.split("-").map(Number);
                return new Date(y, m - 1, d).toLocaleDateString("uk-UA", {
                  weekday: "short",
                  day: "numeric",
                  month: "long",
                });
              })()}
            </p>
            <div className="flex items-center gap-2 text-[11px]">
              {dayExpenses > 0 && (
                <span className="text-rose-400">
                  Витрати: -{dayExpenses.toLocaleString("uk-UA")} ₴
                </span>
              )}
              {dayIncome > 0 && (
                <span className="text-emerald-400">
                  Надходження: +{dayIncome.toLocaleString("uk-UA")} ₴
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              triggerHaptic("selection");
              setIsAddingEvent((prev) => !prev);
            }}
            className="flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-400 transition-all hover:border-emerald-500/50 hover:bg-emerald-500/20 active:scale-95"
          >
            <Plus size={13} />
            <span>{isAddingEvent ? "Скасувати" : "Додати подію"}</span>
          </button>
        </div>

        {/* Форма створення події */}
        {isAddingEvent && (
          <form
            onSubmit={handleCreateEvent}
            className="mb-3 rounded-2xl border border-zinc-800/80 bg-zinc-950/80 p-3.5 text-xs shadow-inner"
          >
            <div className="mb-2">
              <label className="mb-1 block text-zinc-400">Назва події *</label>
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="напр. Оплата інтернету, Податок ФОП, ОВДП..."
                className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-white placeholder-zinc-500 focus:border-emerald-500/60 focus:outline-none"
                autoFocus
              />
            </div>

            <div className="mb-2 grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-zinc-400">
                  Сума (₴, опціонально)
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  value={newAmount}
                  onChange={(e) => setNewAmount(e.target.value)}
                  placeholder="0"
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-white focus:border-emerald-500/60 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-zinc-400">Тип події</label>
                <select
                  value={newType}
                  onChange={(e) =>
                    setNewType(
                      e.target.value as "expense" | "income" | "reminder"
                    )
                  }
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-base text-white focus:border-emerald-500/60 focus:outline-none sm:text-xs"
                >
                  <option value="expense">Списання / Витрата</option>
                  <option value="income">Надходження / Дохід</option>
                  <option value="reminder">Просте нагадування</option>
                </select>
              </div>
            </div>

            <div className="mb-3 flex items-center justify-between">
              <label className="flex cursor-pointer items-center gap-2 text-zinc-300">
                <input
                  type="checkbox"
                  checked={newIsRecurring}
                  onChange={(e) => setNewIsRecurring(e.target.checked)}
                  className="rounded border-zinc-700 bg-zinc-900 text-emerald-500 focus:ring-0"
                />
                <span>Повторювати щомісяця</span>
              </label>

              <div className="flex items-center gap-1 text-[11px] text-zinc-400">
                <Bell size={12} className="text-sky-400" />
                <span>ТГ: за 7, 3, 1 дні</span>
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmittingEvent}
              className="w-full rounded-lg bg-emerald-600 py-1.5 font-medium text-white transition-colors hover:bg-emerald-500 active:scale-95 disabled:opacity-50"
            >
              {isSubmittingEvent ? "Збереження..." : "Зберегти подію"}
            </button>
          </form>
        )}

        {/* Список подій дня */}
        {isLoading ? (
          <div className="flex items-center justify-center py-6 text-zinc-500">
            <Loader2 size={18} className="mr-2 animate-spin" />
            <span>Завантаження подій...</span>
          </div>
        ) : selectedDayEvents.length === 0 ? (
          <p className="py-4 text-center text-xs text-zinc-500">
            На цей день фінансових подій не заплановано
          </p>
        ) : (
          <div className="space-y-2">
            {selectedDayEvents.map((ev) => {
              let badgeColor = "border-sky-800/40 bg-sky-950/30 text-sky-300";
              let Icon = CalendarIcon;

              if (ev.source === "recurring") {
                badgeColor = "border-rose-800/40 bg-rose-950/30 text-rose-300";
                Icon = CreditCard;
              } else if (ev.source === "investment") {
                badgeColor =
                  "border-emerald-800/40 bg-emerald-950/30 text-emerald-300";
                Icon = TrendingUp;
              } else if (ev.source === "cycle") {
                badgeColor =
                  "border-amber-800/40 bg-amber-950/30 text-amber-300";
                Icon = Flag;
              } else if (ev.source === "custom") {
                badgeColor =
                  "border-violet-800/40 bg-violet-950/30 text-violet-300";
                Icon = Bell;
              }

              return (
                <div
                  key={ev.id}
                  className="flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950/70 p-2.5 text-xs transition-colors hover:border-zinc-700"
                >
                  <div className="flex items-center gap-2.5">
                    {ev.source === "custom" ? (
                      <button
                        type="button"
                        onClick={() => handleToggleCompleted(ev)}
                        className="text-zinc-500 transition-colors hover:text-emerald-400"
                      >
                        {ev.isCompleted ? (
                          <CheckCircle2
                            size={16}
                            className="text-emerald-400"
                          />
                        ) : (
                          <Circle size={16} />
                        )}
                      </button>
                    ) : (
                      <div
                        className={`flex h-6 w-6 items-center justify-center rounded-lg border ${badgeColor}`}
                      >
                        <Icon size={12} />
                      </div>
                    )}

                    <div>
                      <p
                        className={`font-medium text-white ${
                          ev.isCompleted ? "text-zinc-500 line-through" : ""
                        }`}
                      >
                        {ev.title}
                      </p>
                      <p className="text-[10px] text-zinc-500">
                        {ev.source === "recurring"
                          ? "Регулярне списання / підписка"
                          : ev.source === "investment"
                            ? "Інвестиційна виплата"
                            : ev.source === "cycle"
                              ? "Бюджетний цикл"
                              : "Власна подія"}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {ev.amount !== null && ev.amount !== undefined && (
                      <span
                        className={`font-mono font-semibold tabular-nums ${
                          ev.type === "expense"
                            ? "text-rose-400"
                            : ev.type === "income"
                              ? "text-emerald-400"
                              : "text-zinc-300"
                        }`}
                      >
                        {ev.type === "expense"
                          ? "-"
                          : ev.type === "income"
                            ? "+"
                            : ""}
                        {ev.amount.toLocaleString("uk-UA")} {ev.currency || "₴"}
                      </span>
                    )}

                    {ev.source === "custom" && (
                      <button
                        type="button"
                        onClick={() => handleDeleteEvent(ev)}
                        className="text-zinc-500 transition-colors hover:text-rose-400 active:scale-95"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </ModalShell>
  );
}
