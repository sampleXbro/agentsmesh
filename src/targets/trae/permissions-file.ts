/** Add representable rules to TRAE's co-owned settings, without weakening them. */
import type { Permissions } from '../../core/types.js';
import { isRecord } from '../../utils/types/guards.js';
import {
  approvalOf,
  legacyFlatEntries,
  projectTraePermissions,
  TRAE_PROFILE_KEY,
} from './permissions-format.js';

type Json = Record<string, unknown>;
const RANK = { allow: 0, ask: 1, deny: 2 };

const FILE = 'TRAE ~/.trae/permission/global.json';
const NOT_WRITTEN = 'so canonical permissions are not written. Fix it, then generate again.';

/** A missing or blank file reads as an empty object; null means it cannot be used. */
function parseJsonObject(content: string | null): Json | null {
  if (!content?.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(content);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function branch(parent: Json, key: string): Json {
  const value = parent[key];
  return isRecord(value) ? { ...value } : {};
}

function unionPaths(existing: unknown, projected: readonly string[]): unknown[] {
  return [...new Set<unknown>([...(Array.isArray(existing) ? existing : []), ...projected])];
}

/** Where the rules go: objects all the way, but a list for the two path keys. */
function neededKeys(permissions: Permissions | null): string[][] {
  const { filesystem, commandRules, mcpRules } = projectTraePermissions(permissions);
  const rules = Object.entries({ commandRules, mcpRules })
    .filter(([, named]) => Object.keys(named).length > 0)
    .map(([key]) => ['customProfiles', TRAE_PROFILE_KEY, 'approval', key]);
  const paths = Object.entries(filesystem)
    .filter(([, list]) => list.length > 0)
    .map(([key]) => ['resourceAuthorization', 'filesystem', key]);
  return [...rules, ...paths];
}

/** The first key on the way that already holds a value of another kind. */
function wrongKey(root: Json, [key, ...rest]: readonly string[]): string | undefined {
  const value = key === undefined ? undefined : root[key];
  if (value === undefined || value === null) return undefined;
  if (key === 'readWrite' || key === 'readOnly') return Array.isArray(value) ? undefined : key;
  return isRecord(value) ? wrongKey(value, rest) : key;
}

/** Why the file cannot take the canonical rules; null when it can, or when it needs none. */
export function blockedReason(
  permissions: Permissions | null,
  existingContent: string | null,
): string | null {
  const needed = neededKeys(permissions);
  if (needed.length === 0) return null;
  const root = parseJsonObject(existingContent);
  if (!root) return `${FILE} is not valid JSON, ${NOT_WRITTEN}`;
  const key = needed.map((path) => wrongKey(root, path)).find((wrong) => wrong !== undefined);
  return key === undefined
    ? null
    : `${FILE} has a ${key} value agentsmesh cannot add rules to, ${NOT_WRITTEN}`;
}

function mergeNamedRules(existing: Json, projected: Json): Json {
  const result = new Map(Object.entries(existing));
  for (const [pattern, rule] of Object.entries(projected)) {
    const old = result.get(pattern);
    const previousApproval = approvalOf(old);
    const nextApproval = approvalOf(rule);
    if (
      previousApproval !== null &&
      nextApproval !== null &&
      RANK[previousApproval] > RANK[nextApproval]
    )
      continue;
    result.set(pattern, isRecord(old) ? { ...old, ...(rule as Json) } : rule);
  }
  return Object.fromEntries(result);
}

export function serializeTraePermissions(
  permissions: Permissions | null,
  existingContent: string | null,
): string | null {
  if (permissions === null) return null;
  const { filesystem, commandRules, mcpRules } = projectTraePermissions(permissions);
  const hasCommands = Object.keys(commandRules).length > 0;
  const hasMcp = Object.keys(mcpRules).length > 0;
  const hasPaths = filesystem.readWrite.length > 0 || filesystem.readOnly.length > 0;
  if (!hasCommands && !hasMcp && !hasPaths) return null;
  const root = parseJsonObject(existingContent);
  if (!root) return null;

  if (hasCommands || hasMcp) {
    const profiles = branch(root, 'customProfiles');
    const profile = branch(profiles, TRAE_PROFILE_KEY);
    const approval = branch(profile, 'approval');
    if (hasCommands) {
      const existing = branch(approval, 'commandRules');
      // Old AgentsMesh grouped keys were invalid on modern TRAE. Read them for
      // migration, but don't activate dormant hooks/commands that canonical
      // did not name. Keep the old data for explicit review or import.
      const legacy = new Map(legacyFlatEntries(existing));
      const requested = Object.fromEntries(
        Object.entries(commandRules).map(([pattern, rule]) => {
          const previous = legacy.get(pattern);
          return [pattern, mergeNamedRules({ [pattern]: previous }, { [pattern]: rule })[pattern]];
        }),
      );
      approval.commandRules = mergeNamedRules(existing, requested);
    }
    if (hasMcp) approval.mcpRules = mergeNamedRules(branch(approval, 'mcpRules'), mcpRules);
    profile.approval = approval;
    profiles[TRAE_PROFILE_KEY] = profile;
    root.customProfiles = profiles;
  }
  if (hasPaths) {
    const authorization = branch(root, 'resourceAuthorization');
    const grants = branch(authorization, 'filesystem');
    if (filesystem.readWrite.length)
      grants.readWrite = unionPaths(grants.readWrite, filesystem.readWrite);
    if (filesystem.readOnly.length)
      grants.readOnly = unionPaths(grants.readOnly, filesystem.readOnly);
    authorization.filesystem = grants;
    root.resourceAuthorization = authorization;
  }
  return JSON.stringify(root, null, 2) + '\n';
}
