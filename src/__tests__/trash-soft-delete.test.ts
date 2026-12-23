import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mockCheckAuthSession = vi.fn<() => Promise<boolean>>();
const mockSyncRoundupGoalForParentLifecycle = vi.fn();

const mockState = {
  deletedRows: [] as Array<{ table: string; filter: string; value: unknown }>,
  updatedRows: [] as Array<{
    table: string;
    payload: Record<string, unknown>;
    filter: string;
    value: unknown;
  }>,
  trashList: [] as Array<Record<string, unknown>>,
  restoreRow: null as Record<string, unknown> | null,
  restoreError: null as { code?: string; message?: string } | null,
  softDeleteError: null as { code?: string; message?: string } | null,
};

function createFakeSupabase() {
  return {
    from: (table: string) => ({
      select: () => {
        const filters: Record<string, unknown> = {};
        const query = {
          is: (col: string, val: unknown) => {
            filters[col] = val;
            return query;
          },
          not: (col: string, op: string, val: unknown) => {
            filters[`${col}_${op}`] = val;
            return query;
          },
          gte: () => query,
          lte: () => query,
          order: () => query,
          range: async () => ({
            data: mockState.trashList,
            error: null,
          }),
          eq: () => query,
          maybeSingle: async () => ({
            data: mockState.restoreRow,
            error: null,
          }),
        };
        return query;
      },
      update: (payload: Record<string, unknown>) => ({
        eq: (col: string, val: unknown) => {
          mockState.updatedRows.push({
            table,
            payload,
            filter: col,
            value: val,
          });
          const resultObj = {
            error:
              col === "id" && payload.deleted_at !== undefined
                ? payload.deleted_at === null
                  ? mockState.restoreError
                  : mockState.softDeleteError
                : null,
            select: () => ({
              maybeSingle: async () => ({
                data: mockState.restoreRow,
                error: mockState.restoreError,
              }),
            }),
          };
          return resultObj;
        },
      }),
      delete: () => ({
        eq: async (col: string, val: unknown) => {
          mockState.deletedRows.push({ table, filter: col, value: val });
          return { error: null };
        },
        not: async (col: string, op: string, val: unknown) => {
          mockState.deletedRows.push({
            table,
            filter: `${col}:${op}`,
            value: val,
          });
          return { error: null };
        },
      }),
    }),
  };
}

vi.mock("@/lib/api-auth", () => ({
  checkAuthSession: () => mockCheckAuthSession(),
  getSafeErrorMessage: (err: unknown) =>
    err instanceof Error ? err.message : "Unknown error",
}));

vi.mock("@/app/api/transactions/auth", () => ({
  checkAuthSession: () => mockCheckAuthSession(),
  getSafeErrorMessage: (err: unknown) =>
    err instanceof Error ? err.message : "Unknown error",
}));

vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdmin: () => createFakeSupabase(),
}));

vi.mock("@/lib/roundup-utils", () => ({
  syncRoundupGoalForParentLifecycle: (...args: unknown[]) =>
    mockSyncRoundupGoalForParentLifecycle(...args),
}));

import { GET, DELETE } from "@/app/api/transactions/route";
import { POST as RESTORE } from "@/app/api/transactions/restore/route";
import {
  calculateTrashDaysRemaining,
  TRASH_RETENTION_DAYS,
} from "@/components/TrashModal";

