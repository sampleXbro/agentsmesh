/** Add representable rules to TRAE's co-owned settings, without weakening them. */
import { stringList } from '../import/yaml-import-helpers.js';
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

function parseJsonObject(content: string | null): Json | null {
  if (content === null) return {};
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

function unionPaths(existing: unknown, projected: readonly string[]): string[] {
  return [...new Set([...stringList(existing), ...projected])];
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
