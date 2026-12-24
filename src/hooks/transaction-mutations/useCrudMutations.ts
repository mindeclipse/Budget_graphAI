import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Transaction, TransactionMetadata } from "@/types/finance";
import { triggerHaptic } from "@/lib/haptics";
import {
  enqueueTransaction,
  QueuedTransactionPayload,
} from "@/lib/offline-queue";
import { UpdateTransactionPayload, CreateTransactionPayload } from "./types";

class HttpRequestError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "HttpRequestError";
    this.status = status;
  }
}

function toQueuedPayload(
  payload: CreateTransactionPayload,
  externalId?: string
): QueuedTransactionPayload {
  return {
    amount: payload.amount,
    currency: payload.currency || "UAH",
    merchant_raw: payload.merchant_raw,
    category_name: payload.category_name || "Інше",
    source: payload.source || "manual",
    type: payload.type || "expense",
    created_at: payload.created_at || new Date().toISOString(),
    exclude_from_budget: payload.exclude_from_budget ?? false,
    external_id: externalId,
    tags: payload.tags,
    metadata: payload.metadata ?? null,
  };
}

function createOptimisticTransaction(
  tempId: number,
  payload: CreateTransactionPayload
): Transaction {
  return {
    id: tempId,
    amount: payload.amount,
    currency: payload.currency || "UAH",
    merchant_raw: payload.merchant_raw,
    category_name: payload.category_name || "Інше",
    source: payload.source || "manual",
    type: payload.type || "expense",
    created_at: payload.created_at || new Date().toISOString(),
    exclude_from_budget: payload.exclude_from_budget ?? false,
    tags: payload.tags || [],
    metadata: payload.metadata || null,
  };
}

