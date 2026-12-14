import type { Tx } from "@core/database";
import type { SearchProfile, SearchProfileInput, SearchProfileSource } from "../domain/search-profile.js";

export interface NewSearchProfile extends SearchProfileInput {
  projectSlug: string;
  source: SearchProfileSource;
}

export abstract class SearchProfileRepository {
  abstract findById(id: string, tx?: Tx): Promise<SearchProfile | null>;
  abstract findByName(projectSlug: string, name: string, tx?: Tx): Promise<SearchProfile | null>;
  abstract listByProject(projectSlug: string): Promise<SearchProfile[]>;
  abstract listAll(): Promise<SearchProfile[]>;
  abstract create(input: NewSearchProfile, tx: Tx): Promise<SearchProfile>;
  abstract update(id: string, patch: Partial<SearchProfileInput>, tx: Tx): Promise<SearchProfile>;
}
