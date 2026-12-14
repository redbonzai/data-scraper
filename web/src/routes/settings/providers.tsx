import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { Table, Td, Th } from "@/components/ui/table";
import { api } from "@/lib/api-client";
import type { ProviderStatus } from "@/lib/types";

export function ProvidersPage() {
  const providers = useQuery({ queryKey: ["providers"], queryFn: () => api<ProviderStatus[]>("GET", "/v1/config/providers") });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Providers</CardTitle>
        <p className="mt-1 text-sm text-slate-500">
          From <code>config/providers.yaml</code>. Keys live in environment variables and are never shown; this only says whether each one is set.
        </p>
      </CardHeader>
      <CardContent>
        {providers.isPending ? (
          <LoadingState />
        ) : providers.isError ? (
          <ErrorState error={providers.error} onRetry={() => void providers.refetch()} />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Category</Th>
                <Th>Provider</Th>
                <Th>Status</Th>
                <Th>API key</Th>
              </tr>
            </thead>
            <tbody>
              {providers.data.map((p) => (
                <tr key={`${p.category}:${p.name}`}>
                  <Td className="capitalize">{p.category.replace(/_/g, " ")}</Td>
                  <Td>
                    {p.name} {p.default ? <Badge tone="brand">Default</Badge> : null}
                  </Td>
                  <Td>{p.enabled ? <Badge tone="good">Enabled</Badge> : <Badge>Off</Badge>}</Td>
                  <Td>{p.keyConfigured ? <Badge tone="good">Set</Badge> : p.enabled ? <Badge tone="warn">Missing</Badge> : <Badge>Not needed</Badge>}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
