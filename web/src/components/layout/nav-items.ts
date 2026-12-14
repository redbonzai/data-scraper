import { Building2, Gauge, Globe, KanbanSquare, Search, Settings, Upload, Users } from "lucide-react";
import type { ComponentType } from "react";

export interface NavItem {
  label: string;
  to: string;
  icon: ComponentType<{ className?: string }>;
  /** Phase that delivers the screen; later phases show as "coming" and are not links. */
  phase: number;
}

export const AVAILABLE_PHASE = 3;

export const NAV_ITEMS: NavItem[] = [
  { label: "Dashboard", to: "/", icon: Gauge, phase: 1 },
  { label: "Searches", to: "/searches", icon: Search, phase: 3 },
  { label: "Sites", to: "/sites", icon: Globe, phase: 3 },
  { label: "Companies", to: "/companies", icon: Building2, phase: 5 },
  { label: "Contacts", to: "/contacts", icon: Users, phase: 5 },
  { label: "Pipeline", to: "/pipeline", icon: KanbanSquare, phase: 6 },
  { label: "Imports & exports", to: "/exchange", icon: Upload, phase: 7 },
  { label: "Settings", to: "/settings", icon: Settings, phase: 2 },
];
