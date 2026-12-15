import { Injectable } from "@nestjs/common";
import { PrismaService, type Tx } from "@core/database";
import type { Prisma } from "@core/database/prisma-client";
import type { CompanyDraft, Provenance } from "../domain/company-draft.js";
import type { HiringContactInput, HiringOptions } from "../domain/hiring.js";
import type {
  CompanyFilter,
  CompanySummary,
  CompanyView,
  ContactFilter,
  ContactPointView,
  ContactSummary,
  ContactView,
} from "../domain/views.js";
import { LeadRepository } from "../repositories/lead.repository.js";

const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const usable = { suppressed: false } as const;

const summaryInclude = {
  projects: { select: { projectSlug: true } },
  contactPoints: { where: { ...usable, type: { in: ["email", "phone"] } }, select: { type: true } },
  _count: { select: { hiringSignals: true } },
} as const satisfies Prisma.CompanyInclude;
type SummaryRow = Prisma.CompanyGetPayload<{ include: typeof summaryInclude }>;

function toSummary(r: SummaryRow): CompanySummary {
  return {
    id: r.id,
    name: r.name,
    domain: r.domain,
    segment: r.segment,
    country: r.country,
    city: r.city,
    region: r.region,
    personalData: r.personalData,
    hasEmail: r.contactPoints.some((p) => p.type === "email"),
    hasPhone: r.contactPoints.some((p) => p.type === "phone"),
    hiring: r._count.hiringSignals > 0,
    pipelineStage: null,
    projects: r.projects.map((p) => p.projectSlug).sort(),
    firstFoundAt: r.firstFoundAt,
  };
}

const toPoint = (p: Prisma.CompanyContactPointGetPayload<object>): ContactPointView => ({
  id: p.id,
  type: p.type,
  value: p.value,
  role: p.role,
  verified: p.verified,
  suppressed: p.suppressed,
  confidence: p.confidence,
  contactId: p.contactId,
  provenance: p.provenance as unknown as Provenance[],
});

const contactInclude = {
  company: { select: { name: true } },
  contactPoints: true,
} as const satisfies Prisma.ContactInclude;
type ContactRow = Prisma.ContactGetPayload<{ include: typeof contactInclude }>;

function toContactSummary(c: ContactRow): ContactSummary {
  const live = c.contactPoints.filter((p) => !p.suppressed);
  return {
    id: c.id,
    companyId: c.companyId,
    companyName: c.company.name,
    name: c.name,
    title: c.title,
    country: c.country,
    hasEmail: live.some((p) => p.type === "email"),
    hasPhone: live.some((p) => p.type === "phone"),
    suppressed: c.suppressed,
  };
}

const POINT_ORDER = [
  "email",
  "phone",
  "website",
  "linkedin",
  "facebook",
  "instagram",
  "x",
  "youtube",
  "tiktok",
];

