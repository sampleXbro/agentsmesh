/** Deep Agents Code Hooks v2 JSON. Legacy dotted-event lists are import-only. */
import { createHash } from 'node:crypto';
import type { HookEntry, Hooks } from '../../core/hook-types.js';
import { getHookCommand } from '../../core/hook-command.js';
import { AB_HOOKS } from '../../core/canonical-paths.js';
import type { CanonicalFiles, GenerateResult, ImportResult } from '../../core/types.js';
import { dirname, join } from 'node:path';
import { stringify as yamlStringify } from 'yaml';
import { mkdirp, readFileSafe, writeFileAtomic } from '../../utils/filesystem/fs.js';
import { computeStatus } from '../../core/generate/feature-loop.js';
import { deepagentsHooksToCanonical } from './hooks-format.js';
import { DEEPAGENTS_CLI_GLOBAL_HOOKS_FILE, DEEPAGENTS_CLI_TARGET } from './constants.js';

const FILE = DEEPAGENTS_CLI_GLOBAL_HOOKS_FILE; // same path relative to workspace or home
const OWNERSHIP = 'x-agentsmesh-managed-hooks';

const EVENTS = new Set([
  'SessionStart',
  'UserPromptSubmit',
  'SessionEnd',
  'PermissionRequest',
  'Notification',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'PreCompact',
  'Stop',
  'SubagentStart',
  'SubagentStop',
]);
const NO_MATCHER = new Set(['UserPromptSubmit', 'Stop']);

type Json = Record<string, unknown>;
type Group = {
  matcher?: string;
  hooks: [{ type: 'command'; command: string; timeout?: number }];
};
type Groups = Record<string, Group[]>;

function object(value: unknown): Json | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Json)
    : null;
}

