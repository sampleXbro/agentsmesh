/** Edits to a JSONC config of the OpenCode family (OpenCode, Kilo Code) that keep its comments. */

import { revokedEntries } from '../../core/generate/keyed-entry-ownership.js';
import { notAnObject } from '../../core/generate/left-alone.js';
import type { JsoncDraft } from '../../utils/text/jsonc-draft.js';
import { isRecord } from '../../utils/types/guards.js';
import { hasV2McpBlock } from './config-format.js';

type Entries = Record<string, unknown>;

/** `null` counts as empty; any other value of the user cannot take servers. */
export function assertMcpMap(path: string, current: unknown, generated: Entries | undefined): void {
  if ((current ?? null) === null || isRecord(current)) return;
  if (Object.keys(generated ?? {}).length > 0) throw notAnObject(path, 'mcp');
}

/** A server may be named `constructor`; that must not find `Object.prototype`. */
function ownValue(entries: Entries, name: string): unknown {
  return Object.hasOwn(entries, name) ? entries[name] : undefined;
}

/**
 * Fold generated servers into `mcp`. Of a server the user already has, only
 * `fields` change, so `enabled: false`, `timeout` and the like stay.
 */
export function overlayMcp(
  draft: JsoncDraft,
  current: unknown,
  generated: Entries,
  fields: readonly string[],
  previouslyOwned: readonly string[] | undefined,
): void {
  if (current === null) {
    draft.set(['mcp'], generated, current);
    return;
  }
  const v2 = hasV2McpBlock(current);
  const servers = v2 ? current.servers : isRecord(current) ? current : {};
  const at = v2 ? ['mcp', 'servers'] : ['mcp'];
  for (const name of revokedEntries(servers, generated, previouslyOwned)) {
    draft.set([...at, name], undefined, servers[name]);
  }
  for (const [name, server] of Object.entries(generated)) {
    if (!isRecord(server)) continue;
    const before = ownValue(servers, name);
    if (!isRecord(before)) {
      draft.set([...at, name], server, before);
      continue;
    }
    for (const field of fields) draft.set([...at, name, field], server[field], before[field]);
    const isNewRecipient = before.type !== server.type || before.url !== server.url;
    // Never carry old OAuth credentials to a different endpoint.
    if ('oauth' in before && before.oauth !== false && isNewRecipient) {
      draft.set([...at, name, 'oauth'], undefined, before.oauth);
    }
  }
}

/** True when `pattern` is a wildcard key that also matches `tool`. */
function covers(pattern: string, tool: string): boolean {
  if (pattern === tool || !pattern.includes('*')) return false;
  const parts = pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${parts.join('.*')}$`, 's').test(tool);
}

function behindWildcards(order: readonly string[], tool: string): number {
  return order.reduce((after, other, index) => (covers(other, tool) ? index + 1 : after), 0);
}

/**
 * Fold generated tool rules into `permission`, one tool at a time. A generated rule
 * always ends up behind the wildcards that match it, or it would never apply.
 */
export function overlayPermission(
  draft: JsoncDraft,
  existing: unknown,
  generated: Entries,
  previouslyOwned: readonly string[] | undefined,
): void {
  if (existing !== undefined && !isRecord(existing)) {
    if (Object.keys(generated).length === 0) return;
    // A bare action is the rule for `*`; keep it as the fallback.
    const fallback = typeof existing === 'string' ? { '*': existing } : {};
    draft.set(['permission'], { ...fallback, ...generated }, existing);
    return;
  }
  const current = existing ?? {};
  const revoked = revokedEntries(current, generated, previouslyOwned);
  for (const tool of revoked) draft.set(['permission', tool], undefined, current[tool]);
  const order = Object.keys(current).filter((tool) => !revoked.includes(tool));
  for (const [tool, setting] of Object.entries(generated)) {
    const at = order.indexOf(tool);
    if (at !== -1 && at >= behindWildcards(order, tool)) {
      draft.set(['permission', tool], setting, ownValue(current, tool));
      continue;
    }
    if (at !== -1) {
      draft.set(['permission', tool], undefined, current[tool]);
      order.splice(at, 1);
    }
    // A new wildcard goes in front, so it cannot override a more specific rule.
    const index = tool.includes('*') ? behindWildcards(order, tool) : order.length;
    draft.set(['permission', tool], setting, undefined, index);
    order.splice(index, 0, tool);
  }
}

/** Add the generated globs that `instructions` does not list yet. */
export function overlayInstructions(
  draft: JsoncDraft,
  current: unknown,
  generated: readonly string[],
): void {
  if (current === undefined) {
    draft.set(['instructions'], generated, undefined);
    return;
  }
  if (!Array.isArray(current)) return;
  const known = new Set<unknown>(current);
  for (const instruction of generated) {
    if (known.has(instruction)) continue;
    // Append instead of rewriting the array so inline notes survive.
    draft.set(['instructions', -1], instruction, undefined);
    known.add(instruction);
  }
}
