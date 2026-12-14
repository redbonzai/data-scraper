import { Link } from "@tanstack/react-router";
import { EmptyState } from "@/components/ui/states";

export function NotFoundPage() {
  return (
    <EmptyState title="Page not found" action={<Link to="/" className="text-sm font-medium text-brand-600">Back to the dashboard</Link>}>
      This page doesn't exist, or it arrives in a later phase.
    </EmptyState>
  );
}
