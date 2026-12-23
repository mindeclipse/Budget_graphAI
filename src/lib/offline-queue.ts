import { TransactionMetadata } from "@/types/finance";

export interface QueuedTransactionPayload {
  amount: number;
  currency?: "UAH" | "USD" | "EUR" | "PLN";
  merchant_raw: string;
  category_name?: string;
  source?:
    | "manual"
    | "monobank"
    | "recurring"
    | "csv"
    | "inzhur_statement"
    | "bank_receipt_pdf"
    | "privatbank_statement"
    | "apple_pay";
  type?: "expense" | "income" | "investment" | "transfer";
  created_at?: string;
  parent_transaction_id?: number | null;
  original_amount?: number | null;
  original_currency?: string | null;
  exclude_from_budget?: boolean;
  external_id?: string;
  tags?: string[];
  metadata?: TransactionMetadata | null;
}

export interface QueuedTransaction {
  tempId: number;
  payload: QueuedTransactionPayload;
  timestamp: number;
  retryCount: number;
}

export const MAX_OFFLINE_RETRY_COUNT = 10;
const STORAGE_KEY = "budget_offline_transaction_queue";
const SYNC_LOCK_NAME = "budget_offline_queue_sync";

function dispatchQueueChanged(count: number): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent("offline_queue_changed", {
      detail: { count },
    })
  );
}

function buildOfflineExternalId(tempId: number): string {
  const randomSuffix =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `offline_${Math.abs(tempId)}_${randomSuffix}`;
}

export function getOfflineQueue(): QueuedTransaction[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveOfflineQueue(queue: QueuedTransaction[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(queue));
    dispatchQueueChanged(queue.length);
  } catch (err) {
    console.error("[OfflineQueue] Failed to save queue to localStorage:", err);
  }
}

/**
 * Атомарно оновлює або видаляє окремий елемент черги поверх найсвіжішого стану localStorage,
 * щоб не затерти транзакції, додані паралельно під час мережевого запиту.
 */
function updateQueueItemInStorage(
  tempId: number,
  action: { type: "remove" } | { type: "retry"; nextRetryCount: number }
): void {
  const latestQueue = getOfflineQueue();
  const nextQueue =
    action.type === "remove"
      ? latestQueue.filter((item) => item.tempId !== tempId)
      : latestQueue.map((item) =>
          item.tempId === tempId
            ? { ...item, retryCount: action.nextRetryCount }
            : item
        );
  saveOfflineQueue(nextQueue);
}

let queueCounter = 0;

export function enqueueTransaction(
  payload: QueuedTransactionPayload,
  tempId?: number
): QueuedTransaction {
  const queue = getOfflineQueue();
  const id = tempId || -(Date.now() * 1000 + (++queueCounter % 1000));
  const payloadWithIdempotency: QueuedTransactionPayload = {
    ...payload,
    external_id: payload.external_id || buildOfflineExternalId(id),
  };
  const item: QueuedTransaction = {
    tempId: id,
    payload: payloadWithIdempotency,
    timestamp: Date.now(),
    retryCount: 0,
  };
  queue.push(item);
  saveOfflineQueue(queue);
  return item;
}

export function removeQueuedTransaction(tempId: number): void {
  const queue = getOfflineQueue().filter((item) => item.tempId !== tempId);
  saveOfflineQueue(queue);
}

export function clearOfflineQueue(): void {
  if (typeof window === "undefined") return;
  localStorage.removeItem(STORAGE_KEY);
  dispatchQueueChanged(0);
}

let isSyncInProgress = false;

