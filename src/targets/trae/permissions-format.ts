/** Canonical permissions ↔ documented TRAE international global.json. */
import { isRecord } from '../../utils/types/guards.js';
import type { Permissions } from '../../core/types.js';

export const TRAE_PROFILE_KEY = 'defaultCustomProfile';

export type TraeApproval = 'allow' | 'ask' | 'deny';
export type TraeList = TraeApproval;
const LIST_ORDER: readonly TraeList[] = ['allow', 'ask', 'deny'];
const READ_WRITE_TOOLS = new Set(['Edit', 'Write']);
type Rules = Record<string, { approval: TraeApproval }>;

export interface TraePermissionProjection {
  readonly filesystem: { readonly readWrite: string[]; readonly readOnly: string[] };
  readonly commandRules: Rules;
  readonly mcpRules: Rules;
}

export interface UnmappedPermissions {
  readonly allow: readonly string[];
  readonly deny: readonly string[];
  readonly ask: readonly string[];
}

function commandRule(pattern: string): string | null {
  const match = /^Bash\(([^\r\n]*)\)$/.exec(pattern.trim());
  if (!match) return null;
  const payload = match[1]!.trim();
  const prefix = payload.endsWith(':*');
  const command = (prefix ? payload.slice(0, -2) : payload).trim();
  // Never synthesize regexes or turn a literal "*" into a broader wildcard.
  if (!command || command.includes('*') || (command.startsWith('r/') && command.endsWith('/')))
    return null;
  return prefix ? command + ' *' : command;
}

function mcpRule(pattern: string): string | null {
  return /^mcp__([\w.-]+__(?:[\w.-]+|\*))$/.exec(pattern.trim())?.[1] ?? null;
}

function filePath(pattern: string): { key: 'readWrite' | 'readOnly'; path: string } | null {
  const match = /^(Read|Edit|Write)\((.*)\)$/s.exec(pattern.trim());
  const path = match?.[2]?.trim();
  if (!match || !path) return null;
  return { key: READ_WRITE_TOOLS.has(match[1]!) ? 'readWrite' : 'readOnly', path };
}

export function mapsToTraeKey(pattern: string, list: TraeList): boolean {
  return (
    commandRule(pattern) !== null ||
    mcpRule(pattern) !== null ||
    (list === 'allow' && filePath(pattern) !== null)
  );
}

export function projectTraePermissions(permissions: Permissions | null): TraePermissionProjection {
  const commands = new Map<string, { approval: TraeApproval }>();
  const mcp = new Map<string, { approval: TraeApproval }>();
  const readWrite: string[] = [];
  const readOnly: string[] = [];
  for (const list of LIST_ORDER) {
    for (const pattern of permissions?.[list] ?? []) {
      const command = commandRule(pattern);
      if (command !== null) {
        commands.set(command, { approval: list });
        continue;
      }
      const serverTool = mcpRule(pattern);
      if (serverTool !== null) {
        mcp.set(serverTool, { approval: list });
        continue;
      }
      const file = list === 'allow' ? filePath(pattern) : null;
      if (file === null) continue;
      const target = file.key === 'readWrite' ? readWrite : readOnly;
      if (!target.includes(file.path)) target.push(file.path);
    }
  }
  return {
    filesystem: { readWrite, readOnly: readOnly.filter((path) => !readWrite.includes(path)) },
    commandRules: Object.fromEntries(commands),
    mcpRules: Object.fromEntries(mcp),
  };
}

export function unmappedPermissionEntries(permissions: Permissions | null): UnmappedPermissions {
  const pick = (list: TraeList): string[] =>
    (permissions?.[list] ?? []).filter((pattern) => !mapsToTraeKey(pattern, list));
  return { allow: pick('allow'), deny: pick('deny'), ask: pick('ask') };
}

export function mappedPermissionEntries(permissions: Permissions | null): UnmappedPermissions {
  const pick = (list: TraeList): string[] =>
    (permissions?.[list] ?? []).filter((pattern) => mapsToTraeKey(pattern, list));
  return { allow: pick('allow'), deny: pick('deny'), ask: pick('ask') };
}

export function approvalOf(value: unknown): TraeApproval | null {
  if (!isRecord(value)) return null;
  const approval = value.approval;
  return approval === 'allow' || approval === 'ask' || approval === 'deny' ? approval : null;
}

/** Read earlier AgentsMesh bucketed rules without activating unrecognized regexes. */
export function legacyFlatEntries(commands: Record<string, unknown>): Array<[string, unknown]> {
  const result: Array<[string, unknown]> = [];
  for (const bucket of ['exact', 'prefix']) {
    const rules = commands[bucket];
    if (!isRecord(rules) || approvalOf(rules) !== null) continue;
    for (const [command, rule] of Object.entries(rules)) {
      const native = commandRule('Bash(' + command + (bucket === 'prefix' ? ':*' : '') + ')');
      if (native === null || approvalOf(rule) === null) continue;
      result.push([native, rule]);
    }
  }
  return result;
}

export function traeToPermissions(root: unknown): Required<Permissions> | null {
  if (!isRecord(root)) return null;
  const lists: Record<TraeList, string[]> = { allow: [], deny: [], ask: [] };
  const profiles = isRecord(root.customProfiles) ? root.customProfiles : {};
  const profile = isRecord(profiles[TRAE_PROFILE_KEY]) ? profiles[TRAE_PROFILE_KEY] : {};
  const approval = isRecord(profile.approval) ? profile.approval : {};
  const commandRules = isRecord(approval.commandRules) ? approval.commandRules : {};
  // Real native flat keys take precedence over older bucketed duplicates.
  const commands = new Map(legacyFlatEntries(commandRules));
  for (const [key, value] of Object.entries(commandRules)) {
    if (approvalOf(value) !== null) commands.set(key, value);
  }
  for (const [key, value] of commands) {
    const approval = approvalOf(value);
    if (!approval || !isRecord(value) || (value.execEnv !== null && value.execEnv !== undefined))
      continue;
    if (key.startsWith('r/') && key.endsWith('/')) continue;
    const prefix = key.endsWith(' *');
    const command = prefix ? key.slice(0, -2) : key;
    const pattern = `Bash(${command}${prefix ? ':*' : ''})`;
    if (commandRule(pattern) === key) lists[approval].push(pattern);
  }
  if (isRecord(approval.mcpRules)) {
    for (const [key, value] of Object.entries(approval.mcpRules)) {
      const decision = approvalOf(value);
      const pattern = `mcp__${key}`;
      if (
        decision &&
        isRecord(value) &&
        (value.execEnv === null || value.execEnv === undefined) &&
        mcpRule(pattern) === key
      ) {
        lists[decision].push(pattern);
      }
    }
  }
  const authorization = isRecord(root.resourceAuthorization) ? root.resourceAuthorization : {};
  const filesystem = isRecord(authorization.filesystem) ? authorization.filesystem : {};
  for (const [mode, tool] of [
    ['readWrite', 'Edit'],
    ['readOnly', 'Read'],
  ]) {
    const paths = filesystem[mode!];
    if (!Array.isArray(paths)) continue;
    for (const path of paths) {
      if (typeof path === 'string' && path.trim()) lists.allow.push(`${tool}(${path})`);
    }
  }
  return LIST_ORDER.every((list) => lists[list].length === 0) ? null : lists;
}
