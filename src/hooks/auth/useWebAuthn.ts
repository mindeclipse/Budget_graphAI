import { useCallback, useRef, useSyncExternalStore } from "react";
import {
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import { triggerHaptic } from "@/lib/haptics";
import { toast } from "sonner";

const emptySubscribe = () => () => {};

interface UseWebAuthnProps {
  onSuccess: () => void;
  onError: (msg: string) => void;
  onVerificationChange: (isVerifying: boolean) => void;
}

export function useWebAuthn({
  onSuccess,
  onError,
  onVerificationChange,
}: UseWebAuthnProps) {
  const isBiometricSupported = useSyncExternalStore(
    emptySubscribe,
    () => typeof window !== "undefined" && Boolean(window.PublicKeyCredential),
    () => false
  );

  // Кеш попередньо завантажених параметрів виклику WebAuthn (Pre-warming)
  const prewarmedOptionsRef =
    useRef<PublicKeyCredentialRequestOptionsJSON | null>(null);
  const prewarmedTimeRef = useRef<number>(0);

  // Фонове завантаження WebAuthn challenge для усунення затримки
  const prewarmBiometrics = useCallback(async () => {
    if (
      typeof window === "undefined" ||
      !window.PublicKeyCredential ||
      !navigator.onLine ||
      new URLSearchParams(window.location.search).get("demo") === "true"
    )
      return;
    try {
      const res = await fetch("/api/auth/webauthn/login");
      if (res.ok) {
        const options = await res.json();
        prewarmedOptionsRef.current = options;
        prewarmedTimeRef.current = Date.now();
      }
    } catch {
      // Фоновий збій безпечно ігнорується, буде fallback до звичайного fetch
    }
  }, []);

  // Вхід через Face ID / Touch ID
  const handleBiometricLogin = useCallback(async () => {
    onError("");

    const currentlyOnline =
      typeof navigator !== "undefined" ? navigator.onLine : true;

    if (!currentlyOnline) {
      triggerHaptic("error");
      onError(
        "Face ID потребує інтернет-з'єднання. Для входу офлайн введіть PIN-код."
      );
      return;
    }

    onVerificationChange(true);

    try {
      let options = prewarmedOptionsRef.current;
      const isFresh =
        options && Date.now() - prewarmedTimeRef.current < 4 * 60 * 1000;

      if (!isFresh || !options) {
        const optsRes = await fetch("/api/auth/webauthn/login");
        if (!optsRes.ok) throw new Error("Біометрія недоступна");
        options = await optsRes.json();
      }
      if (!options) {
        throw new Error("Біометрія недоступна");
      }

      // Одноразовий виклик: відразу скидаємо кеш
      prewarmedOptionsRef.current = null;
      prewarmedTimeRef.current = 0;

      const authResp = await startAuthentication({ optionsJSON: options });

      const verifyRes = await fetch("/api/auth/webauthn/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(authResp),
      });

      if (verifyRes.ok) {
        triggerHaptic("success");
        onSuccess();
      } else {
        triggerHaptic("error");
        onError("Не вдалося розпізнати");
        prewarmBiometrics();
      }
    } catch (err: unknown) {
      const errorObj =
        err instanceof Error
          ? err
          : typeof err === "object" && err !== null
            ? (err as { name?: string; message?: string })
            : {};
      if (errorObj.name !== "NotAllowedError") {
        triggerHaptic("error");
        const isOfflineError =
          !navigator.onLine ||
          errorObj.message?.includes("Load failed") ||
          errorObj.message?.includes("offline") ||
          errorObj.message?.includes("Network");

        if (isOfflineError) {
          onError(
            "Face ID потребує інтернет-з'єднання. Для входу офлайн введіть PIN-код."
          );
        } else {
          onError(errorObj.message || "Помилка Face ID");
        }
        prewarmBiometrics();
      }
    } finally {
      onVerificationChange(false);
    }
  }, [onError, onSuccess, onVerificationChange, prewarmBiometrics]);

  // Реєстрація пристрою для Face ID / Touch ID
  const handleRegisterDevice = useCallback(async () => {
    try {
      const optsRes = await fetch("/api/auth/webauthn/register");
      if (!optsRes.ok) throw new Error("Помилка отримання параметрів");
      const options = await optsRes.json();

      const regResp = await startRegistration({ optionsJSON: options });

      const verifyRes = await fetch("/api/auth/webauthn/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(regResp),
      });

      if (verifyRes.ok) {
        triggerHaptic("success");
        toast.success(
          "Face ID / Touch ID успішно прив'язано до цього пристрою"
        );
      } else {
        triggerHaptic("error");
        toast.error("Помилка прив'язки пристрою");
      }
    } catch (err: unknown) {
      const errorObj =
        err instanceof Error
          ? err
          : typeof err === "object" && err !== null
            ? (err as { name?: string; message?: string })
            : {};
      if (errorObj.name !== "NotAllowedError") {
        triggerHaptic("error");
        toast.error(errorObj.message || "Не вдалося налаштувати біометрію");
      }
    }
  }, []);

  return {
    isBiometricSupported,
    prewarmBiometrics,
    handleBiometricLogin,
    handleRegisterDevice,
  };
}
