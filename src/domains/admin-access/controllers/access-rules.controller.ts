import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import { CurrentAdmin, SuperAdmin, type AdminUserView, type CurrentAdminUser } from "@core/auth";
import type { PaginatedResult } from "@core/types";
import type { AccessRule } from "../domain/access-rule.js";
import {
  CreateAccessRuleDto,
  ListAccessRulesQuery,
  PageQuery,
  UpdateAccessRuleDto,
} from "../dto/access-rule.dto.js";
import { AccessRulesService } from "../services/access-rules.service.js";
import { AdminUsersService } from "../services/admin-users.service.js";

@SuperAdmin()
@Controller({ path: "access-rules", version: "1" })
export class AccessRulesController {
  constructor(private readonly rules: AccessRulesService) {}

  @Get()
  list(@Query() q: ListAccessRulesQuery): Promise<AccessRule[]> {
    return this.rules.list(q);
  }

  @Post()
  create(@Body() dto: CreateAccessRuleDto, @CurrentAdmin() admin: CurrentAdminUser): Promise<AccessRule> {
    return this.rules.create(dto, admin.email);
  }

  @Patch(":id")
  update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateAccessRuleDto,
    @CurrentAdmin() admin: CurrentAdminUser,
  ): Promise<AccessRule> {
    return this.rules.update(id, dto, admin.email);
  }

  @Delete(":id")
  @HttpCode(204)
  delete(@Param("id", ParseUUIDPipe) id: string, @CurrentAdmin() admin: CurrentAdminUser): Promise<void> {
    return this.rules.delete(id, admin.email);
  }
}

@SuperAdmin()
@Controller({ path: "admin-users", version: "1" })
export class AdminUsersController {
  constructor(private readonly users: AdminUsersService) {}

  @Get()
  list(@Query() q: PageQuery): Promise<PaginatedResult<AdminUserView>> {
    return this.users.list(q.page, q.pageSize);
  }
}
