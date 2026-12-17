import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  Request,
  UseGuards,
  ForbiddenException,
} from '@nestjs/common';
import { UsersService } from './users.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { UsersAccessGuard } from './users-access.guard';
import { Permissions } from '../crm/crm-users/permissions.decorator';
import {
  hasCrmAdminFromDbUser,
  hasCrmAdminJwtBypass,
} from '../crm/shared/crm-admin-access.util';

/** Login and privilege fields: only a CRM Admin may set these through this API. */
const ADMIN_ONLY_FIELDS = [
  'email',
  'password',
  'role',
  'roleId',
  'useRoleOverrides',
  'permissions',
  'permittedTools',
  'crmPermissions',
  'pmPermissions',
  'pmProjects',
  'pmSpaces',
] as const;

/** Never send the password hash (or anything derived from it) to a client. */
function toSafeUser(user: any) {
  if (!user) return user;
  const obj = typeof user.toObject === 'function' ? user.toObject() : { ...user };
  delete obj.password;
  return obj;
}

@Controller('users')
@UseGuards(JwtAuthGuard, UsersAccessGuard)
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  private isAdmin(req: any): boolean {
    return hasCrmAdminJwtBypass(req?.user) || hasCrmAdminFromDbUser(req?.crmDbUser);
  }

  private assertAdmin(req: any) {
    if (!this.isAdmin(req)) {
      throw new ForbiddenException('Only an Admin can do this.');
    }
  }

  @Post()
  @Permissions('settings-users:write')
  async create(@Body() createUserDto: CreateUserDto, @Request() req: any) {
    // Creating a login sets its password and role: Admin only (the UI uses POST /crm-users).
    this.assertAdmin(req);
    return toSafeUser(await this.usersService.create(createUserDto));
  }

  @Post('sync-to-pm')
  @Permissions('settings:admin')
  syncAllToSatellites(@Request() req: any) {
    this.assertAdmin(req);
    return this.usersService.syncAllUsersToSatellites();
  }

  @Get()
  @Permissions('settings-users:read')
  async findAll() {
    const users = await this.usersService.findAll();
    return users.map(toSafeUser);
  }

  @Get(':id')
  @Permissions('settings-users:read')
  async findOne(@Param('id') id: string) {
    return toSafeUser(await this.usersService.findOne(id));
  }

  @Patch(':id')
  @Permissions('settings-users:edit')
  async update(@Param('id') id: string, @Body() updateUserDto: UpdateUserDto, @Request() req: any) {
    if (!this.isAdmin(req)) {
      const blocked = ADMIN_ONLY_FIELDS.filter(
        (f) => (updateUserDto as any)?.[f] !== undefined,
      );
      if (blocked.length) {
        throw new ForbiddenException(
          `Only an Admin can change: ${blocked.join(', ')}.`,
        );
      }
    }
    return toSafeUser(await this.usersService.update(id, updateUserDto, req?.user));
  }

  @Delete(':id')
  @Permissions('settings-users:delete')
  async remove(@Param('id') id: string) {
    return toSafeUser(await this.usersService.remove(id));
  }
}
