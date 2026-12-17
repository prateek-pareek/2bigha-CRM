import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { ModuleRef, Reflector } from '@nestjs/core';
import { CRMUsersService } from '../crm/crm-users/crm-users.service';
import { RbacGuard } from '../crm/crm-users/rbac.guard';

/**
 * Applies the CRM RbacGuard (the `@Permissions(...)` checks /crm-users uses) to
 * UsersController. RbacGuard needs CRMUsersService, which UsersModule cannot import
 * (CRMUsersModule already imports UsersModule), so it is resolved from the app on
 * first use instead of injected.
 */
@Injectable()
export class UsersAccessGuard implements CanActivate {
  private delegate?: RbacGuard;

  constructor(
    private readonly reflector: Reflector,
    private readonly moduleRef: ModuleRef,
  ) {}

  canActivate(context: ExecutionContext): Promise<boolean> {
    if (!this.delegate) {
      const crmUsers = this.moduleRef.get(CRMUsersService, { strict: false });
      this.delegate = new RbacGuard(this.reflector, crmUsers);
    }
    return this.delegate.canActivate(context);
  }
}
