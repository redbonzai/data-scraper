import type { Tx } from "@core/database";
import type { Suppression, SuppressionKind } from "../domain/suppression.js";

export abstract class SuppressionRepository {
  abstract list(
    filter: { kind?: SuppressionKind; q?: string },
    skip: number,
    take: number,
  ): Promise<{ rows: Suppression[]; total: number }>;
  abstract all(): Promise<Suppression[]>;
  abstract find(kind: SuppressionKind, value: string): Promise<Suppression | null>;
  abstract create(s: Omit<Suppression, "id" | "createdAt">, tx: Tx): Promise<Suppression>;
}
