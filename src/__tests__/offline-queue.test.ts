import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  getOfflineQueue,
  saveOfflineQueue,
  enqueueTransaction,
  removeQueuedTransaction,
  clearOfflineQueue,
  syncOfflineQueue,
  MAX_OFFLINE_RETRY_COUNT,
} from "@/lib/offline-queue";

let store: Record<string, string> = {};
const localStorageMock = {
  getItem: (key: string) => store[key] || null,
  setItem: (key: string, val: string) => {
    store[key] = String(val);
  },
  removeItem: (key: string) => {
    delete store[key];
  },
  clear: () => {
    store = {};
  },
};

interface MockCustomEvent {
  type: string;
  detail?: unknown;
}
type MockEventHandler = (ev: MockCustomEvent) => void;
const listeners: Record<string, MockEventHandler[]> = {};
const windowMock = {
  localStorage: localStorageMock,
  addEventListener: (event: string, cb: MockEventHandler) => {
    listeners[event] = listeners[event] || [];
    listeners[event].push(cb);
  },
  removeEventListener: (event: string, cb: MockEventHandler) => {
    listeners[event] = (listeners[event] || []).filter((fn) => fn !== cb);
  },
  dispatchEvent: (ev: MockCustomEvent) => {
    const handlers = listeners[ev.type] || [];
    handlers.forEach((fn) => fn(ev));
    return true;
  },
};

const g = globalThis as unknown as Record<string, unknown>;
g.localStorage = localStorageMock;
g.window = windowMock;
g.CustomEvent = class CustomEventMock {
  type: string;
  detail: unknown;
  constructor(type: string, params?: { detail?: unknown }) {
    this.type = type;
    this.detail = params?.detail;
  }
};

describe("Offline Queue Management (PWA)", () => {
  beforeEach(() => {
    localStorageMock.clear();
  });

  it("повертає порожній масив, якщо черга в localStorage чиста", () => {
    expect(getOfflineQueue()).toEqual([]);
  });

  it("успішно додає транзакцію в чергу та призначає tempId", () => {
    const payload = {
      amount: 450,
      currency: "UAH" as const,
      merchant_raw: "АТБ",
      category_name: "Продукти",
      type: "expense" as const,
    };

    const item = enqueueTransaction(payload);
    expect(typeof item.tempId).toBe("number");

    const queue = getOfflineQueue();
    expect(queue.length).toBe(1);
    expect(queue[0].tempId).toBe(item.tempId);
    expect(queue[0].payload.merchant_raw).toBe("АТБ");
    expect(queue[0].retryCount).toBe(0);
  });

  it("видаляє транзакцію з черги за tempId після успішної синхронізації", () => {
    const item1 = enqueueTransaction({
      amount: 100,
      merchant_raw: "Кава",
      type: "expense",
    });
    const item2 = enqueueTransaction({
      amount: 200,
      merchant_raw: "Таксі",
      type: "expense",
    });

    expect(getOfflineQueue().length).toBe(2);

    removeQueuedTransaction(item1.tempId);
    const remaining = getOfflineQueue();
    expect(remaining.length).toBe(1);
    expect(remaining[0].tempId).toBe(item2.tempId);
  });

  it("зберігає чергу та оновлює лічильник спроб (retryCount)", () => {
    const item = enqueueTransaction({
      amount: 50,
      merchant_raw: "Метро",
      type: "expense",
    });
    expect(item.retryCount).toBe(0);

    const queue = getOfflineQueue();
    queue[0].retryCount += 1;
    saveOfflineQueue(queue);

    const updatedQueue = getOfflineQueue();
    expect(updatedQueue[0].retryCount).toBe(1);
  });

  it("надсилає подію offline_queue_changed у window", () => {
    const listener = vi.fn();
    window.addEventListener("offline_queue_changed", listener);

    enqueueTransaction({
      amount: 75,
      merchant_raw: "Чай",
      type: "expense",
    });

    expect(listener).toHaveBeenCalled();
    window.removeEventListener("offline_queue_changed", listener);
  });

  it("очищає всю чергу за викликом clearOfflineQueue", () => {
    enqueueTransaction({ amount: 10, merchant_raw: "A", type: "expense" });
    enqueueTransaction({ amount: 20, merchant_raw: "B", type: "expense" });
    expect(getOfflineQueue().length).toBe(2);

    clearOfflineQueue();
    expect(getOfflineQueue()).toEqual([]);
  });

  it("генерує стабільний external_id і зберігає паралельно додані елементи під час syncOfflineQueue", async () => {
    const first = enqueueTransaction({
      amount: 120,
      merchant_raw: "Сільпо",
      type: "expense",
    });
    expect(first.payload.external_id).toMatch(/^offline_/);

    let concurrentItemId = 0;
    global.fetch = vi.fn(async () => {
      // Симулюємо паралельне додавання транзакції у момент виконання мережевого запиту
      const added = enqueueTransaction({
        amount: 85,
        merchant_raw: "Аптека",
        type: "expense",
      });
      concurrentItemId = added.tempId;
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }) as typeof fetch;

    const result = await syncOfflineQueue();
    expect(result.synced).toBe(1);
    expect(result.failed).toBe(0);

    const remaining = getOfflineQueue();
    expect(remaining.length).toBe(1);
    expect(remaining[0].tempId).toBe(concurrentItemId);
    expect(remaining[0].payload.merchant_raw).toBe("Аптека");
  });

  it("прибирає завислі транзакції після досягнення MAX_OFFLINE_RETRY_COUNT", async () => {
    const item = enqueueTransaction({
      amount: 300,
      merchant_raw: "Нестабільний запит",
      type: "expense",
    });

    const queue = getOfflineQueue();
    queue[0].retryCount = MAX_OFFLINE_RETRY_COUNT - 1;
    saveOfflineQueue(queue);

    global.fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: "Server Error" }), { status: 500 })
    ) as typeof fetch;

    const result = await syncOfflineQueue();
    expect(result.failed).toBe(1);
    expect(result.remaining).toBe(0);
    expect(
      getOfflineQueue().find((q) => q.tempId === item.tempId)
    ).toBeUndefined();
  });

  it("видаляє невалідний 400 запис, але зберігає при тимчасовому 429 із тим самим external_id", async () => {
    enqueueTransaction({
      amount: 400,
      merchant_raw: "Поганий запис",
      type: "expense",
    });
    const retryable = enqueueTransaction({
      amount: 500,
      merchant_raw: "Лімітний запит",
      type: "expense",
    });

    const sentPayloads: string[] = [];
    global.fetch = vi.fn(async (_url, init) => {
      const body = String(init?.body || "");
      sentPayloads.push(body);
      if (body.includes("Поганий запис")) {
        return new Response(JSON.stringify({ error: "Bad request" }), {
          status: 400,
        });
      }
      return new Response(JSON.stringify({ error: "Rate limited" }), {
        status: 429,
      });
    }) as typeof fetch;

    const result = await syncOfflineQueue();
    expect(result.synced).toBe(0);
    expect(result.failed).toBe(2);
    expect(result.remaining).toBe(1);

    const remaining = getOfflineQueue();
    expect(remaining[0].tempId).toBe(retryable.tempId);
    expect(remaining[0].retryCount).toBe(1);
    expect(remaining[0].payload.external_id).toBe(
      retryable.payload.external_id
    );
  });
});
