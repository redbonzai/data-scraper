import { Injectable } from "@nestjs/common";
import { PrismaService, type Tx } from "@core/database";
import type { Prisma } from "@core/database/prisma-client";
import type { Project, ProjectConfigVersion } from "../domain/project.js";
import { ProjectRepository, type SaveVersionInput } from "../repositories/project.repository.js";
import { toProject } from "./project.mapper.js";

const versionSelect = { version: true, hash: true, yaml: true, diff: true, loadedAt: true } as const;

@Injectable()
export class PrismaProjectRepository extends ProjectRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async findAll(): Promise<Project[]> {
    return (await this.prisma.project.findMany({ orderBy: { slug: "asc" } })).map(toProject);
  }

  async findBySlug(slug: string, tx: Tx = this.prisma): Promise<Project | null> {
    const row = await tx.project.findUnique({ where: { slug } });
    return row ? toProject(row) : null;
  }

  async latestYaml(projectId: string, tx: Tx = this.prisma): Promise<string | null> {
    const v = await tx.projectConfigVersion.findFirst({
      where: { projectId },
      orderBy: { version: "desc" },
      select: { yaml: true },
    });
    return v?.yaml ?? null;
  }

  async saveVersion(input: SaveVersionInput, tx: Tx): Promise<Project> {
    const config = input.config as unknown as Prisma.InputJsonValue;
    const fields = {
      name: input.config.project.name,
      connector: input.config.project.connector,
      enabled: input.config.project.enabled,
      configHash: input.hash,
      config,
      loadedAt: input.at,
    };
    const existing = await tx.project.findUnique({ where: { slug: input.slug } });
    const row = existing
      ? await tx.project.update({
          where: { id: existing.id },
          data: { ...fields, configVersion: existing.configVersion + 1 },
        })
      : await tx.project.create({ data: { slug: input.slug, ...fields, configVersion: 1 } });
    await tx.projectConfigVersion.create({
      data: {
        projectId: row.id,
        version: row.configVersion,
        hash: input.hash,
        yaml: input.yaml,
        diff: input.diff,
        loadedAt: input.at,
      },
    });
    return toProject(row);
  }

  async listVersions(
    projectId: string,
    skip: number,
    take: number,
  ): Promise<{ rows: ProjectConfigVersion[]; total: number }> {
    const [rows, total] = await Promise.all([
      this.prisma.projectConfigVersion.findMany({
        where: { projectId },
        orderBy: { version: "desc" },
        skip,
        take,
        select: versionSelect,
      }),
      this.prisma.projectConfigVersion.count({ where: { projectId } }),
    ]);
    return { rows, total };
  }

  latestVersion(projectId: string): Promise<ProjectConfigVersion | null> {
    return this.prisma.projectConfigVersion.findFirst({
      where: { projectId },
      orderBy: { version: "desc" },
      select: versionSelect,
    });
  }
}
