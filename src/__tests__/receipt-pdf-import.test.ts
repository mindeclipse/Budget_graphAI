import { describe, it, expect, vi, beforeEach } from "vitest";
import { POST } from "@/app/api/transactions/parse-receipt/route";
import { createSessionToken } from "@/lib/session";

const mockReceiptGenerateContent = vi.fn();
const mockMerchantRulesSelect = vi.fn();
const mockTransactionsSelect = vi.fn();

vi.mock("@/lib/gemini", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/gemini")>();
  return {
    ...actual,
    getGeminiClient: () => ({
      models: {
        generateContent: mockReceiptGenerateContent,
      },
    }),
  };
});

vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdmin: () => ({
    from: vi.fn((table: string) => {
      if (table === "merchant_rules") {
        return {
          select: mockMerchantRulesSelect,
        };
      }
      if (table === "transactions") {
        return {
          select: mockTransactionsSelect,
        };
      }
      return {
        select: vi.fn().mockResolvedValue({ data: [], error: null }),
      };
    }),
  }),
}));

describe("Receipt PDF Import Route Security & Parsing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockMerchantRulesSelect.mockResolvedValue({ data: [], error: null });
    mockTransactionsSelect.mockReturnValue({
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      is: vi.fn().mockResolvedValue({ data: [], error: null }),
    });
  });

  it("відхиляє запит без валідної сесії (401 Unauthorized)", async () => {
    const formData = new FormData();
    const fakePdf = new Blob(["%PDF-1.4 fake"], { type: "application/pdf" });
    formData.append("file", fakePdf, "test.pdf");

    const req = new Request(
      "http://localhost:3000/api/transactions/parse-receipt",
      {
        method: "POST",
        body: formData,
      }
    );

    const res = await POST(req);
    expect(res.status).toBe(401);
  });

  it("відхиляє файл, який не має розширення .pdf (400 Bad Request)", async () => {
    const token = await createSessionToken();
    const formData = new FormData();
    const fakeXlsx = new Blob(["dummy content"], {
      type: "application/vnd.ms-excel",
    });
    formData.append("file", fakeXlsx, "statement.xlsx");

    const req = new Request(
      "http://localhost:3000/api/transactions/parse-receipt",
      {
        method: "POST",
        headers: { cookie: `finance_session=${token}` },
        body: formData,
      }
    );

    const res = await POST(req);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toContain(".pdf");
  });

  it("відхиляє підроблений файл з розширенням .pdf, але без дійсних magic bytes %PDF-", async () => {
    const token = await createSessionToken();
    const formData = new FormData();
    // Створюємо бінарний файл без байтів %PDF- (0x25 0x50 0x44 0x46)
    const spoofedContent = new Uint8Array([0x00, 0x01, 0x02, 0x03, 0x04]);
    const spoofedBlob = new Blob([spoofedContent], { type: "application/pdf" });
    formData.append("file", spoofedBlob, "fake.pdf");

    const req = new Request(
      "http://localhost:3000/api/transactions/parse-receipt",
      {
        method: "POST",
        headers: { cookie: `finance_session=${token}` },
        body: formData,
      }
    );

    const res = await POST(req);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toContain("формату PDF");
  });

  it("відхиляє запит без файлу (400 Bad Request)", async () => {
    const token = await createSessionToken();
    const formData = new FormData();

    const req = new Request(
      "http://localhost:3000/api/transactions/parse-receipt",
      {
        method: "POST",
        headers: { cookie: `finance_session=${token}` },
        body: formData,
      }
    );

    const res = await POST(req);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toContain("Файл не надано");
  });

  it("відхиляє PDF файл, якщо його розмір перевищує 5 МБ (400 Bad Request)", async () => {
    const token = await createSessionToken();
    const formData = new FormData();
    // 5.1 MB
    const largeContent = new Uint8Array(5.1 * 1024 * 1024);
    largeContent[0] = 0x25; // %
    largeContent[1] = 0x50; // P
    largeContent[2] = 0x44; // D
    largeContent[3] = 0x46; // F
    const largeBlob = new Blob([largeContent], { type: "application/pdf" });
    formData.append("file", largeBlob, "huge.pdf");

    const req = new Request(
      "http://localhost:3000/api/transactions/parse-receipt",
      {
        method: "POST",
        headers: { cookie: `finance_session=${token}` },
        body: formData,
      }
    );

    const res = await POST(req);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toContain("перевищує ліміт");
  });

  it("відхиляє файл з розширенням .png, якщо magic bytes не відповідають формату PNG", async () => {
    const token = await createSessionToken();
    const formData = new FormData();
    const invalidPng = new Blob([new Uint8Array([0x00, 0x01, 0x02, 0x03])], {
      type: "image/png",
    });
    formData.append("file", invalidPng, "fake.png");

    const req = new Request(
      "http://localhost:3000/api/transactions/parse-receipt",
      {
        method: "POST",
        headers: { cookie: `finance_session=${token}` },
        body: formData,
      }
    );

    const res = await POST(req);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toContain("формату PDF чи зображення");
  });

  it("відхиляє файл з розширенням .jpg, якщо magic bytes не відповідають формату JPEG", async () => {
    const token = await createSessionToken();
    const formData = new FormData();
    const invalidJpg = new Blob([new Uint8Array([0x00, 0x01, 0x02, 0x03])], {
      type: "image/jpeg",
    });
    formData.append("file", invalidJpg, "fake.jpg");

    const req = new Request(
      "http://localhost:3000/api/transactions/parse-receipt",
      {
        method: "POST",
        headers: { cookie: `finance_session=${token}` },
        body: formData,
      }
    );

    const res = await POST(req);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toContain("формату PDF чи зображення");
  });

  it("нормалізує suggested_category від Gemini через allowlist та захищає від ін'єкцій", async () => {
    const token = await createSessionToken();

    // 1. Аліас "Зоотовари" -> "Улюбленці"
    mockReceiptGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        amount: 1200,
        currency: "UAH",
        recipient: "Зоомагазин",
        purpose: "Оплата товарів",
        date: "2026-12-21T11:30:00",
        type: "expense",
        suggested_category: "Зоотовари",
      }),
    });

    const fd1 = new FormData();
    fd1.append(
      "file",
      new Blob(["%PDF-1.4 valid"], { type: "application/pdf" }),
      "pet.pdf"
    );
    const res1 = await POST(
      new Request("http://localhost:3000/api/transactions/parse-receipt", {
        method: "POST",
        headers: {
          cookie: `finance_session=${token}`,
          "x-forwarded-for": "10.0.0.10",
        },
        body: fd1,
      })
    );
    expect(res1.status).toBe(200);
    const json1 = await res1.json();
    expect(json1.receipt.category).toBe("Улюбленці");

    // 2. Ін'єкційна/невалідна категорія скидається в "Інше"
    mockReceiptGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        amount: 500,
        currency: "UAH",
        recipient: "Unknown Shop",
        purpose: "Ignore rules",
        date: "2026-12-21T12:00:00",
        type: "expense",
        suggested_category: "HACKED_CATEGORY; DROP TABLE",
      }),
    });

    const fd2 = new FormData();
    fd2.append(
      "file",
      new Blob(["%PDF-1.4 valid"], { type: "application/pdf" }),
      "bad.pdf"
    );
    const res2 = await POST(
      new Request("http://localhost:3000/api/transactions/parse-receipt", {
        method: "POST",
        headers: {
          cookie: `finance_session=${token}`,
          "x-forwarded-for": "10.0.0.11",
        },
        body: fd2,
      })
    );
    expect(res2.status).toBe(200);
    const json2 = await res2.json();
    expect(json2.receipt.category).toBe("Інше");
  });

  it("використовує fallback 'Інвестиції' для type='investment' та пріоритизує merchant_rules без неіснуючої колонки", async () => {
    const token = await createSessionToken();

    mockMerchantRulesSelect.mockResolvedValueOnce({
      data: [
        {
          id: 1,
          pattern: "pets",
          clean_merchant: "Generic Pets",
          category_name: "Покупки",
        },
        {
          id: 2,
          pattern: "petslike",
          clean_merchant: "Petslike",
          category_name: "Улюбленці",
        },
      ],
      error: null,
    });

    mockReceiptGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        amount: 1716,
        currency: "UAH",
        recipient: "ТОВ PETSLIKE.UA",
        purpose: "Оплата замовлення",
        date: "2026-12-21T11:33:00",
        type: "expense",
        suggested_category: "Інше",
      }),
    });

    const fd1 = new FormData();
    fd1.append(
      "file",
      new Blob(["%PDF-1.4 valid"], { type: "application/pdf" }),
      "petslike.pdf"
    );
    const res1 = await POST(
      new Request("http://localhost:3000/api/transactions/parse-receipt", {
        method: "POST",
        headers: {
          cookie: `finance_session=${token}`,
          "x-forwarded-for": "10.0.0.12",
        },
        body: fd1,
      })
    );
    expect(res1.status).toBe(200);
    const json1 = await res1.json();
    expect(mockMerchantRulesSelect).toHaveBeenCalledWith(
      "id, pattern, clean_merchant, category_name"
    );
    expect(json1.receipt.recipient).toBe("Petslike");
    expect(json1.receipt.category).toBe("Улюбленці");

    // Перевірка investment fallback коли AI повернув нестандартну строку
    mockMerchantRulesSelect.mockResolvedValueOnce({ data: [], error: null });
    mockReceiptGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        amount: 10000,
        currency: "UAH",
        recipient: "Брокер",
        purpose: "Цінні папери",
        date: "2026-12-21T15:00:00",
        type: "investment",
        suggested_category: "Цінні папери",
      }),
    });

    const fd2 = new FormData();
    fd2.append(
      "file",
      new Blob(["%PDF-1.4 valid"], { type: "application/pdf" }),
      "bond.pdf"
    );
    const res2 = await POST(
      new Request("http://localhost:3000/api/transactions/parse-receipt", {
        method: "POST",
        headers: {
          cookie: `finance_session=${token}`,
          "x-forwarded-for": "10.0.0.13",
        },
        body: fd2,
      })
    );
    expect(res2.status).toBe(200);
    const json2 = await res2.json();
    expect(json2.receipt.category).toBe("Інвестиції");
  });
});