@Injectable()
export class PrismaLeadRepository extends LeadRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async saveDraft(d: CompanyDraft, projectSlugs: string[], at: Date, tx: Tx): Promise<string> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`company:${d.domain}`}))`;
    const fields = {
      name: d.name,
      description: d.description,
      country: d.country,
      city: d.city,
      region: d.region,
      personalData: d.personalData,
      lastExtractedAt: at,
    };
    const existing = await tx.company.findUnique({
      where: { domain: d.domain },
      select: { id: true, segment: true },
    });
    const company = existing
      ? await tx.company.update({
          where: { id: existing.id },
          // A segment set by hand (or by an earlier hint) is not downgraded to "unknown".
          data: { ...fields, ...(d.segment !== "unknown" ? { segment: d.segment } : {}) },
        })
      : await tx.company.create({
          data: { ...fields, domain: d.domain, segment: d.segment, firstFoundAt: at },
        });
    const companyId = company.id;

    if (projectSlugs.length)
      await tx.companyProject.createMany({
        data: projectSlugs.map((projectSlug) => ({ companyId, projectSlug })),
        skipDuplicates: true,
      });

    // People first, so their contact points can point at them.
    const contactIds = new Map<string, string>();
    for (const c of d.contacts) {
      const row = await tx.contact.upsert({
        where: { companyId_name: { companyId, name: c.name } },
        create: {
          companyId,
          name: c.name,
          title: c.title,
          linkedinUrl: c.linkedinUrl,
          country: d.country,
          source: "scrape",
          suppressed: c.suppressed,
          provenance: json(c.provenance),
        },
        update: {
          title: c.title ?? undefined,
          linkedinUrl: c.linkedinUrl ?? undefined,
          country: d.country,
          provenance: json(c.provenance),
          ...(c.suppressed ? { suppressed: true } : {}),
        },
      });
      contactIds.set(c.name, row.id);
    }

    for (const p of d.contactPoints) {
      const contactId = p.contactName ? (contactIds.get(p.contactName) ?? null) : null;
      await tx.companyContactPoint.upsert({
        where: { companyId_type_value: { companyId, type: p.type, value: p.value } },
        create: {
          companyId,
          contactId,
          type: p.type,
          value: p.value,
          role: p.role,
          confidence: p.confidence,
          suppressed: p.suppressed,
          source: "scrape",
          provenance: json(p.provenance),
        },
        update: {
          contactId: contactId ?? undefined,
          role: p.role ?? undefined,
          confidence: p.confidence,
          provenance: json(p.provenance),
          ...(p.suppressed ? { suppressed: true } : {}),
        },
      });
    }

    for (const l of d.locations) {
      const data = {
        line1: l.line1,
        line2: l.line2,
        city: l.city,
        region: l.region,
        postalCode: l.postalCode,
        country: l.country,
        isHq: l.isHq,
        provenance: json(l.provenance),
      };
      await tx.companyLocation.upsert({
        where: { companyId_key: { companyId, key: l.key } },
        create: { companyId, key: l.key, source: "scrape", ...data },
        update: data,
      });
    }

    for (const h of d.hiringSignals)
      await tx.hiringSignal.upsert({
        where: { companyId_roleTitle: { companyId, roleTitle: h.roleTitle } },
        create: {
          companyId,
          roleTitle: h.roleTitle,
          pageId: h.pageId,
          url: h.url,
          firstSeenAt: at,
          lastSeenAt: at,
        },
        update: { pageId: h.pageId, url: h.url, lastSeenAt: at },
      });

    // What earlier scrapes found but this one did not (or may no longer keep under the region policy) goes.
    // Manual, CSV, extension and enrichment data is never touched here. Old hiring signals stay as history.
    await tx.companyContactPoint.deleteMany({
      where: {
        companyId,
        source: "scrape",
        NOT: { OR: d.contactPoints.map((p) => ({ type: p.type, value: p.value })) },
      },
    });
    await tx.companyLocation.deleteMany({
      where: { companyId, source: "scrape", key: { notIn: d.locations.map((l) => l.key) } },
    });
    await tx.contact.deleteMany({
      where: { companyId, source: "scrape", name: { notIn: d.contacts.map((c) => c.name) } },
    });
    return companyId;
  }

  async applySuppression(kind: "email" | "phone" | "domain", value: string): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      let n = 0;
      if (kind === "domain") {
        n += (
          await tx.companyContactPoint.updateMany({
            where: { suppressed: false, company: { domain: value } },
            data: { suppressed: true },
          })
        ).count;
        n += (
          await tx.companyContactPoint.updateMany({
            where: {
              type: "email",
              suppressed: false,
              OR: [{ value: { endsWith: `@${value}` } }, { value: { endsWith: `.${value}` } }],
            },
            data: { suppressed: true },
          })
        ).count;
        await tx.contact.updateMany({ where: { company: { domain: value } }, data: { suppressed: true } });
      } else {
        n += (
          await tx.companyContactPoint.updateMany({
            where: { type: kind, value, suppressed: false },
            data: { suppressed: true },
          })
        ).count;
      }
      await tx.contact.updateMany({
        where: { suppressed: false, contactPoints: { some: { suppressed: true, type: "email" } } },
        data: { suppressed: true },
      });
      return n;
    });
  }

  async listCompanies(
    f: CompanyFilter,
    skip: number,
    take: number,
  ): Promise<{ rows: CompanySummary[]; total: number }> {
    const and: Prisma.CompanyWhereInput[] = [];
    if (f.q)
      and.push({
        OR: [
          { name: { contains: f.q, mode: "insensitive" } },
          { domain: { contains: f.q.toLowerCase() } },
          { contactPoints: { some: { value: { contains: f.q.toLowerCase() } } } },
        ],
      });
    if (f.projectSlug) and.push({ projects: { some: { projectSlug: f.projectSlug } } });
    if (f.segment) and.push({ segment: f.segment });
    if (f.country) and.push({ country: f.country.toUpperCase() });
    if (f.region) and.push({ region: f.region.toUpperCase() });
    for (const [flag, type] of [
      [f.hasEmail, "email"],
      [f.hasPhone, "phone"],
    ] as const)
      if (flag !== undefined)
        and.push({ contactPoints: flag ? { some: { type, ...usable } } : { none: { type, ...usable } } });
    if (f.hiring !== undefined) and.push({ hiringSignals: f.hiring ? { some: {} } : { none: {} } });
    const where: Prisma.CompanyWhereInput = and.length ? { AND: and } : {};
    const orderBy: Prisma.CompanyOrderByWithRelationInput =
      f.sort === "name"
        ? { name: "asc" }
        : f.sort === "firstFoundAt"
          ? { firstFoundAt: "asc" }
          : { firstFoundAt: "desc" };
    const [rows, total] = await Promise.all([
      this.prisma.company.findMany({
        where,
        include: summaryInclude,
        orderBy: [orderBy, { id: "asc" }],
        skip,
        take,
      }),
      this.prisma.company.count({ where }),
    ]);
    return { rows: rows.map(toSummary), total };
  }

  async findCompany(id: string): Promise<CompanyView | null> {
    const r = await this.prisma.company.findUnique({
      where: { id },
      include: {
        ...summaryInclude,
        locations: { orderBy: [{ isHq: "desc" }, { city: "asc" }] },
        hiringSignals: { orderBy: { lastSeenAt: "desc" } },
        contacts: { include: contactInclude, orderBy: { name: "asc" } },
      },
    });
    if (!r) return null;
    const points = await this.prisma.companyContactPoint.findMany({
      where: { companyId: id },
      orderBy: [{ confidence: "desc" }, { value: "asc" }],
    });
    return {
      ...toSummary(r),
      industry: null,
      sizeEstimate: null,
      description: r.description,
      lastExtractedAt: r.lastExtractedAt,
      locations: r.locations.map((l) => ({
        id: l.id,
        line1: l.line1,
        line2: l.line2,
        city: l.city,
        region: l.region,
        postalCode: l.postalCode,
        country: l.country,
        lat: null,
        lng: null,
        isHq: l.isHq,
      })),
      contactPoints: points
        .map(toPoint)
        .sort((a, b) => POINT_ORDER.indexOf(a.type) - POINT_ORDER.indexOf(b.type)),
      hiringSignals: r.hiringSignals.map((h) => ({
        id: h.id,
        roleTitle: h.roleTitle,
        pageId: h.pageId,
        url: h.url,
        firstSeenAt: h.firstSeenAt,
        lastSeenAt: h.lastSeenAt,
      })),
      contacts: r.contacts.map(toContactSummary),
      sources: r.domain ? [{ kind: "website", ref: `https://${r.domain}`, at: r.firstFoundAt }] : [],
      cards: [],
    };
  }

  async companyIdsByDomain(domains: string[]): Promise<Map<string, string>> {
    const rows = await this.prisma.company.findMany({
      where: { domain: { in: domains } },
      select: { id: true, domain: true },
    });
    return new Map(rows.map((r) => [r.domain!, r.id]));
  }

  async listContacts(
    f: ContactFilter,
    skip: number,
    take: number,
  ): Promise<{ rows: ContactSummary[]; total: number }> {
    const and: Prisma.ContactWhereInput[] = [];
    if (f.q)
      and.push({
        OR: [
          { name: { contains: f.q, mode: "insensitive" } },
          { title: { contains: f.q, mode: "insensitive" } },
          { company: { name: { contains: f.q, mode: "insensitive" } } },
        ],
      });
    if (f.companyId) and.push({ companyId: f.companyId });
    if (f.country) and.push({ country: f.country.toUpperCase() });
    if (f.suppressed !== undefined) and.push({ suppressed: f.suppressed });
    if (f.hasEmail !== undefined)
      and.push({
        contactPoints: f.hasEmail
          ? { some: { type: "email", ...usable } }
          : { none: { type: "email", ...usable } },
      });
    const where: Prisma.ContactWhereInput = and.length ? { AND: and } : {};
    const [rows, total] = await Promise.all([
      this.prisma.contact.findMany({
        where,
        include: contactInclude,
        orderBy: [{ name: "asc" }, { id: "asc" }],
        skip,
        take,
      }),
      this.prisma.contact.count({ where }),
    ]);
    return { rows: rows.map(toContactSummary), total };
  }

  async findContact(id: string): Promise<ContactView | null> {
    const c = await this.prisma.contact.findUnique({ where: { id }, include: contactInclude });
    if (!c) return null;
    return {
      ...toContactSummary(c),
      linkedinUrl: c.linkedinUrl,
      contactPoints: c.contactPoints.map(toPoint),
      source: c.source,
      lawfulBasis: c.lawfulBasis,
      consent: { marketingEmail: c.marketingEmail, recordedAt: c.consentRecordedAt },
      provenance: c.provenance as unknown as Provenance[],
      createdAt: c.createdAt,
    };
  }

  async hiringOptions(domain: string): Promise<HiringOptions | null> {
    const c = await this.prisma.company.findUnique({
      where: { domain },
      select: {
        id: true,
        name: true,
        contacts: { where: { suppressed: false }, select: { id: true, name: true, title: true } },
        contactPoints: {
          where: { suppressed: false, type: { in: ["email", "phone"] } },
          select: { type: true, value: true, role: true, contactId: true, confidence: true },
          orderBy: [{ confidence: "desc" }, { value: "asc" }],
        },
      },
    });
    if (!c) return null;
    const points = c.contactPoints;
    const of = (contactId: string, type: "email" | "phone") =>
      points.find((p) => p.contactId === contactId && p.type === type)?.value ?? null;
    const shared = points.filter((p) => p.contactId === null);
    return {
      companyId: c.id,
      companyName: c.name,
      people: c.contacts.flatMap((p) => {
        const email = of(p.id, "email");
        return email
          ? [{ contactId: p.id, name: p.name, title: p.title, email, phone: of(p.id, "phone") }]
          : [];
      }),
      hiringInboxes: shared.filter((p) => p.type === "email" && p.role === "hiring").map((p) => p.value),
      generalInboxes: shared.filter((p) => p.type === "email" && p.role === "general").map((p) => p.value),
      phone: shared.find((p) => p.type === "phone" && p.role !== "fax")?.value ?? null,
    };
  }

  async saveHiringContact(
    input: HiringContactInput,
    policy: { region: string | null; personalData: "full" | "generic_inboxes_only" },
    suppressed: { email: boolean; phone: boolean; domain: boolean },
    at: Date,
  ): Promise<{ companyId: string; contactId: string | null }> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`company:${input.domain}`}))`;
      const existing = await tx.company.findUnique({ where: { domain: input.domain }, select: { id: true } });
      const companyId =
        existing?.id ??
        (
          await tx.company.create({
            data: {
              name: input.companyName,
              domain: input.domain,
              country: input.country,
              region: policy.region,
              personalData: policy.personalData,
              firstFoundAt: at,
            },
            select: { id: true },
          })
        ).id;
      await tx.companyProject.createMany({
        data: [{ companyId, projectSlug: input.projectSlug }],
        skipDuplicates: true,
      });

      // Named people only where the region policy keeps them (Decision 0006).
      const keepPerson = policy.personalData === "full" && !!input.name;
      let contactId: string | null = null;
      if (keepPerson) {
        const row = await tx.contact.upsert({
          where: { companyId_name: { companyId, name: input.name! } },
          create: {
            companyId,
            name: input.name!,
            title: input.title,
            linkedinUrl: input.linkedinUrl,
            country: input.country,
            source: input.source,
            suppressed: suppressed.domain || suppressed.email,
            provenance: json([input.provenance]),
          },
          update: {
            title: input.title ?? undefined,
            linkedinUrl: input.linkedinUrl ?? undefined,
            ...(suppressed.domain || suppressed.email ? { suppressed: true } : {}),
          },
        });
        contactId = row.id;
      }
      const point = async (type: "email" | "phone", value: string | null, isSuppressed: boolean) => {
        if (!value) return;
        await tx.companyContactPoint.upsert({
          where: { companyId_type_value: { companyId, type, value } },
          create: {
            companyId,
            contactId,
            type,
            value,
            role: "hiring",
            confidence: input.provenance.confidence,
            suppressed: isSuppressed || suppressed.domain,
            source: input.source,
            provenance: json([input.provenance]),
          },
          update: {
            contactId: contactId ?? undefined,
            ...(isSuppressed || suppressed.domain ? { suppressed: true } : {}),
          },
        });
      };
      // A person's email is personal data: kept only with the person.
      if (keepPerson) await point("email", input.email, suppressed.email);
      await point("phone", input.phone, suppressed.phone);
      return { companyId, contactId };
    });
  }
}
