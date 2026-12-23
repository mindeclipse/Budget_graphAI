import type { AuthenticatorTransport } from "@simplewebauthn/server";

// Вимкнений/миттєво протухаючий кеш для гарантії негайної синхронізації
// видалених ключів та оновлених counter між інстансами.
export interface CachedCredential {
  id: string;
  transports: AuthenticatorTransport[] | null;
  public_key: string;
  counter: number;
}

export function getCachedCredentials(): CachedCredential[] | null {
  return null;
}

export function setCachedCredentials(_data: CachedCredential[]): void {
  void _data;
}

export function updateCachedCredentialCounter(
  _id: string,
  _counter: number
): void {
  void _id;
  void _counter;
}

export function invalidateWebAuthnCache(): void {}
