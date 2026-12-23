import { SupabaseClient } from "@supabase/supabase-js";

export interface PacingAlertResult {
  success: boolean;
  sent: boolean;
  alertType?: "pacing_friday_radar" | "pacing_monday_reset";
  reason?: string;
  data?: {
    kyivTodayStr?: string;
    weekendThreeDayTotal?: number;
    weekendDaily?: number;
    weekendSpent?: number;
    weekendTxsCount?: number;
    safeWeekdaySpend?: number;
    safeWeekendSpend?: number;
    discretionaryRemaining?: number;
    projectedSurplus?: number;
    [key: string]: unknown;
  };
}

export interface PacingAlertOptions {
  force?: boolean;
  now?: Date;
  supabaseInstance?:
    Pick<SupabaseClient, "from"> | { from: (table: string) => unknown };
}
