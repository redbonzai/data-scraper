import { Inject, Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { readdir } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import { AuditService } from "@core/audit";
import { loadYamlFile, type Env } from "@core/config";
import { OutboxService, TransactionRunner } from "@core/database";
import { ConfigError } from "@core/error";
import { configDiff } from "../domain/config-diff.js";
import { projectConfigSchema } from "../domain/project-config.schema.js";
import { projectConfigChanged } from "../events/project-config-changed.event.js";
import { PROJECT_REPOSITORY } from "../projects.tokens.js";
import { ProjectRepository } from "../repositories/project.repository.js";

export interface ReloadResult {
  loaded: { slug: string; version: number; changed: boolean }[];
  rejected: { file: string; errors: string[] }[];
}

/**
 * Loads config/projects/*.yaml into versioned Project records.
 * At boot an invalid file stops startup (fail closed); on reload it is rejected and the previous version stays active.
 */
@Injectable()
export class ProjectConfigLoaderService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ProjectConfigLoaderService.name);

  constructor(
    @Inject(PROJECT_REPOSITORY) private readonly projects: ProjectRepository,
    private readonly tx: TransactionRunner,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  private get dir(): string {
    return join(resolve(this.config.get("CONFIG_DIR", { infer: true })), "projects");
  }

  async onApplicationBootstrap(): Promise<void> {
    if (process.env.PROCESS_ROLE === "worker") return; // the API owns config loading; the worker reads the stored versions
    const result = await this.reload(null);
    if (result.rejected.length) {
      throw new ConfigError(
        `Invalid project config:\n${result.rejected.map((r) => `${r.file}\n  - ${r.errors.join("\n  - ")}`).join("\n")}`,
      );
    }
    this.logger.log(
      `Projects loaded: ${result.loaded.map((l) => `${l.slug}@v${l.version}`).join(", ") || "none"}`,
    );
  }

  async reload(actor: string | null): Promise<ReloadResult> {
    let files: string[];
    try {
      files = (await readdir(this.dir)).filter((f) => [".yaml", ".yml"].includes(extname(f))).sort();
    } catch {
      return { loaded: [], rejected: [{ file: this.dir, errors: ["projects directory not found"] }] };
    }
    const result: ReloadResult = { loaded: [], rejected: [] };
    for (const file of files) {
      const path = join(this.dir, file);
      try {
        const loaded = await loadYamlFile(path, projectConfigSchema);
        const slug = loaded.value.project.slug;
        const expected = basename(file, extname(file));
        if (slug !== expected)
          throw new ConfigError(`${file}: project.slug must match the file name`, [
            `project.slug: expected "${expected}", got "${slug}"`,
          ]);
        const outcome = await this.tx.run(async (tx) => {
          const current = await this.projects.findBySlug(slug, tx);
          if (current && current.configHash === loaded.hash)
            return { slug, version: current.configVersion, changed: false };
          const previous = current ? await this.projects.latestYaml(current.id, tx) : null;
          const saved = await this.projects.saveVersion(
            {
              slug,
              config: loaded.value,
              yaml: loaded.text,
              hash: loaded.hash,
              diff: configDiff(slug, previous, loaded.text),
              at: new Date(),
            },
            tx,
          );
          await this.audit.record(
            {
              actor,
              action: current ? "project.config_updated" : "project.created",
              entityType: "Project",
              entityId: saved.id,
              after: { slug, version: saved.configVersion, hash: saved.configHash },
            },
            tx,
          );
          await this.outbox.record(tx, projectConfigChanged(saved, actor));
          return { slug, version: saved.configVersion, changed: true };
        });
        result.loaded.push(outcome);
      } catch (err) {
        const errors =
          err instanceof ConfigError
            ? err.issues.length
              ? err.issues
              : [err.message]
            : [err instanceof Error ? err.message : String(err)];
        result.rejected.push({ file, errors });
      }
    }
    if (actor)
      await this.audit.record({ actor, action: "project.reload", entityType: "Project", after: result });
    return result;
  }
}
