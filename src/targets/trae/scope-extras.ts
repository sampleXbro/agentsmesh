/** Native hooks in both scopes; approvals only in the user profile. */
import type { ScopeExtrasFn } from '../catalog/target-descriptor.js';
import { generateTraeGlobalPermissions } from './global-permissions.js';
import { emitTraeNativeHooks } from './hooks.js';
import { withOldGlobalHooks } from './old-hooks.js';

export const traeScopeExtras: ScopeExtrasFn = async (canonical, projectRoot, scope, features) => {
  const hooks = await emitTraeNativeHooks(canonical, projectRoot, features);
  if (scope !== 'global') return hooks;
  return [
    ...(await withOldGlobalHooks(projectRoot, hooks)),
    ...(await generateTraeGlobalPermissions(canonical, projectRoot, features)),
  ];
};
