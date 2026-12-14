import { LeadsController } from "../../../../src/domains/leads/controllers/leads.controller";
import { LeadsHandlers } from "../../../../src/domains/leads/services/leads.handlers";
import type { LeadsService } from "../../../../src/domains/leads/services/leads.service";
import { SuppressionsController } from "../../../../src/domains/compliance/controllers/suppressions.controller";
import type { SuppressionsService } from "../../../../src/domains/compliance/services/suppressions.service";

describe("leads entry points", () => {
  const leads = {
    rebuildFromSite: jest.fn(),
    applySuppression: jest.fn(),
    listCompanies: jest.fn(),
    getCompany: jest.fn(),
    companyContacts: jest.fn(),
    listContacts: jest.fn(),
    getContact: jest.fn(),
  };

  it("rebuilds on FindingsExtracted and re-flags on SuppressionAdded", async () => {
    const h = new LeadsHandlers(leads as unknown as LeadsService);
    await h.onFindingsExtracted({ payload: { siteId: "s" } } as never);
    await h.onSuppressionAdded({ payload: { kind: "email", value: "a@x.com" } } as never);
    expect(leads.rebuildFromSite).toHaveBeenCalledWith("s");
    expect(leads.applySuppression).toHaveBeenCalledWith("email", "a@x.com");
  });

  it("passes only the filters that were given", async () => {
    const c = new LeadsController(leads as unknown as LeadsService);
    await c.companies({ page: 2, pageSize: 10, hasEmail: true, q: undefined });
    expect(leads.listCompanies).toHaveBeenCalledWith({ hasEmail: true }, 2, 10);
    await c.contacts({ suppressed: false });
    expect(leads.listContacts).toHaveBeenCalledWith({ suppressed: false }, undefined, undefined);
    await c.company("1");
    await c.companyContacts("1", { page: 1 });
    await c.contact("2");
    expect(leads.companyContacts).toHaveBeenCalledWith("1", 1, undefined);
    expect(leads.getContact).toHaveBeenCalledWith("2");
  });

  it("lists and creates suppressions as the signed-in admin", async () => {
    const s = { list: jest.fn(), create: jest.fn() };
    const c = new SuppressionsController(s as unknown as SuppressionsService);
    await c.list({ kind: "domain", page: 1 });
    await c.list({});
    await c.create({ kind: "email", value: "a@x.com", reason: "r" }, { email: "ops@x.com" } as never);
    expect(s.list).toHaveBeenNthCalledWith(1, { kind: "domain" }, 1, undefined);
    expect(s.list).toHaveBeenNthCalledWith(2, {}, undefined, undefined);
    expect(s.create).toHaveBeenCalledWith({ kind: "email", value: "a@x.com", reason: "r" }, "ops@x.com");
  });
});
