import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { BillsPage } from "@/components/bills/bills-page";
import { getDb } from "@/server/db/index";

export const dynamic = "force-dynamic";

function anyWorkspaceHasBank(): boolean {
  const row = getDb()
    .prepare("SELECT COUNT(*) as count FROM bank_credentials")
    .get() as { count: number };
  return row.count > 0;
}

/** The credit card bills. ?cycle=YYYY-MM-DD opens one of them. */
export default async function Bills({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  if (!anyWorkspaceHasBank()) {
    redirect("/setup");
  }
  const { cycle } = await searchParams;
  return (
    <AppShell>
      <BillsPage initial={typeof cycle === "string" ? cycle : null} />
    </AppShell>
  );
}
