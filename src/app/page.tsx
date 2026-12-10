import { cookies } from "next/headers";
import { verifySessionToken } from "@/lib/session";
import { DashboardClient } from "@/components/dashboard/DashboardClient";

export default async function HomePage() {
  const cookieStore = await cookies();
  const sessionToken = cookieStore.get("finance_session")?.value;
  const { valid } = await verifySessionToken(sessionToken);

  return <DashboardClient initialAuthenticated={valid} />;
}
