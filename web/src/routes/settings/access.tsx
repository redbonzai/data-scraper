import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Pager } from "@/components/ui/pager";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { Table, Td, Th } from "@/components/ui/table";
import { api, ApiError } from "@/lib/api-client";
import { formatDateTime } from "@/lib/format";
import type { AccessRule, AccessRuleKind, AdminUser, Paginated } from "@/lib/types";

const SOURCE_LABEL = { config: "providers.yaml", env: "environment", ui: "added here" } as const;

export function AccessPage() {
  return (
    <div className="space-y-6">
      <AccessRules />
      <AdminUsers />
    </div>
  );
}

function AccessRules() {
  const qc = useQueryClient();
  const rules = useQuery({ queryKey: ["access-rules"], queryFn: () => api<AccessRule[]>("GET", "/v1/access-rules") });
  const [confirming, setConfirming] = useState<string | null>(null);
  const invalidate = () => qc.invalidateQueries({ queryKey: ["access-rules"] });
  const update = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<Pick<AccessRule, "active" | "superAdmin">> }) =>
      api<AccessRule>("PATCH", `/v1/access-rules/${id}`, { body: patch }),
    onSettled: invalidate,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api<void>("DELETE", `/v1/access-rules/${id}`),
    onSettled: async () => {
      setConfirming(null);
      await invalidate();
    },
  });
  const mutationError = update.error ?? remove.error;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Who can sign in</CardTitle>
        <p className="mt-1 text-sm text-slate-500">
          A Google account can sign in if its exact email, or its email domain, has an active rule. Changes apply on the next request.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <NewRuleForm onCreated={invalidate} />
        {mutationError ? (
          <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800">
            {mutationError instanceof ApiError ? mutationError.message : "The change failed."}
          </p>
        ) : null}
        {rules.isPending ? (
          <LoadingState />
        ) : rules.isError ? (
          <ErrorState error={rules.error} onRetry={() => void rules.refetch()} />
        ) : rules.data.length === 0 ? (
          <EmptyState title="No access rules" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Rule</Th>
                <Th>Role</Th>
                <Th>Status</Th>
                <Th>Source</Th>
                <Th>Note</Th>
                <Th className="text-right">Actions</Th>
              </tr>
            </thead>
            <tbody>
              {rules.data.map((r) => (
                <tr key={r.id}>
                  <Td>
                    <span className="font-mono">{r.kind === "domain" ? `*@${r.value}` : r.value}</span>
                  </Td>
                  <Td>{r.superAdmin ? <Badge tone="brand">Super admin</Badge> : "Admin"}</Td>
                  <Td>{r.active ? <Badge tone="good">Active</Badge> : <Badge>Disabled</Badge>}</Td>
                  <Td className="text-slate-500">{SOURCE_LABEL[r.source]}</Td>
                  <Td className="text-slate-500">{r.note ?? ""}</Td>
                  <Td className="space-x-1 text-right whitespace-nowrap">
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={update.isPending}
                      onClick={() => update.mutate({ id: r.id, patch: { active: !r.active } })}
                    >
                      {r.active ? "Disable" : "Enable"}
                    </Button>
                    {r.kind === "email" ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={update.isPending}
                        onClick={() => update.mutate({ id: r.id, patch: { superAdmin: !r.superAdmin } })}
                      >
                        {r.superAdmin ? "Make admin" : "Make super admin"}
                      </Button>
                    ) : null}
                    {r.source === "ui" ? (
                      confirming === r.id ? (
                        <>
                          <Button variant="danger" size="sm" disabled={remove.isPending} onClick={() => remove.mutate(r.id)}>
                            Confirm delete
                          </Button>
                          <Button variant="ghost" size="sm" onClick={() => setConfirming(null)}>
                            Cancel
                          </Button>
                        </>
                      ) : (
                        <Button variant="ghost" size="sm" onClick={() => setConfirming(r.id)}>
                          Delete
                        </Button>
                      )
                    ) : null}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function NewRuleForm({ onCreated }: { onCreated: () => Promise<void> }) {
  const [kind, setKind] = useState<AccessRuleKind>("email");
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const [superAdmin, setSuperAdmin] = useState(false);
  const create = useMutation({
    mutationFn: () =>
      api<AccessRule>("POST", "/v1/access-rules", {
        body: { kind, value, superAdmin: kind === "email" && superAdmin, ...(note.trim() ? { note } : {}) },
      }),
    onSuccess: async () => {
      setValue("");
      setNote("");
      setSuperAdmin(false);
      await onCreated();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (value.trim()) create.mutate();
  };

  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-3 rounded-md bg-slate-50 p-3" aria-label="Add access rule">
      <label className="flex flex-col gap-1 text-xs text-slate-600">
        Type
        <select value={kind} onChange={(e) => setKind(e.target.value as AccessRuleKind)} className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm">
          <option value="email">Email</option>
          <option value="domain">Domain</option>
        </select>
      </label>
      <label className="flex flex-1 flex-col gap-1 text-xs text-slate-600">
        {kind === "email" ? "Email address" : "Domain"}
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={kind === "email" ? "name@company.com" : "company.com"}
          className="h-9 min-w-56 rounded-md border border-slate-300 bg-white px-2 text-sm"
        />
      </label>
      <label className="flex flex-1 flex-col gap-1 text-xs text-slate-600">
        Note (optional)
        <input value={note} onChange={(e) => setNote(e.target.value)} className="h-9 min-w-40 rounded-md border border-slate-300 bg-white px-2 text-sm" />
      </label>
      {kind === "email" ? (
        <label className="flex h-9 items-center gap-2 text-sm">
          <input type="checkbox" checked={superAdmin} onChange={(e) => setSuperAdmin(e.target.checked)} /> Super admin
        </label>
      ) : null}
      <Button type="submit" disabled={create.isPending || !value.trim()}>
        Add rule
      </Button>
      {create.isError ? (
        <p role="alert" className="w-full text-sm text-red-700">
          {create.error instanceof ApiError ? create.error.message : "Couldn't add the rule."}
        </p>
      ) : null}
    </form>
  );
}

function AdminUsers() {
  const [page, setPage] = useState(1);
  const users = useQuery({
    queryKey: ["admin-users", page],
    queryFn: () => api<Paginated<AdminUser>>("GET", "/v1/admin-users", { query: { page, pageSize: 25 } }),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Admins who have signed in</CardTitle>
      </CardHeader>
      <CardContent>
        {users.isPending ? (
          <LoadingState />
        ) : users.isError ? (
          <ErrorState error={users.error} onRetry={() => void users.refetch()} />
        ) : users.data.data.length === 0 ? (
          <EmptyState title="Nobody has signed in yet" />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Admin</Th>
                  <Th>Role</Th>
                  <Th>Last sign-in</Th>
                  <Th>First seen</Th>
                </tr>
              </thead>
              <tbody>
                {users.data.data.map((u) => (
                  <tr key={u.id}>
                    <Td>
                      <p className="font-medium">{u.name ?? u.email}</p>
                      {u.name ? <p className="text-xs text-slate-500">{u.email}</p> : null}
                    </Td>
                    <Td>{u.superAdmin ? <Badge tone="brand">Super admin</Badge> : "Admin"}</Td>
                    <Td>{formatDateTime(u.lastSignInAt)}</Td>
                    <Td>{formatDateTime(u.createdAt)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pager meta={users.data.meta} onPage={setPage} />
          </>
        )}
      </CardContent>
    </Card>
  );
}
