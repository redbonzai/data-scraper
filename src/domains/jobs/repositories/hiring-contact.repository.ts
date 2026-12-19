import type { JobWindow } from "../domain/job-posting.js";
import type { HiringContact } from "../domain/hiring-contact.js";

export abstract class HiringContactRepository {
  abstract find(postingId: string): Promise<HiringContact | null>;
  abstract findMany(postingIds: string[]): Promise<Map<string, HiringContact>>;
  abstract save(c: HiringContact): Promise<HiringContact>;
  /** Fresh postings in a project with no resolution, or one older than `resolvedBefore`. */
  abstract freshNeedingContact(
    projectSlug: string,
    window: JobWindow,
    resolvedBefore: Date,
    limit: number,
  ): Promise<string[]>;
  /** A suppressed email, phone or domain stops being anyone's hiring contact; returns how many changed. */
  abstract suppress(kind: "email" | "phone" | "domain", value: string): Promise<number>;
}
