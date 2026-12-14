import { Controller, Get, Param, ParseUUIDPipe, Query } from "@nestjs/common";
import type { PaginatedResult } from "@core/types";
import type { CompanySummary, CompanyView, ContactSummary, ContactView } from "../domain/views.js";
import { CompanyContactsQuery, ListCompaniesQuery, ListContactsQuery } from "../dto/leads.dto.js";
import { LeadsService } from "../services/leads.service.js";

const defined = <T extends object>(o: T) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

@Controller({ version: "1" })
export class LeadsController {
  constructor(private readonly leads: LeadsService) {}

  @Get("companies")
  companies(@Query() q: ListCompaniesQuery): Promise<PaginatedResult<CompanySummary>> {
    const { page, pageSize, ...filter } = q;
    return this.leads.listCompanies(defined(filter), page, pageSize);
  }

  @Get("companies/:id")
  company(@Param("id", ParseUUIDPipe) id: string): Promise<CompanyView> {
    return this.leads.getCompany(id);
  }

  @Get("companies/:id/contacts")
  companyContacts(
    @Param("id", ParseUUIDPipe) id: string,
    @Query() q: CompanyContactsQuery,
  ): Promise<PaginatedResult<ContactSummary>> {
    return this.leads.companyContacts(id, q.page, q.pageSize);
  }

  @Get("contacts")
  contacts(@Query() q: ListContactsQuery): Promise<PaginatedResult<ContactSummary>> {
    const { page, pageSize, ...filter } = q;
    return this.leads.listContacts(defined(filter), page, pageSize);
  }

  @Get("contacts/:id")
  contact(@Param("id", ParseUUIDPipe) id: string): Promise<ContactView> {
    return this.leads.getContact(id);
  }
}
