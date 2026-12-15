import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { AVAILABLE_PHASE, NAV_ITEMS } from "./nav-items";

export function AppShell({ children, userSlot }: { children: ReactNode; userSlot?: ReactNode }) {
  return (
    <div className="flex min-h-screen">
      <aside className="w-60 shrink-0 border-r border-slate-200 bg-white">
        <div className="px-5 py-4">
          <span className="text-lg font-bold text-brand-600">Lead Engine</span>
        </div>
        <nav aria-label="Main" className="flex flex-col gap-0.5 px-2">
          {NAV_ITEMS.map((item) =>
            item.ready || item.phase <= AVAILABLE_PHASE ? (
              <Link
                key={item.to}
                to={item.to}
                activeOptions={{ exact: item.to === "/" }}
                className="flex items-center gap-3 rounded-md px-3 py-2 text-sm text-slate-700 hover:bg-slate-100"
                activeProps={{ className: "bg-orange-50 font-medium text-brand-700" }}
              >
                <item.icon className="h-4 w-4" />
                {item.label}
              </Link>
            ) : (
              <span key={item.to} aria-disabled="true" className="flex items-center gap-3 px-3 py-2 text-sm text-slate-400">
                <item.icon className="h-4 w-4" />
                {item.label}
                <Badge className="ml-auto shrink-0 whitespace-nowrap">Phase {item.phase}</Badge>
              </span>
            ),
          )}
        </nav>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center justify-end border-b border-slate-200 bg-white px-6">{userSlot}</header>
        <main className="flex-1 p-6">{children}</main>
      </div>
    </div>
  );
}