function readObject(raw: string): Json | null {
  try {
    return object(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function acceptsDeepagentsHook(event: string, entry: HookEntry): boolean {
  return (
    EVENTS.has(event) &&
    !!entry &&
    entry.type !== 'prompt' &&
    getHookCommand(entry).length > 0 &&
    typeof entry.matcher === 'string' &&
    (!NO_MATCHER.has(event) || entry.matcher === '' || entry.matcher === '*')
  );
}

export function toDeepagentsNativeGroups(hooks: Hooks): Groups {
  const groups: Groups = {};
  for (const [event, entries] of Object.entries(hooks)) {
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      if (!acceptsDeepagentsHook(event, entry)) continue;
      const handler: Group['hooks'][0] = { type: 'command', command: entry.command };
      if (
        typeof entry.timeout === 'number' &&
        entry.timeout > 0 &&
        Number.isFinite(entry.timeout)
      ) {
        handler.timeout = entry.timeout;
      }
      (groups[event] ??= []).push({
        ...(entry.matcher && entry.matcher !== '*' ? { matcher: entry.matcher } : {}),
        hooks: [handler],
      });
    }
  }
  return groups;
}

export function importDeepagentsNativeGroups(raw: unknown): Hooks {
  const result: Hooks = {};
  for (const [event, groups] of Object.entries(object(raw) ?? {})) {
    if (!EVENTS.has(event) || !Array.isArray(groups)) continue;
    for (const group of groups) {
      const row = object(group);
      if (!row || !Array.isArray(row.hooks)) continue;
      const matcher = row.matcher ?? '*';
      if (typeof matcher !== 'string') continue;
      for (const hook of row.hooks) {
        const action = object(hook);
        if (!action || action.type !== 'command' || typeof action.command !== 'string') continue;
        // An argv handler or a native fail-closed option is not a canonical
        // shell hook. Rewriting either would change execution or approvals.
        if (
          (action.argv !== null && action.argv !== undefined) ||
          action.onError === 'deny' ||
          action.async === true
        )
          continue;
        const entry: HookEntry = { matcher, command: action.command, type: 'command' };
        if (typeof action.timeout === 'number' && action.timeout > 0)
          entry.timeout = action.timeout;
        if (acceptsDeepagentsHook(event, entry)) (result[event] ??= []).push(entry);
      }
    }
  }
  return result;
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(stableJson).join(',') + ']';
  const record = object(value);
  if (!record) return JSON.stringify(value);
  return (
    '{' +
    Object.keys(record)
      .sort()
      .map((key) => JSON.stringify(key) + ':' + stableJson(record[key]))
      .join(',') +
    '}'
  );
}

function checksum(value: unknown): string {
  return createHash('sha256').update(stableJson(value)).digest('hex');
}

/**
 * Track only groups actually appended by AgentsMesh. An identical user-defined
 * group isn't appended or claimed. A hand-edited group no longer matches the
 * generated checksum and is left intact.
 */
function mergedNativeConfig(base: Json, generated: Groups): Json {
  const previous = object(base[OWNERSHIP]) ?? {};
  const oldGroups = object(base.hooks) ?? {};
  const nextGroups: Json = { ...oldGroups };
  const tracked: Record<string, string[]> = {};
  for (const event of new Set([...Object.keys(generated), ...Object.keys(previous)])) {
    if (!EVENTS.has(event)) continue;
    const former = previous[event];
    const owned = Array.isArray(former) ? [...former] : [];
    const old = oldGroups[event];
    if (old !== undefined && !Array.isArray(old)) continue;
    const keep = (old ?? []).filter((group: unknown) => {
      const index = owned.indexOf(checksum(group));
      if (index < 0) return true;
      owned.splice(index, 1);
      return false;
    });
    const fingerprints = new Set(keep.map(checksum));
    for (const group of generated[event] ?? []) {
      const hash = checksum(group);
      if (fingerprints.has(hash)) continue;
      keep.push(group);
      fingerprints.add(hash);
      (tracked[event] ??= []).push(hash);
    }
    if (keep.length) nextGroups[event] = keep;
    else delete nextGroups[event];
  }
  const result: Json = { ...base, hooks: nextGroups };
  if (Object.keys(tracked).length) result[OWNERSHIP] = tracked;
  else delete result[OWNERSHIP];
  return result;
}

export async function generateDeepagentsNativeHooks(
  canonical: CanonicalFiles,
  projectRoot: string,
  enabledFeatures: ReadonlySet<string>,
): Promise<GenerateResult[]> {
  const generated = enabledFeatures.has('hooks')
    ? toDeepagentsNativeGroups(canonical.hooks ?? {})
    : {};
  const existing = await readFileSafe(join(projectRoot, FILE));
  const parsed = existing === null ? {} : readObject(existing);
  if (Object.keys(generated).length === 0 && !object(parsed?.[OWNERSHIP])) return [];
  // Deep Agents still runs the legacy document and reconstructs its stdin and
  // events. A blind format rewrite switches those semantics; keep it intact.
  if (!parsed || (parsed.hooks !== undefined && !object(parsed.hooks))) {
    return [
      {
        target: DEEPAGENTS_CLI_TARGET,
        path: FILE,
        content: existing ?? '',
        status: 'skipped',
        skipReason:
          'Deep Agents hook file is legacy or invalid. Migrate it to Hooks v2 before generating native hooks.',
      },
    ];
  }
  const content = JSON.stringify(mergedNativeConfig(parsed, generated), null, 2);
  return [
    {
      target: DEEPAGENTS_CLI_TARGET,
      path: FILE,
      content,
      currentContent: existing ?? undefined,
      status: computeStatus(existing, content),
    },
  ];
}

export async function importDeepagentsNativeHooks(
  projectRoot: string,
  results: ImportResult[],
): Promise<void> {
  const fromPath = join(projectRoot, FILE);
  const content = await readFileSafe(fromPath);
  if (!content) return;
  const raw = readObject(content)?.hooks;
  const hooks = Array.isArray(raw)
    ? deepagentsHooksToCanonical(raw)
    : importDeepagentsNativeGroups(raw);
  if (Object.keys(hooks).length === 0) return;
  const destination = join(projectRoot, AB_HOOKS);
  await mkdirp(dirname(destination));
  await writeFileAtomic(destination, yamlStringify(hooks));
  results.push({
    fromTool: DEEPAGENTS_CLI_TARGET,
    fromPath,
    toPath: AB_HOOKS,
    feature: 'hooks',
  });
}
