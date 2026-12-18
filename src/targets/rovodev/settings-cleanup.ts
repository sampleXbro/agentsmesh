import { join } from 'node:path';
import type { GlobalEmitter } from '../catalog/target-descriptor.js';
import { readFileSafe } from '../../utils/filesystem/fs.js';
import { ROVODEV_GLOBAL_CONFIG_FILE, ROVODEV_TARGET } from './constants.js';
import { buildToolPermissions } from './permissions.js';
import { ROVO_COMMAND_RECEIPT } from './command-ownership.js';

/** The ordinary settings emitter has no output after the last permission disappears.
 * Feed the merger an empty projection only if this co-owned file may need cleanup;
 * the merger still requires an intact, entry-specific receipt before deleting anything. */
export const cleanupEmptyRovoCommandProjection: GlobalEmitter = async (
  canonical,
  root,
  features,
) => {
  if (
    features.has('permissions') &&
    canonical.permissions &&
    buildToolPermissions(canonical.permissions)
  ) {
    return [];
  }
  const path = ROVODEV_GLOBAL_CONFIG_FILE;
  const existing = await readFileSafe(join(root, path));
  if (!existing?.includes(ROVO_COMMAND_RECEIPT)) return [];
  return [{ target: ROVODEV_TARGET, path, status: 'updated', content: 'toolPermissions: {}\n' }];
};