export function useCrudMutations() {
  const queryClient = useQueryClient();

  // 1. Оновлення транзакції
  const updateMutation = useMutation({
    mutationFn: async (payload: UpdateTransactionPayload) => {
      const res = await fetch("/api/transactions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Не вдалося оновити транзакцію");
      }
      return res.json();
    },
    onMutate: async (newTxData) => {
      await queryClient.cancelQueries({ queryKey: ["transactions"] });

      const previousData = queryClient.getQueriesData<Transaction[]>({
        queryKey: ["transactions"],
      });

      queryClient.setQueriesData<Transaction[]>(
        { queryKey: ["transactions"] },
        (old = []) =>
          old.map((item) =>
            item.id === newTxData.id
              ? {
                  ...item,
                  amount: newTxData.amount ?? item.amount,
                  category_name: newTxData.category_name ?? item.category_name,
                  merchant_raw:
                    newTxData.clean_title ??
                    newTxData.merchant_raw ??
                    item.merchant_raw,
                  tags: newTxData.tags ?? item.tags,
                  exclude_from_budget:
                    newTxData.exclude_from_budget !== undefined
                      ? newTxData.exclude_from_budget
                      : item.exclude_from_budget,
                  metadata:
                    newTxData.metadata !== undefined
                      ? (() => {
                          if (newTxData.metadata === null) return null;
                          const merged: TransactionMetadata = {
                            ...newTxData.metadata,
                          };
                          if (merged.receipt === null) {
                            delete merged.receipt;
                          } else if (
                            merged.receipt === undefined &&
                            item.metadata?.receipt
                          ) {
                            merged.receipt = item.metadata.receipt;
                          }
                          return merged;
                        })()
                      : item.metadata,
                }
              : item
          )
      );

      triggerHaptic("selection");
      return { previousData };
    },
    onError: (err, _, context) => {
      if (context?.previousData) {
        context.previousData.forEach(([queryKey, data]) => {
          queryClient.setQueryData(queryKey, data);
        });
      }
      toast.error("Помилка оновлення", {
        description:
          err instanceof Error ? err.message : "Не вдалося зберегти зміни",
      });
    },
    onSettled: () => {
      queryClient.invalidateQueries({
        queryKey: ["transactions"],
        refetchType: "all",
      });
      queryClient.invalidateQueries({
        queryKey: ["analytics"],
        refetchType: "all",
      });
      queryClient.invalidateQueries({
        queryKey: ["wealth", "summary"],
        refetchType: "all",
      });
      queryClient.invalidateQueries({
        queryKey: ["recurring", "radar"],
        refetchType: "all",
      });
      queryClient.invalidateQueries({
        queryKey: ["calendar-events"],
        refetchType: "all",
      });
    },
  });

  // 2. Створення транзакції (з підтримкою офлайн-черги лише при реальній втраті мережі)
  const createMutation = useMutation({
    // networkMode: "always" гарантує виконання mutationFn навіть при navigator.onLine === false,
    // щоб офлайн-черга (enqueueTransaction) спрацьовувала замість паузи TanStack Query.
    networkMode: "always",
    mutationFn: async (payload: CreateTransactionPayload) => {
      const tempId = -Date.now();
      const idempotencyKey =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? `tx_${crypto.randomUUID()}`
          : `tx_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      const queuedPayload = toQueuedPayload(payload, idempotencyKey);

      // Якщо браузер гарантовано офлайн — одразу додаємо в локальну чергу
      if (typeof window !== "undefined" && !navigator.onLine) {
        const item = enqueueTransaction(queuedPayload, tempId);
        return {
          success: true,
          transaction: createOptimisticTransaction(item.tempId, payload),
          isOffline: true,
        };
      }

      try {
        const res = await fetch("/api/transactions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...payload,
            external_id: idempotencyKey,
          }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new HttpRequestError(
            err.error || "Не вдалося створити транзакцію",
            res.status
          );
        }
        return res.json();
      } catch (err) {
        // Серверні 4xx/5xx помилки НЕ маскуємо під офлайн-збереження
        if (err instanceof HttpRequestError) {
          throw err;
        }
        // Fallback в офлайн-чергу лише у випадку реального мережевого збою (TypeError / offline)
        const item = enqueueTransaction(queuedPayload, tempId);
        return {
          success: true,
          transaction: createOptimisticTransaction(item.tempId, payload),
          isOffline: true,
        };
      }
    },
    onMutate: async (newTx) => {
      await queryClient.cancelQueries({ queryKey: ["transactions"] });

      const previousData = queryClient.getQueriesData<Transaction[]>({
        queryKey: ["transactions"],
      });

      const tempId = -Date.now();
      const optimisticTx = createOptimisticTransaction(tempId, newTx);
      const txType = newTx.type || "expense";

      queryClient.setQueriesData<Transaction[]>(
        {
          queryKey: ["transactions"],
          predicate: (query) => {
            if (query.queryKey[1] === "investment") {
              return txType === "investment";
            }
            return true;
          },
        },
        (old = []) => [optimisticTx, ...old]
      );

      triggerHaptic("success");
      return { previousData };
    },
    onSuccess: (data) => {
      if (data?.isOffline) {
        toast.info("Збережено офлайн", {
          id: "offline-tx-saved",
          description: "Транзакція синхронізується при появі інтернету",
        });
      }
    },
    onError: (err, _, context) => {
      if (context?.previousData) {
        context.previousData.forEach(([queryKey, data]) => {
          queryClient.setQueryData(queryKey, data);
        });
      }
      toast.error("Помилка створення", {
        description:
          err instanceof Error ? err.message : "Не вдалося зберегти транзакцію",
      });
    },
    onSettled: (data) => {
      // Не перезаписуємо оптимістичний офлайн-запис рефетчем, поки черга не синхронізована
      if (data?.isOffline) {
        return;
      }
      queryClient.invalidateQueries({
        queryKey: ["transactions"],
        refetchType: "all",
      });
      queryClient.invalidateQueries({
        queryKey: ["analytics"],
        refetchType: "all",
      });
      queryClient.invalidateQueries({
        queryKey: ["wealth", "summary"],
        refetchType: "all",
      });
      queryClient.invalidateQueries({
        queryKey: ["recurring", "radar"],
        refetchType: "all",
      });
      queryClient.invalidateQueries({
        queryKey: ["calendar-events"],
        refetchType: "all",
      });
    },
  });

  // 3. М'яке видалення транзакції
  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      const res = await fetch(`/api/transactions?id=${id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Не вдалося видалити транзакцію");
      }
      return res.json();
    },
    onMutate: async (deletedId) => {
      await queryClient.cancelQueries({ queryKey: ["transactions"] });

      const previousData = queryClient.getQueriesData<Transaction[]>({
        queryKey: ["transactions"],
      });

      let deletedItem: Transaction | undefined;

      queryClient.setQueriesData<Transaction[]>(
        { queryKey: ["transactions"] },
        (old = []) => {
          deletedItem = old.find((t) => t.id === deletedId);
          return old.filter((t) => t.id !== deletedId);
        }
      );

      triggerHaptic("warning");
      return { previousData, deletedItem };
    },
    onSuccess: (_, deletedId, context) => {
      const deletedMerchant = context?.deletedItem?.merchant_raw || "Операцію";
      toast.success(`${deletedMerchant} переміщено в кошик`, {
        id: `tx-deleted-${deletedId}`,
        action: {
          label: "Відновити",
          onClick: async () => {
            try {
              const res = await fetch("/api/transactions/restore", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ id: deletedId }),
              });
              if (!res.ok) throw new Error("Не вдалося відновити");
              triggerHaptic("success");
              queryClient.invalidateQueries({ queryKey: ["transactions"] });
              queryClient.invalidateQueries({ queryKey: ["analytics"] });
              queryClient.invalidateQueries({
                queryKey: ["wealth", "summary"],
              });
              queryClient.invalidateQueries({
                queryKey: ["recurring", "radar"],
              });
              queryClient.invalidateQueries({
                queryKey: ["calendar-events"],
              });
              toast.success("Транзакцію успішно відновлено");
            } catch {
              toast.error("Помилка відновлення транзакції");
            }
          },
        },
      });
    },
    onError: (err, _, context) => {
      if (context?.previousData) {
        context.previousData.forEach(([queryKey, data]) => {
          queryClient.setQueryData(queryKey, data);
        });
      }
      toast.error("Помилка видалення", {
        description:
          err instanceof Error ? err.message : "Не вдалося видалити операцію",
      });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: ["analytics"] });
      queryClient.invalidateQueries({ queryKey: ["wealth", "summary"] });
      queryClient.invalidateQueries({ queryKey: ["recurring", "radar"] });
      queryClient.invalidateQueries({ queryKey: ["calendar-events"] });
    },
  });

  return {
    updateMutation,
    createMutation,
    deleteMutation,
  };
}
