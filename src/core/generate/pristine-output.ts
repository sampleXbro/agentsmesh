import { join } from 'node:path';
import { hashOutputContent } from '../../config/core/lock-outputs.js';
import { readLock } from '../../config/core/lock.js';

/**
 * True when `content`, read from `relPath`, is exactly what the last run wrote
 * there. Such a file holds nothing of the user's, so its format may be migrated.
 */
export async function isPristineLockedOutput(
  root: string,
  relPath: string,
  content: string,
): Promise<boolean> {
  const locked = (await readLock(join(root, '.agentsmesh')))?.outputs?.[relPath];
  return locked !== undefined && locked === hashOutputContent(relPath, content);
}
