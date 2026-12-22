/** Write everything Kilo keeps in its config file into the file the user already has. */

import type { ScopeExtrasFn } from '../catalog/target-descriptor.js';
import { isRecord } from '../../utils/types/guards.js';
import { emitToSoleConfig } from '../catalog/config-location.js';
import { kiloConfigPaths } from './config-paths.js';
import { KILO_CODE_TARGET } from './constants.js';
import { generateMcp, generatePermissions } from './generator.js';
import { emitKiloGlobalSettings } from './global-settings.js';
import { readRetiredServers } from './retired-mcp.js';

/** Counts only for a server the config does not have yet: the merge keeps `enabled`. */
function switchOff(servers: unknown, names: readonly string[]): void {
  if (!isRecord(servers)) return;
  for (const name of names) {
    if (Object.hasOwn(servers, name)) Object.assign(servers[name] as object, { enabled: false });
  }
}

export const emitKiloConfig: ScopeExtrasFn = async (canonical, root, scope, features) => {
  const parts = [
    ...emitKiloGlobalSettings(canonical, scope, features),
    ...(features.has('mcp') ? generateMcp(canonical) : []),
    ...(features.has('permissions') ? generatePermissions(canonical) : []),
  ];
  if (parts.length === 0) return [];
  const settings: Record<string, unknown> = {};
  for (const { content } of parts) Object.assign(settings, JSON.parse(content));
  if (scope === 'project') switchOff(settings.mcp, readRetiredServers(root).switchedOff);
  return emitToSoleConfig(root, {
    target: KILO_CODE_TARGET,
    toolName: 'Kilo Code',
    paths: kiloConfigPaths(scope),
    content: JSON.stringify(settings, null, 2),
  });
};
