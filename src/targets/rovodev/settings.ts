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
import { stringify as yamlStringify, parse as yamlParse } from 'yaml';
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
  if (isRecord(old.bash) && isRecord(incoming.bash)) {
    const previous = old.bash;
    const overlay = incoming.bash;
    const bash = { ...previous, ...overlay };
    if (previous.default !== undefined) {
      bash.default = preferRestrictive(previous.default, overlay.default);
    }
    if (Array.isArray(previous.commands) && Array.isArray(overlay.commands)) {
      const current: unknown[] = [...previous.commands];
      for (const entry of overlay.commands) {
        if (!isRecord(entry) || typeof entry.command !== 'string') continue;
        const index = current.findIndex(
          (value) => isRecord(value) && value.command === entry.command,
        );
        if (index < 0) current.push(entry);
        else {
          const value = current[index] as Record<string, unknown>;
          current[index] = {
            ...value,
            permission: preferRestrictive(value.permission, entry.permission),
          };
        }
      }
      bash.commands = current;
    }
    combined.bash = bash;
  }
  return combined;
}

export function mergeRovodevConfig(existing: string | null, newContent: string): string {
  if (existing === null || existing.trim() === '') return newContent;
  let base: unknown;
  let incoming: unknown;
  try {
    base = yamlParse(existing);
    incoming = yamlParse(newContent);
  } catch {
    return existing;
  }
  if (!isRecord(base) || !isRecord(incoming)) return existing;
  if (incoming.eventHooks !== undefined) base.eventHooks = incoming.eventHooks;
  if (isRecord(incoming.toolPermissions)) {
    base.toolPermissions = overlayPermissions(
      isRecord(base.toolPermissions) ? base.toolPermissions : {},
      incoming.toolPermissions,
    );
  }
  return yamlStringify(base);
}