describe("Trash Soft-Delete & Restore Integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckAuthSession.mockResolvedValue(true);
    mockState.deletedRows = [];
    mockState.updatedRows = [];
    mockState.trashList = [];
    mockState.restoreRow = { id: 55, parent_transaction_id: null };
    mockState.restoreError = null;
    mockState.softDeleteError = null;
  });

  describe("DELETE /api/transactions", () => {
    it("повертає 401 без активної сесії та 400 для невалідного ID", async () => {
      mockCheckAuthSession.mockResolvedValueOnce(false);
      const unauth = await DELETE(
        new NextRequest("http://localhost/api/transactions?id=55", {
          method: "DELETE",
        })
      );
      expect(unauth.status).toBe(401);

      const badId = await DELETE(
        new NextRequest("http://localhost/api/transactions?id=-5", {
          method: "DELETE",
        })
      );
      expect(badId.status).toBe(400);
    });

    it("виконує каскадне soft-delete батьківської транзакції та повертає roundup у подушку", async () => {
      const res = await DELETE(
        new NextRequest("http://localhost/api/transactions?id=55", {
          method: "DELETE",
        })
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.softDeleted).toBe(true);

      expect(mockSyncRoundupGoalForParentLifecycle).toHaveBeenCalledWith(
        expect.anything(),
        55,
        "revert"
      );

      expect(
        mockState.updatedRows.some(
          (u) =>
            u.table === "transactions" &&
            u.filter === "id" &&
            u.value === 55 &&
            typeof u.payload.deleted_at === "string"
        )
      ).toBe(true);
      expect(
        mockState.updatedRows.some(
          (u) =>
            u.table === "transactions" &&
            u.filter === "parent_transaction_id" &&
            u.value === 55
        )
      ).toBe(true);
    });

    it("виконує безповоротне видалення (permanent=true) та повне очищення кошика (clear_trash=true)", async () => {
      const permRes = await DELETE(
        new NextRequest(
          "http://localhost/api/transactions?id=77&permanent=true",
          { method: "DELETE" }
        )
      );
      expect(permRes.status).toBe(200);
      expect(await permRes.json()).toEqual({ success: true, permanent: true });
      expect(mockState.deletedRows).toContainEqual({
        table: "transactions",
        filter: "parent_transaction_id",
        value: 77,
      });
      expect(mockState.deletedRows).toContainEqual({
        table: "transactions",
        filter: "id",
        value: 77,
      });

      const clearRes = await DELETE(
        new NextRequest("http://localhost/api/transactions?clear_trash=true", {
          method: "DELETE",
        })
      );
      expect(clearRes.status).toBe(200);
      expect(mockState.deletedRows).toContainEqual({
        table: "transactions",
        filter: "deleted_at:is",
        value: null,
      });
    });
  });

  describe("POST /api/transactions/restore & GET ?trash=true", () => {
    it("відновлює транзакцію, її дочірні спліти та батьківський запис і повторно зараховує roundup", async () => {
      mockState.restoreRow = { id: 88, parent_transaction_id: 40 };

      const res = await RESTORE(
        new NextRequest("http://localhost/api/transactions/restore", {
          method: "POST",
          body: JSON.stringify({ id: 88 }),
        })
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);

      expect(mockSyncRoundupGoalForParentLifecycle).toHaveBeenCalledWith(
        expect.anything(),
        88,
        "reapply"
      );

      expect(mockState.updatedRows).toContainEqual({
        table: "transactions",
        payload: { deleted_at: null },
        filter: "id",
        value: 88,
      });
      expect(mockState.updatedRows).toContainEqual({
        table: "transactions",
        payload: { deleted_at: null },
        filter: "parent_transaction_id",
        value: 88,
      });
      expect(mockState.updatedRows).toContainEqual({
        table: "transactions",
        payload: { deleted_at: null },
        filter: "id",
        value: 40,
      });
    });

    it("повертає 401/400 у /restore при невалідних умовах та читає кошик через GET ?trash=true", async () => {
      const bad = await RESTORE(
        new NextRequest("http://localhost/api/transactions/restore", {
          method: "POST",
          body: JSON.stringify({ id: "abc" }),
        })
      );
      expect(bad.status).toBe(400);

      mockCheckAuthSession.mockResolvedValueOnce(false);
      const unauth = await RESTORE(
        new NextRequest("http://localhost/api/transactions/restore", {
          method: "POST",
          body: JSON.stringify({ id: 10 }),
        })
      );
      expect(unauth.status).toBe(401);

      mockState.trashList = [{ id: 12, merchant_raw: "Deleted Item" }];
      const getTrash = await GET(
        new NextRequest("http://localhost/api/transactions?trash=true")
      );
      expect(getTrash.status).toBe(200);
      const getBody = await getTrash.json();
      expect(getBody.transactions).toHaveLength(1);
    });
  });

  describe("TrashModal calculateTrashDaysRemaining", () => {
    it("рахує залишок днів з 10-денного вікна зберігання без одиниць менше 1", () => {
      const nowMs = Date.UTC(2026, 11, 23, 12, 0, 0);
      expect(calculateTrashDaysRemaining(null, nowMs)).toBe(
        TRASH_RETENTION_DAYS
      );

      const twoDaysAgo = new Date(
        nowMs - 2 * 24 * 60 * 60 * 1000
      ).toISOString();
      expect(calculateTrashDaysRemaining(twoDaysAgo, nowMs)).toBe(8);

      const fifteenDaysAgo = new Date(
        nowMs - 15 * 24 * 60 * 60 * 1000
      ).toISOString();
      expect(calculateTrashDaysRemaining(fifteenDaysAgo, nowMs)).toBe(1);
    });
  });
});
