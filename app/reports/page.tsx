// Reports (run 57): each report's name, delivery time, time zone and newsletters; on paid,
// new reports and deleting them. Read as the signed-in user under RLS; every change goes
// through the server actions in ./actions.ts.

import Link from "next/link";
import { redirect } from "next/navigation";
import { loadReportsScreen } from "../../lib/reports/load";
import { timezoneOptions } from "../../lib/schedule/delivery";
import { createComponentClient, getComponentUser } from "../../lib/supabase/server";
import { createReportAction, deleteReportAction, saveReportAction } from "./actions";
import { ReportsManager } from "./manager";

export const dynamic = "force-dynamic";

export default async function ReportsPage() {
  const client = await createComponentClient();
  const user = await getComponentUser(client);
  if (!client || !user) redirect("/login?next=%2Freports");

  const screen = await loadReportsScreen(client);

  return (
    <main className="px-page">
      <header className="px-header">
        <Link href="/" className="px-wordmark">
          impartly
        </Link>
        <nav aria-label="Pages" className="px-row">
          <Link href="/listen" className="px-btn px-btn-quiet">
            Listen
          </Link>
          <Link href="/newsletters" className="px-btn px-btn-quiet">
            Newsletters
          </Link>
          <Link href="/settings" className="px-btn px-btn-quiet">
            Settings
          </Link>
        </nav>
      </header>
      <div className="px-field">
        <span className="px-label px-muted">What you hear, and when</span>
        <h1 className="px-h1">Reports</h1>
        <p className="px-body">
          Each report is its own briefing: the newsletters in it, ready at its own time. Voice and speed are the same for
          all of them.
        </p>
      </div>
      {screen ? (
        <ReportsManager
          reports={screen.reports}
          newsletters={screen.newsletters}
          paid={screen.paid}
          timezones={timezoneOptions(screen.reports.map((r) => r.timezone))}
          actions={{ save: saveReportAction, create: createReportAction, remove: deleteReportAction }}
        />
      ) : (
        <p className="px-alert" role="alert">
          Could not load your reports. Reload the page to try again.
        </p>
      )}
    </main>
  );
}
