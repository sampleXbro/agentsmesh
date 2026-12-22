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

import { isMap, parse as yamlParse, stringify as yamlStringify } from 'yaml';
import type { CanonicalFiles } from '../../core/types.js';
import { isRecord } from '../../utils/types/guards.js';
import { mergeBashCommands } from './command-ownership.js';
import {
  BASH_PATH,
  parseRovoConfig,
  TOOLS_PATH,
  valueAt,
  type RovoConfig,
} from './config-document.js';
import { ROVODEV_GLOBAL_CONFIG_FILE } from './constants.js';
import { reconcileDecisions } from './decision-ownership.js';
import { isDecision, type Decision } from './decisions.js';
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

/** The decisions agentsmesh writes under one section, by key. */
function decisionsIn(section: unknown, keep: (key: string) => boolean): Map<string, string> {
  const entries = isRecord(section) ? Object.entries(section) : [];
  return new Map(
    entries.filter((entry): entry is [string, Decision] => keep(entry[0]) && isDecision(entry[1])),
  );
}

/** Drop the sections that became empty because agentsmesh took its values back. */
function removeEmptied({ doc, values }: RovoConfig): void {
  for (const path of [TOOLS_PATH, BASH_PATH, ['toolPermissions']]) {
    const node = doc.getIn(path, true);
    const before = valueAt(values, path);
    if (!isMap(node) || node.items.length > 0) continue;
    if (isRecord(before) && Object.keys(before).length > 0) doc.deleteIn(path);
  }
}

function mergeToolPermissions(config: RovoConfig, incoming: Record<string, unknown>): void {
  const bash = isRecord(incoming.bash) ? incoming.bash : {};
  const tools = decisionsIn(incoming.tools, () => true);
  const fallback = decisionsIn(bash, (key) => key === 'default');
  reconcileDecisions(config, TOOLS_PATH, 'tool', tools);
  reconcileDecisions(config, BASH_PATH, 'default', fallback);
  const effective = valueAt(config.doc.toJS(), [...BASH_PATH, 'default']);
  mergeBashCommands(config, bash.commands, effective === 'deny');
  removeEmptied(config);
}

/** A file that cannot be edited safely comes back as it is; `settings-cleanup.ts` reports it. */
export function mergeRovodevConfig(existing: string | null, newContent: string): string {
  const incoming: unknown = yamlParse(newContent);
  if (!isRecord(incoming)) return existing ?? newContent;
  const fresh = existing === null || existing.trim() === '';
  if (fresh && !isRecord(incoming.toolPermissions)) return newContent;
  const config = parseRovoConfig(fresh ? '' : existing);
  if (config === null) return existing ?? newContent;
  if (incoming.eventHooks !== undefined) {
    config.doc.set('eventHooks', config.doc.createNode(incoming.eventHooks));
  }
  if (isRecord(incoming.toolPermissions)) mergeToolPermissions(config, incoming.toolPermissions);
  return config.doc.toString();
}
