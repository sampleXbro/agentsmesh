/** `bash.commands`: an ordered rule list shared with the user. */

import { isAlias, isMap, isScalar, isSeq, YAMLSeq, type Document } from 'yaml';
import { LeaveFileAloneError } from '../../core/generate/left-alone.js';
import { isRecord } from '../../utils/types/guards.js';
import { logger } from '../../utils/output/logger.js';
import { BASH_PATH, ensureMap, valueAt, type RovoConfig } from './config-document.js';
import { isStricter } from './decisions.js';
import { dropReceipt, isOwnedDecision, writeOwnedDecision } from './receipts.js';

const PATH = [...BASH_PATH, 'commands'];

interface CommandRule {
  readonly command: string;
  readonly permission: string;
}

function isCommandRule(entry: unknown): entry is CommandRule {
  return (
    isRecord(entry) && typeof entry.command === 'string' && typeof entry.permission === 'string'
  );
}

function resolve(doc: Document, node: unknown): unknown {
  return isAlias(node) ? node.resolve(doc) : node;
}

/** What an entry says, seen through aliases. */
function readRule(doc: Document, item: unknown): { command: unknown; permission: unknown } {
  const map = resolve(doc, item);
  const field = (key: string): unknown => {
    const node = isMap(map) ? resolve(doc, map.get(key, true)) : undefined;
    return isScalar(node) ? node.value : undefined;
  };
  return { command: field('command'), permission: field('permission') };
}

/** The entry is still exactly what agentsmesh wrote, with nothing added. */
function isOwnedRule(item: unknown): boolean {
  if (!isMap(item) || item.items.length !== 2 || item.anchor || item.comment || item.commentBefore)
    return false;
  const command = item.get('command', true);
  return (
    isScalar(command) &&
    typeof command.value === 'string' &&
    !command.anchor &&
    !command.comment &&
    !command.commentBefore &&
    isOwnedDecision(item.get('permission', true), 'command', command.value)
  );
}

function tightenUserRule(doc: Document, item: unknown, next: string): void {
  if (!isStricter(next, readRule(doc, item).permission)) return;
  const permission = isMap(item) ? item.get('permission', true) : undefined;
  if (
    !isMap(item) ||
    item.anchor ||
    isAlias(permission) ||
    (isScalar(permission) && permission.anchor)
  )
    throw new LeaveFileAloneError(
      'Review the aliased Rovo command rule before changing its permission in .rovodev/config.yml.',
    );
  item.set('permission', next);
}

function writeOwnedRule(item: unknown, { command, permission }: CommandRule): void {
  const decision = isMap(item) ? item.get('permission', true) : undefined;
  if (isScalar(decision)) writeOwnedDecision(decision, 'command', command, permission);
}

/** The list to edit, or a new one when the file has none. */
function openCommands({ doc, values }: RovoConfig): YAMLSeq {
  const node = doc.getIn(PATH, true);
  if (isSeq(node)) return node;
  const current = valueAt(values, PATH) ?? undefined;
  if (current === undefined) return new YAMLSeq(doc.schema);
  const inherited = node === undefined ? doc.createNode(current) : undefined;
  if (isSeq(inherited)) return inherited;
  // Never turn an alias or an unknown structure into an empty list.
  throw new LeaveFileAloneError(
    'Cannot safely reconcile non-list Rovo bash.commands; review .rovodev/config.yml.',
  );
}

/**
 * Put a rule where no looser rule stands before it. Rovo Dev does not document which
 * of two matching rules wins, so a deny must not depend on it. User entries never move.
 */
function placeRule(doc: Document, list: YAMLSeq, rule: CommandRule): void {
  const looser = list.items.findIndex((item) =>
    isStricter(rule.permission, readRule(doc, item).permission),
  );
  const limit = looser === -1 ? list.items.length : looser;
  const isSame = (item: unknown): boolean => readRule(doc, item).command === rule.command;
  const own = list.items.findIndex((item) => isOwnedRule(item) && isSame(item));
  const userIsStricter = list.items.some(
    (item) => isSame(item) && isStricter(readRule(doc, item).permission, rule.permission),
  );
  if (userIsStricter) {
    if (own !== -1) list.items.splice(own, 1);
    return;
  }
  if (list.items.slice(0, limit).some(isSame)) return;
  const [item] = own === -1 ? [doc.createNode(rule)] : list.items.splice(own, 1);
  writeOwnedRule(item, rule);
  list.items.splice(limit, 0, item);
}

export function mergeBashCommands(
  config: RovoConfig,
  incoming: unknown,
  defaultDeny: boolean,
): void {
  const { doc } = config;
  const desired = (Array.isArray(incoming) ? incoming : []).filter(isCommandRule);
  if (desired.length === 0 && !defaultDeny && !isSeq(doc.getIn(PATH, true))) return;
  const list = openCommands(config);
  const before = list.items.length;
  const requested = new Map(desired.map(({ command, permission }) => [command, permission]));
  let unmanagedExceptions = false;
  list.items = list.items.filter((item: unknown) => {
    const { command, permission } = readRule(doc, item);
    const next = typeof command === 'string' ? requested.get(command) : undefined;
    if (isOwnedRule(item)) {
      if (next === undefined) return false;
      writeOwnedRule(item, { command: String(command), permission: next });
      return true;
    }
    if (isMap(item)) dropReceipt(item.get('permission', true));
    if (next !== undefined) tightenUserRule(doc, item, next);
    else if (defaultDeny && isMap(resolve(doc, item)) && permission !== 'deny') {
      unmanagedExceptions = true;
    }
    return true;
  });
  if (unmanagedExceptions) {
    logger.warn(
      'Rovo bash.default is deny, but unmanaged command exceptions remain in .rovodev/config.yml. Review them; older projections cannot be distinguished from user rules.',
    );
  }
  for (const rule of desired) placeRule(doc, list, rule);
  if (list.items.length === 0) {
    if (before > 0) doc.deleteIn(PATH);
  } else if (desired.length > 0) {
    ensureMap(config, BASH_PATH);
    doc.setIn(PATH, list);
  }
}
