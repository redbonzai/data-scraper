import { Injectable } from "@nestjs/common";
import { PrismaService, type Tx } from "@core/database";
import type { SearchProfile, SearchProfileInput } from "../domain/search-profile.js";
import { SearchProfileRepository, type NewSearchProfile } from "../repositories/search-profile.repository.js";
import { toSearchProfile } from "./discovery.mapper.js";

@Injectable()
export class PrismaSearchProfileRepository extends SearchProfileRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async findById(id: string, tx: Tx = this.prisma): Promise<SearchProfile | null> {
    const r = await tx.searchProfile.findUnique({ where: { id } });
    return r ? toSearchProfile(r) : null;
  }

  async findByName(projectSlug: string, name: string, tx: Tx = this.prisma): Promise<SearchProfile | null> {
    const r = await tx.searchProfile.findUnique({ where: { projectSlug_name: { projectSlug, name } } });
    return r ? toSearchProfile(r) : null;
  }

  async listByProject(projectSlug: string): Promise<SearchProfile[]> {
    const rows = await this.prisma.searchProfile.findMany({
      where: { projectSlug },
      orderBy: [{ source: "asc" }, { name: "asc" }],
    });
    return rows.map(toSearchProfile);
  }

  async listAll(): Promise<SearchProfile[]> {
    return (await this.prisma.searchProfile.findMany({ orderBy: { createdAt: "asc" } })).map(toSearchProfile);
  }

  async create(input: NewSearchProfile, tx: Tx): Promise<SearchProfile> {
    return toSearchProfile(await tx.searchProfile.create({ data: input }));
  }

  async update(id: string, patch: Partial<SearchProfileInput>, tx: Tx): Promise<SearchProfile> {
    return toSearchProfile(await tx.searchProfile.update({ where: { id }, data: patch }));
  }
}