async function withSyncLock<T>(
  work: () => Promise<T>,
  onBusy: () => T
): Promise<T> {
  if (isSyncInProgress) {
    return onBusy();
  }

  const runGuarded = async () => {
    if (isSyncInProgress) return onBusy();
    isSyncInProgress = true;
    try {
      return await work();
    } finally {
      isSyncInProgress = false;
    }
  };

  if (
    typeof navigator !== "undefined" &&
    navigator.locks &&
    typeof navigator.locks.request === "function"
  ) {
    return navigator.locks.request(
      SYNC_LOCK_NAME,
      { ifAvailable: true },
      async (lock) => {
        if (!lock) return onBusy();
        return runGuarded();
      }
    );
  }

  return runGuarded();
}

function isRetryableStatus(status: number): boolean {
  return (
    status === 401 ||
    status === 403 ||
    status === 408 ||
    status === 429 ||
    status >= 500
  );
}

/**
 * Синхронізація накопичених офлайн-транзакцій із сервером.
 * Захищена Web Locks API + in-memory mutex від паралельних запусків,
 * оновлює елементи поштучно (без затирання нових записів) та обмежує retryCount.
 */
export async function syncOfflineQueue(): Promise<{
  synced: number;
  failed: number;
  remaining: number;
}> {
  const initialQueue = getOfflineQueue();
  if (initialQueue.length === 0) {
    return { synced: 0, failed: 0, remaining: 0 };
  }

  return withSyncLock(
    async () => {
      const queueSnapshot = getOfflineQueue();
      if (queueSnapshot.length === 0) {
        return { synced: 0, failed: 0, remaining: 0 };
      }

      let syncedCount = 0;
      let failedCount = 0;

      for (const item of queueSnapshot) {
        if (item.retryCount >= MAX_OFFLINE_RETRY_COUNT) {
          console.warn(
            `[OfflineQueue] Dropping transaction ${item.tempId} after reaching max retries (${MAX_OFFLINE_RETRY_COUNT})`
          );
          updateQueueItemInStorage(item.tempId, { type: "remove" });
          failedCount++;
          continue;
        }

        const payloadToSend: QueuedTransactionPayload = {
          ...item.payload,
          external_id:
            item.payload.external_id || buildOfflineExternalId(item.tempId),
        };

        try {
          const res = await fetch("/api/transactions", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payloadToSend),
          });

          if (res.ok) {
            updateQueueItemInStorage(item.tempId, { type: "remove" });
            syncedCount++;
          } else if (isRetryableStatus(res.status)) {
            const nextRetryCount = item.retryCount + 1;
            if (nextRetryCount >= MAX_OFFLINE_RETRY_COUNT) {
              console.warn(
                `[OfflineQueue] Dropping transaction ${item.tempId} after ${nextRetryCount} failed retries (status ${res.status})`
              );
              updateQueueItemInStorage(item.tempId, { type: "remove" });
            } else {
              console.warn(
                `[OfflineQueue] Preserving transaction ${item.tempId} after retryable status ${res.status}`
              );
              updateQueueItemInStorage(item.tempId, {
                type: "retry",
                nextRetryCount,
              });
            }
            failedCount++;
          } else {
            // Постійна помилка валідації (400/422) — запис невалідний, прибираємо з черги
            console.warn(
              `[OfflineQueue] Transaction ${item.tempId} rejected by server with status ${res.status}`
            );
            updateQueueItemInStorage(item.tempId, { type: "remove" });
            failedCount++;
          }
        } catch {
          // Мережа все ще недоступна
          const nextRetryCount = item.retryCount + 1;
          if (nextRetryCount >= MAX_OFFLINE_RETRY_COUNT) {
            console.warn(
              `[OfflineQueue] Dropping transaction ${item.tempId} after ${nextRetryCount} network failures`
            );
            updateQueueItemInStorage(item.tempId, { type: "remove" });
          } else {
            updateQueueItemInStorage(item.tempId, {
              type: "retry",
              nextRetryCount,
            });
          }
          failedCount++;
        }
      }

      return {
        synced: syncedCount,
        failed: failedCount,
        remaining: getOfflineQueue().length,
      };
    },
    () => ({ synced: 0, failed: 0, remaining: getOfflineQueue().length })
  );
}
