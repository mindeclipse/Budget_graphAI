import { NextRequest, NextResponse } from "next/server";
import { isCronOrSessionAuthorized } from "@/lib/api-auth";
import { sendBackupToTelegram } from "@/lib/backup-service";

export const dynamic = "force-dynamic";

let lastBackupTimestamp = 0;
const BACKUP_COOLDOWN_MS = 30 * 1000; // 30 секунд захисту від спаму/флуду

async function isAuthorized(req: NextRequest): Promise<boolean> {
  return isCronOrSessionAuthorized(req);
}

export async function POST(req: NextRequest) {
  try {
    if (!(await isAuthorized(req))) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const now = Date.now();
    if (now - lastBackupTimestamp < BACKUP_COOLDOWN_MS) {
      const waitSeconds = Math.ceil(
        (BACKUP_COOLDOWN_MS - (now - lastBackupTimestamp)) / 1000
      );
      return NextResponse.json(
        {
          error: `Зачекайте ${waitSeconds} сек. перед повторною відправкою бекапу`,
        },
        { status: 429 }
      );
    }
    lastBackupTimestamp = now;

    const result = await sendBackupToTelegram();

    if (!result.success) {
      return NextResponse.json(
        { error: result.error || "Не вдалося надіслати бекап" },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      message: "Резервну копію успішно надіслано в Telegram",
      fileName: result.fileName,
    });
  } catch (err: unknown) {
    console.error("[API backup telegram error]:", err);
    const devMsg = err instanceof Error ? err.message : undefined;
    return NextResponse.json(
      {
        error:
          process.env.NODE_ENV === "production"
            ? "Помилка відправки бекапу"
            : devMsg,
      },
      { status: 500 }
    );
  }
}
