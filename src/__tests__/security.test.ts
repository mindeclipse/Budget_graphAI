import { describe, it, expect, vi } from "vitest";
import {
  createSessionToken,
  verifySessionToken,
  revokeSessionToken,
  sealChallengeToken,
} from "@/lib/session";
import { timingSafeEqual, getClientIp, escapeHtml } from "@/lib/security";

describe("Security & Authentication", () => {
  describe("HMAC-SHA256 Session Tokens", () => {
    it("успішно створює та верифікує валідний токен сесії", async () => {
      const token = await createSessionToken("owner");
      expect(typeof token).toBe("string");
      expect(token).toContain(".");

      const { valid, userId } = await verifySessionToken(token);
      expect(valid).toBe(true);
      expect(userId).toBe("owner");
    });

    it("відхиляє токен із підробленим підписом", async () => {
      const token = await createSessionToken("owner");
      const [payload, sig] = token.split(".");
      // Змінюємо один символ у підписі
      const tamperedSig = sig.endsWith("a")
        ? sig.slice(0, -1) + "b"
        : sig.slice(0, -1) + "a";
      const tamperedToken = `${payload}.${tamperedSig}`;

      const { valid } = await verifySessionToken(tamperedToken);
      expect(valid).toBe(false);
    });

    it("відхиляє токен із підробленим пейлоадом", async () => {
      const token = await createSessionToken("owner");
      const [, sig] = token.split(".");
      // Підробляємо пейлоад на іншого користувача
      const fakePayload = btoa(
        JSON.stringify({ uid: "attacker", exp: 9999999999 })
      );
      const tamperedToken = `${fakePayload}.${sig}`;

      const { valid } = await verifySessionToken(tamperedToken);
      expect(valid).toBe(false);
    });

    it("відхиляє порожні або некоректні рядки токенів", async () => {
      expect((await verifySessionToken("")).valid).toBe(false);
      expect((await verifySessionToken(null)).valid).toBe(false);
      expect(
        (await verifySessionToken("random_string_without_dot")).valid
      ).toBe(false);
      expect((await verifySessionToken("foo.bar.baz")).valid).toBe(false);
    });

    it("revokeSessionToken відкликає лише криптографічно валідні сесії та ігнорує підроблені jti", async () => {
      const realToken = await createSessionToken("owner");
      const [realPayloadB64] = realToken.split(".");
      const realPayload = JSON.parse(
        Buffer.from(realPayloadB64, "base64url").toString("utf8")
      ) as { jti: string };

      // Спроба підробити токен з тим самим jti, але невірним підписом — НЕ повинна відкликати реальну сесію!
      const forgedToken = `${realPayloadB64}.forged_signature_xyz`;
      await revokeSessionToken(forgedToken);
      expect((await verifySessionToken(realToken)).valid).toBe(true);
      expect(realPayload.jti).toBeTruthy();

      // Токен іншого домену (webauthn_challenge) також ігнорується revokeSessionToken
      const challengeToken = await sealChallengeToken("chal_123", []);
      await revokeSessionToken(challengeToken);

      // Справжній підписаний токен сесії коректно відкликається
      await revokeSessionToken(realToken);
      expect((await verifySessionToken(realToken)).valid).toBe(false);
    });

    it("викидає виключення у production якщо секретні ключі відсутні (Fail-Closed)", async () => {
      const origSecret = process.env.APP_API_SECRET;
      const origPin = process.env.APP_ACCESS_PIN;
      vi.stubEnv("NODE_ENV", "production");

      try {
        delete process.env.APP_API_SECRET;
        delete process.env.APP_ACCESS_PIN;

        await expect(createSessionToken("owner")).rejects.toThrow(
          "Critical Security Error"
        );
      } finally {
        vi.unstubAllEnvs();
        if (origSecret) process.env.APP_API_SECRET = origSecret;
        if (origPin) process.env.APP_ACCESS_PIN = origPin;
      }
    });
  });

  describe("timingSafeEqual", () => {
    it("повертає true для ідентичних рядків", () => {
      expect(timingSafeEqual("hello_world_123", "hello_world_123")).toBe(true);
      expect(timingSafeEqual("", "")).toBe(true);
    });

    it("повертає false для рядків різної довжини або різних символів", () => {
      expect(timingSafeEqual("password123", "password124")).toBe(false);
      expect(timingSafeEqual("short", "longer_string")).toBe(false);
    });

    it("безпечно обробляє нерядкові аргументи", () => {
      expect(timingSafeEqual(null as unknown as string, "test")).toBe(false);
      expect(timingSafeEqual("test", undefined as unknown as string)).toBe(
        false
      );
    });
  });

  describe("escapeHtml", () => {
    it("екранує небезпечні HTML символи для Telegram Bot API", () => {
      const input = `<script>alert("XSS & danger")</script> 'hello'`;
      const escaped = escapeHtml(input);
      expect(escaped).toBe(
        `&lt;script&gt;alert(&quot;XSS &amp; danger&quot;)&lt;/script&gt; &#039;hello&#039;`
      );
    });

    it("повертає порожній рядок для falsy значень", () => {
      expect(escapeHtml("")).toBe("");
    });
  });

  describe("getClientIp", () => {
    it("витягує правий (довірений проксі) IP з x-forwarded-for та ігнорує підробний лівий", () => {
      const headers = new Headers({
        "x-forwarded-for": "203.0.113.195, 70.41.3.18, 150.172.238.178",
      });
      expect(getClientIp(headers)).toBe("150.172.238.178");
    });

    it("віддає пріоритет x-real-ip над x-forwarded-for", () => {
      const headers = new Headers({
        "x-forwarded-for": "1.2.3.4, 198.51.100.42",
        "x-real-ip": "198.51.100.42",
      });
      expect(getClientIp(headers)).toBe("198.51.100.42");
    });

    it("повертає 127.0.0.1 якщо заголовки відсутні", () => {
      expect(getClientIp(new Headers())).toBe("127.0.0.1");
    });
  });
});
