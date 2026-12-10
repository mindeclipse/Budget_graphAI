import { cookies } from "next/headers";
import { verifySessionToken } from "@/lib/session";
import { DashboardClient } from "@/components/dashboard/DashboardClient";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ demo?: string }>;
}) {
  const [cookieStore, params] = await Promise.all([cookies(), searchParams]);
  const sessionToken = cookieStore.get("finance_session")?.value;
  const { valid } = await verifySessionToken(sessionToken);

  return (
    <DashboardClient
      initialAuthenticated={valid}
      initialDemoMode={params.demo === "true"}
    />
  );
}
