import { Link } from "@tanstack/react-router";
import { CallList } from "./call-list";
import { Campaigns } from "./campaigns";
import { DraftQueue } from "./draft-queue";

const TABS = [
  { id: "campaigns", label: "Campaigns" },
  { id: "drafts", label: "Approval queue" },
  { id: "calls", label: "Call list" },
] as const;

export function OutreachPage({ tab }: { tab: "campaigns" | "drafts" | "calls" }) {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Outreach</h1>
        <p className="mt-1 text-sm text-slate-500">
          One-to-one email to the hiring contacts of fresh postings. A person approves every email; every email carries the postal address and an
          unsubscribe link. Calls are placed by a person.
        </p>
      </div>
      <nav aria-label="Outreach" className="flex gap-1 border-b border-slate-200">
        {TABS.map((t) => (
          <Link
            key={t.id}
            to="/outreach"
            search={{ tab: t.id }}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === t.id ? "border-brand-600 font-medium text-brand-700" : "border-transparent text-slate-600 hover:text-slate-900"}`}
            aria-current={tab === t.id ? "page" : undefined}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {tab === "campaigns" ? <Campaigns /> : tab === "drafts" ? <DraftQueue /> : <CallList />}
    </div>
  );
}
