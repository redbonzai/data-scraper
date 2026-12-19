import { Link, Outlet } from "@tanstack/react-router";
import { useMe } from "@/lib/auth";

const TABS = [
  { to: "/settings/projects", label: "Projects", superAdmin: false },
  { to: "/settings/providers", label: "Providers", superAdmin: false },
  { to: "/settings/suppressions", label: "Suppressions", superAdmin: false },
  { to: "/settings/mailboxes", label: "Mailboxes", superAdmin: false },
  { to: "/settings/access", label: "Access", superAdmin: true },
  { to: "/settings/audit", label: "Audit log", superAdmin: true },
] as const;

export function SettingsLayout() {
  const { user } = useMe();
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Settings</h1>
      <nav aria-label="Settings" className="flex gap-1 border-b border-slate-200">
        {TABS.filter((t) => !t.superAdmin || user.superAdmin).map((t) => (
          <Link
            key={t.to}
            to={t.to}
            className="-mb-px border-b-2 border-transparent px-4 py-2 text-sm text-slate-600 hover:text-slate-900"
            activeProps={{ className: "border-brand-600 font-medium text-slate-900" }}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      <Outlet />
    </div>
  );
}
