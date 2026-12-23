"use client";

import { useEffect, useRef } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { toast } from "sonner";
import { consumeSharedReceipt } from "@/lib/share-target";

interface ShareTargetListenerProps {
  onOpenReceipt: (file: File) => void;
  onOpenSharedText?: (text: string) => void;
}

export function ShareTargetListener({
  onOpenReceipt,
  onOpenSharedText,
}: ShareTargetListenerProps) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const isCheckingRef = useRef(false);

  useEffect(() => {
    const action = searchParams.get("action");
    const fallbackSharedText = searchParams.get("shared_text") || "";
    const fallbackSharedUrl = searchParams.get("shared_url") || "";

    const checkSharedReceipt = async () => {
      if (isCheckingRef.current) return;
      isCheckingRef.current = true;

      try {
        const shared = await consumeSharedReceipt();

        if (shared?.file) {
          onOpenReceipt(shared.file);
        } else {
          const textParts = [
            shared?.title,
            shared?.text,
            shared?.url,
            fallbackSharedText,
            fallbackSharedUrl,
          ]
            .map((v) => (v || "").trim())
            .filter(Boolean);
          const uniqueParts = Array.from(new Set(textParts));

          if (uniqueParts.length > 0) {
            const combinedText = uniqueParts.join("\n");
            if (onOpenSharedText) {
              onOpenSharedText(combinedText);
            } else {
              toast.info("Отримано текст через Share Target", {
                description: combinedText.slice(0, 120),
              });
            }
          }
        }

        if (action === "shared_receipt") {
          router.replace("/", { scroll: false });
        }
      } catch (err) {
        console.warn(
          "[ShareTargetListener] Помилка зчитування спільної квитанції:",
          err
        );
      } finally {
        isCheckingRef.current = false;
      }
    };

    if (action === "shared_receipt") {
      checkSharedReceipt();
    }
  }, [searchParams, onOpenReceipt, onOpenSharedText, router]);

  return null;
}
