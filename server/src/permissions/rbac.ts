import { AppError } from '../lib/errors.js';

export type PermissionCode =
  | 'dashboard:view'
  | 'booking:view'
  | 'booking:create'
  | 'booking:amend'
  | 'booking:cancel'
  | 'payment:view'
  | 'payment:verify'
  | 'payment:reverse'
  | 'refund:view'
  | 'refund:approve'
  | 'refund:verify'
  | 'customer:view'
  | 'customer:create'
  | 'customer:merge'
  | 'inventory:view'
  | 'inventory:manage'
  | 'dispatch:view'
  | 'dispatch:create'
  | 'dispatch:deliver'
  | 'import:manage'
  | 'analytics:view'
  | 'reports:export'
  | 'settings:manage'
  | 'team:manage'
  | 'audit:view';

export interface AuthContext {
  userId: string;
  email: string;
  fullName: string;
  isStaff: boolean;
  roles: string[];
  permissions: Set<string>;
  customerId: string | null;
  mfaVerified: boolean;
  preferredLang: string;
}

export function hasPermission(ctx: AuthContext, permission: PermissionCode): boolean {
  if (!ctx.isStaff) return false;
  if (ctx.roles.includes('SUPER_ADMIN')) return true;
  return ctx.permissions.has(permission);
}

export function requirePermission(ctx: AuthContext | undefined, permission: PermissionCode): AuthContext {
  if (!ctx) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required.');
  }
  if (!hasPermission(ctx, permission)) {
    throw new AppError(403, 'FORBIDDEN', `Missing required permission: ${permission}`);
  }
  return ctx;
}

export function requireCustomerOwner(ctx: AuthContext | undefined, resourceCustomerId: string): AuthContext {
  if (!ctx) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required.');
  }
  if (ctx.isStaff && hasPermission(ctx, 'booking:view')) {
    return ctx;
  }
  if (!ctx.customerId || ctx.customerId !== resourceCustomerId) {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission to access this resource.');
  }
  return ctx;
}
