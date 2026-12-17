/**
 * /api/users must not be public: every route needs a JWT plus a Settings → Users
 * permission, responses never carry the password hash, and only an Admin may set
 * login / privilege fields. Drives the real UsersAccessGuard (→ RbacGuard) with the
 * CRM user lookup stubbed — no DB.
 */
// @nestjs/mapped-types ships ESM that this jest setup can't load; the DTO is only a type here.
jest.mock('./dto/update-user.dto', () => ({ UpdateUserDto: class {} }));

import { ForbiddenException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { UsersController } from './users.controller';
import { UsersAccessGuard } from './users-access.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PERMISSIONS_KEY } from '../crm/crm-users/permissions.decorator';
import { UsersModule } from './users.module';

const ROUTES = ['create', 'syncAllToSatellites', 'findAll', 'findOne', 'update', 'remove'] as const;

const salesRep = (permissions: string[]) => ({
  email: 'rep@mathionix.com',
  role: 'Sales Rep',
  isActive: true,
  provisioningStatus: 'active',
  permissions,
});
const adminDbUser = { email: 'boss@mathionix.com', role: 'Admin', isActive: true, provisioningStatus: 'active', crmPermissions: [] };

function makeGuard(dbUser: any) {
  const crmUsers = { findOne: async () => dbUser, create: async () => dbUser };
  const moduleRef = { get: () => crmUsers } as any;
  return new UsersAccessGuard(new Reflector(), moduleRef);
}

function ctx(route: (typeof ROUTES)[number], user: any) {
  const request: any = { user };
  return {
    request,
    context: {
      switchToHttp: () => ({ getRequest: () => request }),
      getHandler: () => UsersController.prototype[route],
      getClass: () => UsersController,
    } as any,
  };
}

const jwtUser = (role = 'Sales Rep') => ({ email: 'rep@mathionix.com', role, crmPermissions: [], permissions: [] });

describe('UsersController access', () => {
  it('loads the module (no circular-import breakage)', () => {
    expect(UsersModule).toBeDefined();
  });

  it('requires JWT + UsersAccessGuard on the whole controller', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, UsersController);
    expect(guards).toEqual([JwtAuthGuard, UsersAccessGuard]);
  });

  it('declares a permission on every route (RbacGuard allows routes without one)', () => {
    for (const r of ROUTES) {
      const perms = Reflect.getMetadata(PERMISSIONS_KEY, UsersController.prototype[r]);
      expect(perms?.length).toBeGreaterThan(0);
    }
  });

  it('denies a request with no authenticated user', async () => {
    const { context } = ctx('findAll', undefined);
    await expect(makeGuard(salesRep([])).canActivate(context)).resolves.toBe(false);
  });

  it('denies listing users without settings-users:read', async () => {
    const { context } = ctx('findAll', jwtUser());
    await expect(makeGuard(salesRep(['leads:read'])).canActivate(context)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows listing users with settings-users:read', async () => {
    const { context } = ctx('findAll', jwtUser());
    await expect(makeGuard(salesRep(['settings-users:read'])).canActivate(context)).resolves.toBe(true);
  });

  it('allows a CRM Admin everywhere', async () => {
    for (const r of ROUTES) {
      const { context } = ctx(r, jwtUser('Admin'));
      await expect(makeGuard(adminDbUser).canActivate(context)).resolves.toBe(true);
    }
  });
});

describe('UsersController responses and privilege fields', () => {
  const stored = () => ({
    _id: 'u1',
    email: 'a@mathionix.com',
    password: '$2b$10$hash',
    toObject() {
      const { toObject, ...rest } = this as any;
      return { ...rest };
    },
  });
  const service: any = {
    findAll: async () => [stored(), stored()],
    findOne: async () => stored(),
    update: jest.fn(async () => stored()),
    create: jest.fn(async () => stored()),
    remove: async () => stored(),
  };
  const controller = new UsersController(service);
  const nonAdminReq = { user: jwtUser(), crmDbUser: salesRep(['settings-users:edit']) };
  const adminReq = { user: jwtUser('Admin'), crmDbUser: adminDbUser };

  it('never returns the password hash', async () => {
    const all = await controller.findAll();
    expect(all.every((u: any) => u.password === undefined && u.email)).toBe(true);
    expect((await controller.findOne('u1')).password).toBeUndefined();
    expect((await controller.update('u1', { reportsTo: 'u2' } as any, adminReq)).password).toBeUndefined();
    expect((await controller.remove('u1')).password).toBeUndefined();
  });

  it('keeps the null response when the user is not found', async () => {
    service.findOne = async () => null;
    await expect(controller.findOne('missing')).resolves.toBeNull();
  });

  it('lets a non-admin with settings-users:edit change reportsTo (Users & access screen)', async () => {
    await expect(controller.update('u1', { reportsTo: 'u2' } as any, nonAdminReq)).resolves.toBeDefined();
  });

  it.each(['password', 'role', 'roleId', 'crmPermissions', 'permissions', 'email', 'permittedTools'])(
    'blocks a non-admin from changing %s',
    async (field) => {
      service.update.mockClear();
      await expect(
        controller.update('u1', { [field]: field === 'roleId' ? 'x' : ['x'] } as any, nonAdminReq),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(service.update).not.toHaveBeenCalled();
    },
  );

  it('lets an Admin change privilege fields', async () => {
    await expect(controller.update('u1', { role: 'Manager' } as any, adminReq)).resolves.toBeDefined();
  });

  it('only an Admin can create logins', async () => {
    await expect(controller.create({} as any, nonAdminReq)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.create).not.toHaveBeenCalled();
    await expect(controller.create({} as any, adminReq)).resolves.toBeDefined();
  });
});
