import { Inject, Injectable, Logger, Optional, type OnApplicationBootstrap } from "@nestjs/common";
import { AuditService } from "@core/audit";
import { OutboxService, TransactionRunner, type Tx } from "@core/database";
import { ConflictError, NotFoundError, ValidationError } from "@core/error";
import { ProjectsService, type ProjectConfig } from "@domains/projects";
import { DISCOVERY_CLOCK, TARGET_SOURCE_REPOSITORY } from "../discovery.tokens.js";
import {
  normalizeSourceInput,
  type SourceTerms,
  type SourceTermsStatus,
  type SurveyResult,
  type TargetSource,
  type TargetSourceInput,
} from "../domain/target-source.js";
import { targetSourceChanged } from "../events/discovery.events.js";
import { TargetSourceRepository, type TargetSourcePatch } from "../repositories/target-source.repository.js";

/** Fields accepted from the app. How the source is read is found by the source check, not typed in. */
export type SourceWrite = Partial<Omit<TargetSourceInput, "adapter" | "adapterPinned">>;

type ConfigSource = ProjectConfig["target_sources"][number];
const NOT_CHECKED = {
  support: "pending",
  supportReason: null,
  hasPostedDate: null,
  robots: "unknown",
  surveyedAt: null,
} as const satisfies TargetSourcePatch;

/** The employers and job boards directed searches read: from the project YAML or added in the app. */
@Injectable()
export class TargetSourcesService implements OnApplicationBootstrap {
  private readonly logger = new Logger(TargetSourcesService.name);

  constructor(
    @Inject(TARGET_SOURCE_REPOSITORY) private readonly sources: TargetSourceRepository,
    private readonly projects: ProjectsService,
    private readonly tx: TransactionRunner,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
    @Optional() @Inject(DISCOVERY_CLOCK) private readonly now: () => Date = () => new Date(),
  ) {}

  /** API start: mirror every project's YAML sources (the worker follows ProjectConfigChanged events). */
  async onApplicationBootstrap(): Promise<void> {
    if (process.env.PROCESS_ROLE === "worker") return;
    for (const p of await this.projects.list()) await this.syncProject(p.slug);
  }

  async list(projectSlug: string): Promise<TargetSource[]> {
    await this.projects.get(projectSlug);
    return this.sources.listByProject(projectSlug);
  }

  async require(id: string): Promise<TargetSource> {
    const s = await this.sources.findById(id);
    if (!s) throw new NotFoundError("TargetSource", id);
    return s;
  }

  async create(projectSlug: string, write: SourceWrite, actor: string): Promise<TargetSource> {
    await this.projects.get(projectSlug);
    const input = normalizeSourceInput({
      name: write.name ?? "",
      kind: write.kind ?? "employer",
      url: write.url ?? "",
      companyName: write.companyName ?? null,
      companyDomain: write.companyDomain ?? null,
      adapter: null,
      adapterPinned: false,
      countries: write.countries ?? ["US"],
      locations: write.locations ?? [],
      keywords: write.keywords ?? [],
      schedule: write.schedule ?? null,
      active: write.active ?? true,
    });
    if (await this.sources.findByName(projectSlug, input.name))
      throw new ConflictError(`A source named "${input.name}" already exists in ${projectSlug}`);
    return this.tx.run(async (tx) => {
      const s = await this.sources.create(
        {
          ...input,
          projectSlug,
          origin: "ui",
          termsStatus: "unreviewed",
          termsUrl: null,
          termsNote: null,
          termsBy: null,
          termsAt: null,
        },
        tx,
      );
      await this.record(tx, actor, "target_source.created", null, s, true);
      return s;
    });
  }

  /** Sources from YAML only allow toggling `active`; everything else is edited in the file. */
  async update(id: string, write: SourceWrite, actor: string): Promise<TargetSource> {
    const before = await this.require(id);
    const given = Object.fromEntries(Object.entries(write).filter(([, v]) => v !== undefined)) as SourceWrite;
    if (before.origin === "config") {
      const extra = Object.keys(given).filter((k) => k !== "active");
      if (extra.length)
        throw new ConflictError(
          `"${before.name}" comes from config/projects/${before.projectSlug}.yaml; edit the file and reload projects (only "active" can be changed here)`,
          { fields: extra },
        );
    }
    const input = normalizeSourceInput({ ...inputOf(before), ...given });
    if (input.name !== before.name && (await this.sources.findByName(before.projectSlug, input.name)))
      throw new ConflictError(`A source named "${input.name}" already exists in ${before.projectSlug}`);
    // A different address is a different site: nothing known about the old one carries over, its terms included.
    const moved = input.url !== before.url;
    const terms: SourceTerms = {
      termsStatus: "unreviewed",
      termsUrl: null,
      termsNote: null,
      termsBy: null,
      termsAt: null,
    };
    return this.tx.run(async (tx) => {
      const s = await this.sources.update(
        id,
        { ...input, ...(moved ? { ...NOT_CHECKED, ...terms, adapter: null } : {}) },
        tx,
      );
      await this.record(tx, actor, "target_source.updated", before, s, moved);
      return s;
    });
  }

  /**
   * Records what was decided about the site's terms (super admins only). Clearing a restricted site needs a note
   * saying on what basis: written permission or legal sign-off.
   */
  async setTerms(
    id: string,
    decision: { status: SourceTermsStatus; note: string | null },
    actor: string,
  ): Promise<TargetSource> {
    const before = await this.require(id);
    const note = decision.note?.trim() || null;
    if (decision.status === "allowed" && !note)
      throw new ValidationError(
        "Say on what basis the site may be read, e.g. written permission or legal sign-off",
        {
          issues: ["note: required when the status is allowed"],
        },
      );
    return this.tx.run(async (tx) => {
      const s = await this.sources.update(
        id,
        {
          ...NOT_CHECKED,
          termsStatus: decision.status,
          termsNote: note ?? before.termsNote,
          termsBy: actor,
          termsAt: this.now(),
        },
        tx,
      );
      await this.record(tx, actor, "target_source.terms_decided", before, s, true);
      return s;
    });
  }

