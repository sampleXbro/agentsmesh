/** Per-entry receipts in YAML comments, never native Rovo config fields. */
import { createHash } from 'node:crypto';
import { isMap, isScalar, isSeq, type Document, isAlias } from 'yaml';
import { isRecord } from '../../utils/types/guards.js';
import { logger } from '../../utils/output/logger.js';

const PATH = ['toolPermissions', 'bash', 'commands'];
export const ROVO_COMMAND_RECEIPT = ' agentsmesh:rovo-command:v1:';

function receipt(command: string, permission: string): string {
  return (
    ROVO_COMMAND_RECEIPT +
    createHash('sha256')
      .update(JSON.stringify([command, permission]))
      .digest('hex')
  );
}

function unchangedOwned(node: unknown): boolean {
  if (!isMap(node) || node.items.length !== 2 || node.anchor || node.comment || node.commentBefore)
    return false;
  const command = node.get('command', true);
  const permission = node.get('permission', true);
  return (
    isScalar(command) &&
    typeof command.value === 'string' &&
    !command.anchor &&
    !command.comment &&
    !command.commentBefore &&
    isScalar(permission) &&
    typeof permission.value === 'string' &&
    !permission.anchor &&
    !permission.commentBefore &&
    permission.comment === receipt(command.value, permission.value)
  );
}

export function mergeBashCommands(
  doc: Document,
  incoming: unknown,
  defaultDeny: boolean,
  restrictive: (old: unknown, next: unknown) => unknown,
): void {
  const prior = doc.getIn(PATH, true);
  const desired = (Array.isArray(incoming) ? incoming : []).filter(
    (entry): entry is { command: string; permission: string } =>
      isRecord(entry) && typeof entry.command === 'string' && typeof entry.permission === 'string',
  );
  // Don't turn an alias/unknown user structure into an empty list.
  if (prior !== undefined && !isSeq(prior)) {
    if (desired.length || defaultDeny) {
      throw new Error(
        'Cannot safely reconcile non-list Rovo bash.commands; review .rovodev/config.yml.',
      );
    }
    return;
  }
  if (!isSeq(prior) && !desired.length) return;
  const seq = isSeq(prior) ? prior : doc.createNode([]);
  const requested = new Map<unknown, string>(
    desired.map(({ command, permission }) => [command, permission]),
  );
  const matched = new Set<unknown>();
  let unmanagedExceptions = false;
  // Do not reorder retained rules. Only obsolete entries with intact receipts
  // are removed. A native collision is never marked, even if its value matches.
  seq.items = seq.items.filter((item: unknown) => {
    const native = isAlias(item) ? item.resolve(doc) : item;
    if (!isMap(native)) return true;
    const pattern = native.get('command', true);
    const resolved = isAlias(pattern) ? pattern.resolve(doc) : pattern;
    const command = isScalar(resolved) ? resolved.value : undefined;
    const next = requested.get(command);
    const permission = native.get('permission', true);
    if (unchangedOwned(item) && isScalar(permission)) {
      if (next === undefined) return false;
      permission.value = next;
      permission.comment = receipt(String(command), next);
    } else {
      if (
        isScalar(permission) &&
        typeof permission.comment === 'string' &&
        /^ agentsmesh:rovo-command:v1:[0-9a-f]{64}$/.test(permission.comment)
      ) {
        // Edited pattern, decision, or extra fields: ownership has passed to the user.
        permission.comment = null;
      }
      const value = isAlias(permission) ? permission.resolve(doc) : permission;
      const decision = isScalar(value) ? value.value : undefined;
      if (next === undefined && defaultDeny && decision !== 'deny') unmanagedExceptions = true;
      if (next !== undefined && restrictive(decision, next) !== decision) {
        if (
          isAlias(item) ||
          isAlias(permission) ||
          native.anchor ||
          (isScalar(permission) && permission.anchor)
        ) {
          throw new Error(
            'Review the aliased Rovo command rule before changing its permission in .rovodev/config.yml.',
          );
        }
        native.set('permission', next);
      }
    }
    matched.add(command);
    return true;
  });
  if (unmanagedExceptions) {
    logger.warn(
      'Rovo bash.default is deny, but unmanaged command exceptions remain in .rovodev/config.yml. Review them; older projections cannot be distinguished from user rules.',
    );
  }
  for (const entry of desired) {
    if (matched.has(entry.command)) continue;
    const owned = doc.createNode(entry);
    const permission = owned.get('permission', true);
    if (isScalar(permission)) permission.comment = receipt(entry.command, entry.permission);
    seq.items.push(owned);
  }
  if (seq.items.length) doc.setIn(PATH, seq);
  else doc.deleteIn(PATH);
}
