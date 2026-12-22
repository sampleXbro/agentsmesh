import { join } from 'node:path';
import type { GlobalEmitter } from '../catalog/target-descriptor.js';
import { readFileSafe } from '../../utils/filesystem/fs.js';
import { parseRovoConfig } from './config-document.js';
import { ROVODEV_GLOBAL_CONFIG_FILE, ROVODEV_TARGET } from './constants.js';
import { buildToolPermissions } from './permissions.js';
import { ROVO_RECEIPT } from './receipts.js';
import { buildRovodevConfig } from './settings.js';

const SKIP_REASON = `Rovo Dev ${ROVODEV_GLOBAL_CONFIG_FILE} is not a YAML map agentsmesh can edit. Fix it, then generate again.`;

/**
 * What the settings emitter cannot do, because it never sees the file:
 * - report a file the merger has to leave alone, so a missing deny is not silent;
 * - call the merger with an empty projection after the last permission disappears.
 *   The merger still needs an intact receipt before it removes anything.
 */
export const rovoSettingsExtras: GlobalEmitter = async (canonical, root, features) => {
  const path = ROVODEV_GLOBAL_CONFIG_FILE;
  const existing = await readFileSafe(join(root, path));
  if (existing === null || existing.trim() === '') return [];
  const mayHoldOwned = existing.includes(ROVO_RECEIPT);
  if (!mayHoldOwned && buildRovodevConfig(canonical, features).length === 0) return [];
  if (parseRovoConfig(existing) === null) {
    return [
      {
        target: ROVODEV_TARGET,
        path,
        status: 'skipped',
        content: '',
        skipReason: SKIP_REASON,
      },
    ];
  }
  const projected = features.has('permissions') && canonical.permissions;
  if (!mayHoldOwned || (projected && buildToolPermissions(projected))) return [];
  const content = 'toolPermissions: {}\n';
  return [{ target: ROVODEV_TARGET, path, status: 'updated', content, isCleanup: true }];
};
