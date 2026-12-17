/** Native hooks in both scopes; shell permissions remain user-scoped. */
import type { ScopeExtrasFn } from '../catalog/target-descriptor.js';
import { generateDeepagentsNativeHooks } from './native-hooks.js';
import { generateDeepagentsCliGlobalPermissions } from './global-permissions.js';

export const deepagentsCliScopeExtras: ScopeExtrasFn = async (
  canonical,
  projectRoot,
  scope,
  enabledFeatures,
) => {
  const hooks = await generateDeepagentsNativeHooks(canonical, projectRoot, enabledFeatures);
  if (scope !== 'global') return hooks;
  const permissions = await generateDeepagentsCliGlobalPermissions(
    canonical,
    projectRoot,
    enabledFeatures,
  );
  return [...hooks, ...permissions];
};
