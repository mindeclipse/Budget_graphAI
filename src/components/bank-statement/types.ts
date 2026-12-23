export interface ParsedReceiptData {
  amount: number;
  currency: string;
  recipient: string;
  purpose: string;
  date: string;
  type: "expense" | "investment";
  category: string;
  payer?: string;
  bankName?: string;
  isPotentialDuplicate?: boolean;
  duplicateTxId?: number | null;
  fileMeta: {
    fileName: string;
    fileSize: number;
    base64?: string;
    storagePath?: string;
    hasContent?: boolean;
    mimeType: string;
  };
}

export { formatFileSize } from "@/lib/transaction-helpers";

export function toDateTimeLocalString(isoOrDateStr: string): string {
  try {
    const d = new Date(isoOrDateStr);
    if (isNaN(d.getTime())) return "";
    const pad = (n: number) => String(n).padStart(2, "0");
    const y = d.getFullYear();
    const m = pad(d.getMonth() + 1);
    const day = pad(d.getDate());
    const h = pad(d.getHours());
    const min = pad(d.getMinutes());
    return `${y}-${m}-${day}T${h}:${min}`;
  } catch {
    return "";
  }
}
