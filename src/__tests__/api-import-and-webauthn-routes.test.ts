import { describe, it, expect, vi, beforeEach } from "vitest";

const mockCookieGet = vi.hoisted(() => vi.fn());
const mockCookieSet = vi.hoisted(() => vi.fn());
const mockCookieDelete = vi.hoisted(() => vi.fn());
const mockVerifySessionToken = vi.hoisted(() => vi.fn());
const mockSealChallengeToken = vi.hoisted(() => vi.fn());
const mockVerifyChallengeToken = vi.hoisted(() => vi.fn());
const mockStoreServerChallenge = vi.hoisted(() => vi.fn());
const mockConsumeServerChallenge = vi.hoisted(() => vi.fn());
const mockInvalidateWebAuthnCache = vi.hoisted(() => vi.fn());
const mockGenerateRegistrationOptions = vi.hoisted(() => vi.fn());
const mockVerifyRegistrationResponse = vi.hoisted(() => vi.fn());
const mockParseBankStatementRows = vi.hoisted(() => vi.fn());
const mockGetCommercialRates = vi.hoisted(() => vi.fn());

const mockState = vi.hoisted(() => ({
  credentials: [] as Array<{ id: string; transports: string[] }>,
  insertedCredential: null as Record<string, unknown> | null,
  existingExternalIds: [] as string[],
  merchantRules: [] as Array<{
    pattern: string;
    clean_merchant: string;
    category_name: string;
  }>,
  insertedTransactions: [] as Array<Record<string, unknown>>,
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: mockCookieGet,
    set: mockCookieSet,
    delete: mockCookieDelete,
  }),
}));

vi.mock("@/lib/session", () => ({
  verifySessionToken: mockVerifySessionToken,
  sealChallengeToken: mockSealChallengeToken,
  verifyChallengeToken: mockVerifyChallengeToken,
}));

vi.mock("@/lib/webauthn-rp", () => ({
  getWebAuthnRpInfo: () => ({
    rpID: "localhost",
    expectedOrigin: "http://localhost:3000",
  }),
  storeServerChallenge: mockStoreServerChallenge,
  consumeServerChallenge: mockConsumeServerChallenge,
}));

vi.mock("@/lib/webauthn-cache", () => ({
  invalidateWebAuthnCache: mockInvalidateWebAuthnCache,
}));

vi.mock("@simplewebauthn/server", () => ({
  generateRegistrationOptions: mockGenerateRegistrationOptions,
  verifyRegistrationResponse: mockVerifyRegistrationResponse,
}));

vi.mock("@/lib/bank-statement", () => ({
  parseBankStatementRows: mockParseBankStatementRows,
}));

vi.mock("@/lib/currency", () => ({
  getCommercialRates: mockGetCommercialRates,
}));

vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdmin: () => ({
    from: (table: string) => {
      if (table === "webauthn_credentials") {
        return {
          select: async () => ({
            data: mockState.credentials,
            error: null,
          }),
          insert: async (payload: Record<string, unknown>) => {
            mockState.insertedCredential = payload;
            return { error: null };
          },
        };
      }
      if (table === "transactions") {
        return {
          select: () => ({
            in: async () => ({
              data: mockState.existingExternalIds.map((external_id) => ({
                external_id,
              })),
              error: null,
            }),
          }),
          insert: (chunk: Array<Record<string, unknown>>) => {
            mockState.insertedTransactions.push(...chunk);
            return {
              select: async () => ({
                data: chunk.map((_, idx) => ({ id: idx + 1 })),
                error: null,
              }),
            };
          },
        };
      }
      if (table === "merchant_rules") {
        return {
          select: async () => ({
            data: mockState.merchantRules,
            error: null,
          }),
        };
      }
      return { select: async () => ({ data: [], error: null }) };
    },
  }),
}));

