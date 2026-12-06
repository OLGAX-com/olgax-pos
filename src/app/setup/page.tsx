import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { unstable_noStore as noStore } from "next/cache";
import { SetupWizard } from "@/components/setup/setup-wizard";
import { probeSetupDatabase } from "@/lib/setup-guard";

export const dynamic = "force-dynamic";

export default async function SetupPage() {
  noStore();
  const cookieStore = await cookies();
  const hasSetupCookie = cookieStore.get("olgax-setup-complete")?.value === "1";

  const dbUrl = process.env.DATABASE_URL;
  if (dbUrl) {
    const probe = await probeSetupDatabase(dbUrl);
    if (probe.setupComplete) {
      redirect("/api/setup/status?next=/login");
    }
    // Fail closed if the setup cookie is present but the DB probe failed
    if (!probe.connected && hasSetupCookie) {
      redirect("/login");
    }
  } else if (hasSetupCookie) {
    redirect("/login");
  }

  return <SetupWizard />;
}
