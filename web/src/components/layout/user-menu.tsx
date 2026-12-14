import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { LogOut } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api-client";
import { useMe } from "@/lib/auth";

export function UserMenu() {
  const { user } = useMe();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const signOut = useMutation({
    mutationFn: () => api<void>("POST", "/v1/auth/logout"),
    onSettled: async () => {
      queryClient.clear();
      await navigate({ to: "/sign-in", search: {} });
    },
  });

  return (
    <div className="flex items-center gap-3 text-sm">
      {user.pictureUrl ? <img src={user.pictureUrl} alt="" className="h-7 w-7 rounded-full" referrerPolicy="no-referrer" /> : null}
      <div className="text-right leading-tight">
        <p className="font-medium">{user.name ?? user.email}</p>
        {user.name ? <p className="text-xs text-slate-500">{user.email}</p> : null}
      </div>
      {user.superAdmin ? <Badge tone="brand">Super admin</Badge> : null}
      <Button variant="ghost" size="sm" onClick={() => signOut.mutate()} disabled={signOut.isPending}>
        <LogOut className="h-4 w-4" aria-hidden /> Sign out
      </Button>
    </div>
  );
}