  /** Asks the worker to check the source again. */
  async requestSurvey(id: string, actor: string): Promise<TargetSource> {
    const before = await this.require(id);
    return this.tx.run(async (tx) => {
      const s = await this.sources.update(id, NOT_CHECKED, tx);
      await this.record(tx, actor, "target_source.check_requested", before, s, true);
      return s;
    });
  }

  async applySurvey(id: string, result: SurveyResult): Promise<void> {
    await this.sources.update(id, { ...result, surveyedAt: this.now() });
  }

  listAll(): Promise<TargetSource[]> {
    return this.sources.listAll();
  }

  /**
   * Mirrors a project's YAML sources: creates new ones, updates changed ones (keeping the app's `active` toggle and
   * any terms decision made in the app) and deactivates sources removed from the file. Never touches app sources.
   */
  async syncProject(projectSlug: string): Promise<void> {
    let config: ProjectConfig;
    try {
      config = await this.projects.getConfig(projectSlug);
    } catch (err) {
      this.logger.warn(`Target source sync skipped for ${projectSlug}: ${(err as Error).message}`);
      return;
    }
    const existing = await this.sources.listByProject(projectSlug);
    const seen = new Set<string>();
    for (const cs of config.target_sources) {
      let input: TargetSourceInput;
      try {
        input = fromConfig(cs);
      } catch (err) {
        this.logger.error(
          `Target source "${cs.name}" in ${projectSlug} is invalid: ${(err as Error).message}`,
        );
        continue;
      }
      seen.add(input.name);
      const match = existing.find((s) => s.name === input.name);
      if (match?.origin === "ui") {
        this.logger.warn(`Target source "${input.name}" exists in the app; the YAML version is ignored`);
        continue;
      }
      const fileTerms: SourceTerms = {
        termsStatus: cs.terms.status,
        termsUrl: cs.terms.url,
        termsNote: cs.terms.note,
        termsBy: null,
        termsAt: null,
      };
      if (!match) {
        await this.tx.run(async (tx) => {
          const s = await this.sources.create({ ...input, ...fileTerms, projectSlug, origin: "config" }, tx);
          await this.record(tx, "system", "target_source.config_created", null, s, true);
        });
        continue;
      }
      // An adapter found by the check is not a difference from a file that names none.
      const next = { ...input, active: match.active, adapter: input.adapter ?? match.adapter };
      const moved = next.url !== match.url;
      const terms = match.termsBy && !moved ? {} : fileTerms;
      if (same({ ...inputOf(match), ...termsOf(match) }, { ...next, ...termsOf(match), ...terms })) continue;
      const recheck =
        moved ||
        !same(next.adapter, match.adapter) ||
        ("termsStatus" in terms && terms.termsStatus !== match.termsStatus);
      await this.tx.run(async (tx) => {
        const s = await this.sources.update(
          match.id,
          {
            ...next,
            ...terms,
            ...(recheck ? NOT_CHECKED : {}),
            ...(moved ? { adapter: input.adapter } : {}),
          },
          tx,
        );
        await this.record(tx, "system", "target_source.config_updated", match, s, recheck);
      });
    }
    for (const gone of existing.filter((s) => s.origin === "config" && s.active && !seen.has(s.name)))
      await this.tx.run(async (tx) => {
        const s = await this.sources.update(gone.id, { active: false }, tx);
        await this.record(tx, "system", "target_source.config_removed", gone, s, false);
      });
  }

  private async record(
    tx: Tx,
    actor: string,
    action: string,
    before: TargetSource | null,
    after: TargetSource,
    needsSurvey: boolean,
  ): Promise<void> {
    await this.audit.record(
      { actor, action, entityType: "TargetSource", entityId: after.id, ...(before ? { before } : {}), after },
      tx,
    );
    await this.outbox.record(
      tx,
      targetSourceChanged({ sourceId: after.id, projectSlug: after.projectSlug, needsSurvey }),
    );
  }
}

function inputOf(s: TargetSource): TargetSourceInput {
  const { name, kind, url, companyName, companyDomain, adapter, adapterPinned } = s;
  const { countries, locations, keywords, schedule, active } = s;
  return {
    name,
    kind,
    url,
    companyName,
    companyDomain,
    adapter,
    adapterPinned,
    countries,
    locations,
    keywords,
    schedule,
    active,
  };
}

const termsOf = (s: TargetSource) => ({
  termsStatus: s.termsStatus,
  termsUrl: s.termsUrl,
  termsNote: s.termsNote,
  termsBy: s.termsBy,
  termsAt: s.termsAt,
});

function fromConfig(cs: ConfigSource): TargetSourceInput {
  return normalizeSourceInput({
    name: cs.name,
    kind: cs.kind,
    url: cs.url,
    companyName: cs.company?.name ?? null,
    companyDomain: cs.company?.domain ?? null,
    adapter: cs.adapter ?? null,
    adapterPinned: cs.adapter !== undefined,
    countries: cs.countries,
    locations: cs.locations,
    keywords: cs.keywords,
    schedule: cs.schedule,
    active: true,
  });
}

/** Deep equality that ignores key order (PostgreSQL reorders the keys of a JSON column). */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
  return [...keys].every((k) => same(x[k], y[k]));
}
