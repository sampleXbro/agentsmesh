/**
 * Rovo Dev global settings helpers.
 *
 * Builds and merges `~/.rovodev/config.yml` which holds both
 * `eventHooks` and `toolPermissions` for global scope.
 *
 * Real `toolPermissions` schema (per
 * https://support.atlassian.com/rovo/docs/manage-rovo-dev-cli-settings/):
 *   toolPermissions:
 *     tools:
 *       <toolName>: allow|ask|deny
 *     bash:
 *       default: allow|ask|deny
 *       commands: [{ command: <pattern>, permission: allow|ask|deny }]
 */

import type { CanonicalFiles } from '../../core/types.js';
import { isRecord } from '../../utils/types/guards.js';
import {
  Document,
  isMap,
  parseDocument,
  stringify as yamlStringify,
  parse as yamlParse,
} from 'yaml';
import { isDeepStrictEqual } from 'node:util';
import { mergeBashCommands } from './command-ownership.js';
import { ROVODEV_GLOBAL_CONFIG_FILE } from './constants.js';
import { buildToolPermissions } from './permissions.js';

type SettingsOutput = readonly { readonly path: string; readonly content: string }[];

export function buildRovodevConfig(
  canonical: CanonicalFiles,
  enabledFeatures: ReadonlySet<string>,
): SettingsOutput {
  const config: Record<string, unknown> = {};

  if (enabledFeatures.has('hooks') && canonical.hooks) {
    const hasEntries = Object.values(canonical.hooks).some(
      (entries) => Array.isArray(entries) && entries.length > 0,
    );
    if (hasEntries) {
      config.eventHooks = canonical.hooks;
    }
  }

  if (enabledFeatures.has('permissions') && canonical.permissions) {
    const toolPermissions = buildToolPermissions(canonical.permissions);
    if (toolPermissions) config.toolPermissions = toolPermissions;
  }

  if (Object.keys(config).length === 0) return [];
  return [{ path: ROVODEV_GLOBAL_CONFIG_FILE, content: yamlStringify(config) }];
}

const RANK = new Map([
  ['allow', 0],
  ['ask', 1],
  ['deny', 2],
]);

function preferRestrictive(current: unknown, next: unknown): unknown {
  const prior = typeof current === 'string' ? RANK.get(current) : undefined;
  const incoming = typeof next === 'string' ? RANK.get(next) : undefined;
  if (prior === undefined) return next;
  return incoming !== undefined && incoming > prior ? next : current;
}

function overlayPermissions(
  old: Record<string, unknown>,
  incoming: Record<string, unknown>,
): Record<string, unknown> {
  const combined = { ...old, ...incoming };
  if (isRecord(old.tools) && isRecord(incoming.tools)) {
    const tools = new Map(Object.entries(old.tools));
    for (const [tool, permission] of Object.entries(incoming.tools)) {
      tools.set(tool, preferRestrictive(tools.get(tool), permission));
    }
    combined.tools = Object.fromEntries(tools);
  }
  if (isRecord(incoming.bash)) {
    const previous = isRecord(old.bash) ? old.bash : {};
    const overlay = incoming.bash;
    const bash = { ...previous, ...overlay };
    if (previous.default !== undefined) {
      bash.default = preferRestrictive(previous.default, overlay.default);
    }
    // The list is reconciled on the YAML document so ownership is per entry.
    if (previous.commands === undefined) delete bash.commands;
    else bash.commands = previous.commands;
    combined.bash = bash;
  }
  return combined;
}

// Update changed keys in place, retaining YAML nodes and comments on native rules.
function setChanged(doc: Document, path: string[], old: unknown, next: unknown): void {
  if (isDeepStrictEqual(old, next)) return;
  if (isRecord(old) && isRecord(next) && isMap(doc.getIn(path, true))) {
    for (const [key, value] of Object.entries(next)) {
      setChanged(doc, [...path, key], old[key], value);
    }
  } else {
    doc.setIn(path, doc.createNode(next));
  }
}

export function mergeRovodevConfig(existing: string | null, newContent: string): string {
  const fresh = existing === null || existing.trim() === '';
  const fallback = fresh ? newContent : existing;
  const doc = fresh ? new Document({}) : parseDocument(existing);
  if (doc.errors.length || !isMap(doc.contents)) return fallback;
  let base: unknown;
  let incoming: unknown;
  try {
    base = doc.toJS();
    incoming = yamlParse(newContent);
  } catch {
    return fallback;
  }
  if (!isRecord(base) || !isRecord(incoming)) return fallback;
  const desiredBash = isRecord(incoming.toolPermissions)
    ? incoming.toolPermissions.bash
    : undefined;
  if (
    fresh &&
    !(isRecord(desiredBash) && Array.isArray(desiredBash.commands) && desiredBash.commands.length)
  ) {
    return newContent;
  }
  if (incoming.eventHooks !== undefined) doc.set('eventHooks', doc.createNode(incoming.eventHooks));
  if (isRecord(incoming.toolPermissions)) {
    const combined = overlayPermissions(
      isRecord(base.toolPermissions) ? base.toolPermissions : {},
      incoming.toolPermissions,
    );
    setChanged(doc, ['toolPermissions'], base.toolPermissions, combined);
    mergeBashCommands(
      doc,
      isRecord(desiredBash) ? desiredBash.commands : undefined,
      isRecord(combined.bash) && combined.bash.default === 'deny',
      preferRestrictive,
    );
  }
  return doc.toString();
}
