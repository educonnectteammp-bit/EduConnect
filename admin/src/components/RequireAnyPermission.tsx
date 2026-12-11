import type { Permission } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { RequireAuth } from '@educonnect/screens';
import type { ReactNode } from 'react';

/**
 * Route guard for screens open to holders of any one of several permissions (forms:
 * forms.manage or forms.read). Loading, sign-in and the 403 page come from RequireAuth.
 */
export function RequireAnyPermission({
  permissions,
  children,
}: {
  permissions: Permission[];
  children?: ReactNode;
}) {
  const { can } = useAuth();
  const held = permissions.find((p) => can(p));
  return <RequireAuth permissions={[held ?? permissions[0]!]}>{children}</RequireAuth>;
}
