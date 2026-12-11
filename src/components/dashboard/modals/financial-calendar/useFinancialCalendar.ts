"use client";

import { useState, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { triggerHaptic } from "@/lib/haptics";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { CalendarTimelineItem, BudgetCycle } from "@/types/finance";
import { CalendarGridDay, getLocalDateIso } from "./constants";

interface CalendarCycleSummary extends BudgetCycle {
  is_estimated_end?: boolean;
  is_extended?: boolean;
}

interface CalendarEventsApiResponse {
  events?: CalendarTimelineItem[];
  activeCycle?: CalendarCycleSummary | null;
}

export function useFinancialCalendar(
  isOpen: boolean,
  activeCycle?: BudgetCycle | null
) {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const today = useMemo(() => new Date(), []);
  const [currentYear, setCurrentYear] = useState<number>(today.getFullYear());
  const [currentMonth, setCurrentMonth] = useState<number>(today.getMonth());
  const [selectedDateIso, setSelectedDateIso] = useState<string>(() =>
    getLocalDateIso(new Date())
  );

  const [isSendingTelegram, setIsSendingTelegram] = useState<boolean>(false);

  // Стан форми створення нової події
  const [isAddingEvent, setIsAddingEvent] = useState<boolean>(false);
  const [newTitle, setNewTitle] = useState("");
  const [newAmount, setNewAmount] = useState("");
  const [newType, setNewType] = useState<"expense" | "income" | "reminder">(
    "expense"
  );
  const [newIsRecurring, setNewIsRecurring] = useState(false);
  const [newNotifyDays, setNewNotifyDays] = useState<number[]>([7, 3, 1]);
  const [isSubmittingEvent, setIsSubmittingEvent] = useState(false);

  const monthParam = useMemo(
    () => `${currentYear}-${String(currentMonth + 1).padStart(2, "0")}`,
    [currentYear, currentMonth]
  );

  const queryKey = useMemo(
    () => ["calendar-events", monthParam] as const,
    [monthParam]
  );

  const { data, isLoading } = useQuery<CalendarEventsApiResponse>({
    queryKey,
    enabled: isOpen,
    staleTime: 60_000,
    queryFn: async () => {
      const res = await fetch(`/api/calendar/events?month=${monthParam}`);
      if (!res.ok) throw new Error("Не вдалося завантажити події");
      return res.json();
    },
  });

  const events = useMemo(() => data?.events ?? [], [data?.events]);
  const currentCycle: CalendarCycleSummary | null =
    data?.activeCycle || (activeCycle as CalendarCycleSummary | null) || null;

  const invalidateMonth = () =>
    queryClient.invalidateQueries({ queryKey: ["calendar-events"] });

  const handlePrevMonth = () => {
    triggerHaptic("selection");
    const newMonth = currentMonth === 0 ? 11 : currentMonth - 1;
    const newYear = currentMonth === 0 ? currentYear - 1 : currentYear;
    setCurrentMonth(newMonth);
    setCurrentYear(newYear);

    const now = new Date();
    if (now.getFullYear() === newYear && now.getMonth() === newMonth) {
      setSelectedDateIso(getLocalDateIso(now));
    } else {
      setSelectedDateIso(
        `${newYear}-${String(newMonth + 1).padStart(2, "0")}-01`
      );
    }
  };

  const handleNextMonth = () => {
    triggerHaptic("selection");
    const newMonth = currentMonth === 11 ? 0 : currentMonth + 1;
    const newYear = currentMonth === 11 ? currentYear + 1 : currentYear;
    setCurrentMonth(newMonth);
    setCurrentYear(newYear);

    const now = new Date();
    if (now.getFullYear() === newYear && now.getMonth() === newMonth) {
      setSelectedDateIso(getLocalDateIso(now));
    } else {
      setSelectedDateIso(
        `${newYear}-${String(newMonth + 1).padStart(2, "0")}-01`
      );
    }
  };

  const handleGoToday = () => {
    triggerHaptic("light");
    const now = new Date();
    setCurrentYear(now.getFullYear());
    setCurrentMonth(now.getMonth());
    setSelectedDateIso(getLocalDateIso(now));
  };

  const calendarGrid = useMemo(() => {
    const firstDayOfMonth = new Date(currentYear, currentMonth, 1);
    const lastDayOfMonth = new Date(currentYear, currentMonth + 1, 0);

    let startDayOfWeek = firstDayOfMonth.getDay() - 1;
    if (startDayOfWeek === -1) startDayOfWeek = 6;

    const totalDays = lastDayOfMonth.getDate();
    const todayIso = getLocalDateIso(new Date());

    const days: CalendarGridDay[] = [];

    const prevMonthLastDay = new Date(currentYear, currentMonth, 0).getDate();
    for (let i = startDayOfWeek - 1; i >= 0; i--) {
      const d = prevMonthLastDay - i;
      const prevMonth = currentMonth === 0 ? 11 : currentMonth - 1;
      const prevYear = currentMonth === 0 ? currentYear - 1 : currentYear;
      const dateIso = `${prevYear}-${String(prevMonth + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      days.push({
        dayNumber: d,
        dateIso,
        isCurrentMonth: false,
        isInActiveCycle: false,
        isToday: dateIso === todayIso,
      });
    }

    const cycleStart = currentCycle?.start_date
      ? currentCycle.start_date.slice(0, 10)
      : null;
    const cycleEnd = currentCycle?.end_date
      ? currentCycle.end_date.slice(0, 10)
      : null;

    for (let d = 1; d <= totalDays; d++) {
      const dateIso = `${currentYear}-${String(currentMonth + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      const inCycle = Boolean(
        cycleStart &&
        dateIso >= cycleStart &&
        (!cycleEnd || dateIso <= cycleEnd)
      );

      days.push({
        dayNumber: d,
        dateIso,
        isCurrentMonth: true,
        isInActiveCycle: inCycle,
        isToday: dateIso === todayIso,
      });
    }

    const remainingCells = (7 - (days.length % 7)) % 7;
    for (let d = 1; d <= remainingCells; d++) {
      const nextMonth = currentMonth === 11 ? 0 : currentMonth + 1;
      const nextYear = currentMonth === 11 ? currentYear + 1 : currentYear;
      const dateIso = `${nextYear}-${String(nextMonth + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      days.push({
        dayNumber: d,
        dateIso,
        isCurrentMonth: false,
        isInActiveCycle: false,
        isToday: dateIso === todayIso,
      });
    }

    return days;
  }, [currentYear, currentMonth, currentCycle]);

  const eventsByDate = useMemo(() => {
    const map = new Map<string, CalendarTimelineItem[]>();
    events.forEach((ev) => {
      const list = map.get(ev.date) || [];
      list.push(ev);
      map.set(ev.date, list);
    });
    return map;
  }, [events]);

  const selectedDayEvents = useMemo(
    () => eventsByDate.get(selectedDateIso) || [],
    [eventsByDate, selectedDateIso]
  );

  const { dayExpenses, dayIncome } = useMemo(() => {
    let exp = 0;
    let inc = 0;
    selectedDayEvents.forEach((ev) => {
      if (ev.type === "expense" && ev.amount) exp += ev.amount;
      if (ev.type === "income" && ev.amount) inc += ev.amount;
    });
    return { dayExpenses: exp, dayIncome: inc };
  }, [selectedDayEvents]);

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) {
      toast.error("Введіть назву події");
      return;
    }

    setIsSubmittingEvent(true);
    try {
      const numAmount = newAmount
        ? parseFloat(newAmount.replace(",", "."))
        : null;
      const res = await fetch("/api/calendar/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: newTitle.trim(),
          amount: numAmount && !isNaN(numAmount) ? numAmount : null,
          currency: "UAH",
          event_date: selectedDateIso,
          is_recurring: newIsRecurring,
          event_type: newType,
          notify_days_before: newNotifyDays,
        }),
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Помилка створення події");
      }

      triggerHaptic("success");
      toast.success("Подію успішно додано!");
      setNewTitle("");
      setNewAmount("");
      setIsAddingEvent(false);
      await invalidateMonth();
    } catch (err: unknown) {
      triggerHaptic("error");
      toast.error(
        err instanceof Error ? err.message : "Не вдалося додати подію"
      );
    } finally {
      setIsSubmittingEvent(false);
    }
  };

  const handleToggleCompleted = async (ev: CalendarTimelineItem) => {
    const dbId = ev.metadata?.dbId;
    if (!dbId) return;

    triggerHaptic("selection");
    try {
      const res = await fetch("/api/calendar/events", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: dbId,
          is_completed: !ev.isCompleted,
        }),
      });

      if (!res.ok) throw new Error("Помилка оновлення");
      await invalidateMonth();
    } catch {
      toast.error("Не вдалося оновити статус події");
    }
  };

  const handleDeleteEvent = async (ev: CalendarTimelineItem) => {
    const dbId = ev.metadata?.dbId;
    if (!dbId) return;

    const ok = await confirm({
      title: "Видалити подію?",
      description: `Подію «${ev.title}» буде видалено з фінансового календаря.`,
      confirmLabel: "Видалити",
      variant: "danger",
    });
    if (!ok) return;

    triggerHaptic("warning");
    try {
      const res = await fetch(`/api/calendar/events?id=${dbId}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Помилка видалення");
      toast.success("Подію видалено");
      await invalidateMonth();
    } catch {
      toast.error("Не вдалося видалити подію");
    }
  };

  const handleSendTestTelegram = async () => {
    if (isSendingTelegram) return;
    setIsSendingTelegram(true);
    const toastId = toast.loading(
      "Надсилання фінансового радару в Telegram..."
    );
    try {
      const res = await fetch("/api/cron/calendar-alerts?force=true");
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || "Помилка відправки");
      }

      if (data.sent) {
        triggerHaptic("success");
        toast.success("Радар успішно надіслано в Telegram!", {
          id: toastId,
          description: `Знайдено подій на найближчі дні: ${data.alertsCount}`,
        });
      } else {
        toast.info("Перевірте TELEGRAM_BOT_TOKEN та CHAT_ID", {
          id: toastId,
          description: data.message || "Повідомлення не відправлено",
        });
      }
    } catch (err: unknown) {
      triggerHaptic("error");
      toast.error(
        err instanceof Error ? err.message : "Помилка зв'язку з ботом",
        { id: toastId }
      );
    } finally {
      setIsSendingTelegram(false);
    }
  };

  return {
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
    newNotifyDays,
    setNewNotifyDays,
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
  };
}
