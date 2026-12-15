import type { Tx } from "@core/database";
import type { SourceTerms, SurveyResult, TargetSource, TargetSourceInput } from "../domain/target-source.js";

export interface NewTargetSource extends TargetSourceInput, SourceTerms {
  projectSlug: string;
  origin: "config" | "ui";
}

export type TargetSourcePatch = Partial<
  TargetSourceInput &
    SourceTerms &
    Omit<SurveyResult, "support"> & { support: TargetSource["support"]; surveyedAt: Date | null }
>;

export abstract class TargetSourceRepository {
  abstract findById(id: string, tx?: Tx): Promise<TargetSource | null>;
  abstract findByName(projectSlug: string, name: string, tx?: Tx): Promise<TargetSource | null>;
  abstract listByProject(projectSlug: string): Promise<TargetSource[]>;
  abstract listAll(): Promise<TargetSource[]>;
  abstract create(input: NewTargetSource, tx: Tx): Promise<TargetSource>;
  abstract update(id: string, patch: TargetSourcePatch, tx?: Tx): Promise<TargetSource>;
}