describe("WebAuthn Register & PrivatBank/CSV Import Routes Integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCookieGet.mockImplementation((name: string) => {
      if (name === "finance_session") return { value: "valid-session" };
      if (name === "webauthn_reg_challenge")
        return { value: "sealed-challenge" };
      return undefined;
    });
    mockVerifySessionToken.mockResolvedValue({ valid: true });
    mockSealChallengeToken.mockResolvedValue("sealed-token-abc");
    mockVerifyChallengeToken.mockResolvedValue({
      valid: true,
      payload: { challenge: "raw-challenge-123" },
    });
    mockConsumeServerChallenge.mockResolvedValue(true);
    mockGenerateRegistrationOptions.mockResolvedValue({
      challenge: "raw-challenge-123",
      rp: { name: "Особисті Фінанси", id: "localhost" },
    });
    mockVerifyRegistrationResponse.mockResolvedValue({
      verified: true,
      registrationInfo: {
        credential: {
          id: "cred-1",
          publicKey: new Uint8Array([1, 2, 3, 4]),
          counter: 0,
          transports: ["internal"],
        },
        credentialDeviceType: "singleDevice",
        credentialBackedUp: false,
      },
    });
    mockGetCommercialRates.mockResolvedValue({
      USD: 42,
      EUR: 45,
      PLN: 11,
      updatedAt: 0,
      source: "fallback",
    });

    mockState.credentials = [];
    mockState.insertedCredential = null;
    mockState.existingExternalIds = [];
    mockState.merchantRules = [];
    mockState.insertedTransactions = [];
  });

  describe("/api/auth/webauthn/register", () => {
    it("GET генерує options, зберігає challenge на сервері та ставить httpOnly cookie", async () => {
      const { GET } = await import("@/app/api/auth/webauthn/register/route");

      mockVerifySessionToken.mockResolvedValueOnce({ valid: false });
      expect(
        (
          await GET(
            new Request("http://localhost:3000/api/auth/webauthn/register")
          )
        ).status
      ).toBe(401);

      const res = await GET(
        new Request("http://localhost:3000/api/auth/webauthn/register")
      );
      expect(res.status).toBe(200);
      expect(mockStoreServerChallenge).toHaveBeenCalledWith(
        "raw-challenge-123",
        "register",
        300
      );
      expect(mockCookieSet).toHaveBeenCalledWith(
        "webauthn_reg_challenge",
        "sealed-token-abc",
        expect.objectContaining({ httpOnly: true, sameSite: "strict" })
      );
    });

    it("POST відхиляє одноразовий/прострочений challenge (400) та реєструє ключ при валідному verify", async () => {
      const { POST } = await import("@/app/api/auth/webauthn/register/route");

      mockConsumeServerChallenge.mockResolvedValueOnce(false);
      const replayRes = await POST(
        new Request("http://localhost:3000/api/auth/webauthn/register", {
          method: "POST",
          body: JSON.stringify({ id: "cred-1" }),
        })
      );
      expect(replayRes.status).toBe(400);

      const okRes = await POST(
        new Request("http://localhost:3000/api/auth/webauthn/register", {
          method: "POST",
          body: JSON.stringify({ id: "cred-1" }),
        })
      );
      expect(okRes.status).toBe(200);
      expect(mockState.insertedCredential).toMatchObject({
        id: "cred-1",
        device_type: "singleDevice",
      });
      expect(mockInvalidateWebAuthnCache).toHaveBeenCalledTimes(1);
    });
  });

  describe("POST /api/transactions/import-csv", () => {
    it("відхиляє неавторизовані запити, відсутній файл та підроблене .xlsx без magic bytes", async () => {
      const { POST } = await import("@/app/api/transactions/import-csv/route");

      mockVerifySessionToken.mockResolvedValueOnce({ valid: false });
      expect(
        (
          await POST(
            new Request("http://localhost/api/transactions/import-csv", {
              method: "POST",
            })
          )
        ).status
      ).toBe(401);

      const emptyForm = new FormData();
      const missingRes = await POST(
        new Request("http://localhost/api/transactions/import-csv", {
          method: "POST",
          body: emptyForm,
        })
      );
      expect(missingRes.status).toBe(400);

      const fakeXlsxForm = new FormData();
      fakeXlsxForm.append(
        "file",
        new File(["not-a-zip-archive"], "fake.xlsx", {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        })
      );
      const badMagicRes = await POST(
        new Request("http://localhost/api/transactions/import-csv", {
          method: "POST",
          body: fakeXlsxForm,
        })
      );
      expect(badMagicRes.status).toBe(400);
    });

    it("парсить CSV, відсікає дублікати external_id, застосовує merchant_rules та конвертує валюту в UAH", async () => {
      const { POST } = await import("@/app/api/transactions/import-csv/route");

      mockState.existingExternalIds = ["pb-dup-1"];
      mockState.merchantRules = [
        {
          pattern: "masterzoo",
          clean_merchant: "MasterZoo",
          category_name: "Улюбленці",
        },
      ];
      mockParseBankStatementRows.mockReturnValue({
        totalRows: 3,
        skippedRows: 0,
        transactions: [
          {
            external_id: "pb-dup-1",
            amount: 100,
            currency: "UAH",
            merchant_raw: "Already Imported",
            category_name: "Інше",
            type: "expense",
            source: "privatbank",
            created_at: "2026-12-20T10:00:00Z",
          },
          {
            external_id: "pb-new-1",
            amount: 10,
            currency: "USD",
            merchant_raw: "MASTERZOO #12",
            category_name: "Інше",
            type: "expense",
            source: "privatbank",
            created_at: "2026-12-21T12:00:00Z",
          },
        ],
      });

      const csvContent =
        "Дата;Категорія;Картка;Опис;Сума\n20.12.2026;Інше;*1234;Dup;-100\n21.12.2026;Інше;*1234;MASTERZOO;-10\n";
      const form = new FormData();
      form.append(
        "file",
        new File([csvContent], "privat-statement.csv", { type: "text/csv" })
      );

      const res = await POST(
        new Request("http://localhost/api/transactions/import-csv", {
          method: "POST",
          body: form,
        })
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.imported_count).toBe(1);
      expect(body.skipped_duplicates).toBe(1);
      expect(mockState.insertedTransactions[0]).toMatchObject({
        external_id: "pb-new-1",
        merchant_raw: "MasterZoo",
        category_name: "Улюбленці",
        amount: 420,
        currency: "UAH",
        original_amount: 10,
        original_currency: "USD",
      });
    });
  });
});
