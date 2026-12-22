/** Native Rovo Dev CLI toolPermissions, with escaped shell patterns. */
import { dirname, join } from 'node:path';
import { parse, stringify } from 'yaml';
import { AB_PERMISSIONS } from '../../core/canonical-paths.js';
import type { ImportResult, Permissions } from '../../core/types.js';
import { readFileSafe, mkdirp, writeFileAtomic } from '../../utils/filesystem/fs.js';
import { isRecord } from '../../utils/types/guards.js';
import { bashRegex, coversRule, parseBashRule, patternFromRegex } from './bash-patterns.js';
import { ROVODEV_GLOBAL_CONFIG_FILE, ROVODEV_TARGET } from './constants.js';
import { DECISIONS, isDecision, type Decision } from './decisions.js';
import { canonicalToolName, ROVO_FILE_TOOLS } from './tool-names.js';

const NATIVE_TOOLS = new Set(ROVO_FILE_TOOLS.values());

export function acceptsRovoPermission(pattern: string): boolean {
  return parseBashRule(pattern) !== null || ROVO_FILE_TOOLS.has(pattern.trim());
}

/**
 * Scoped `allow` and `ask` rules that a Bash deny covers. Canonical deny always wins,
 * but in Rovo Dev a command rule overrides `bash.default` and can shadow another rule.
 */
export function blockedRovoRules(permissions: Permissions): string[] {
  const denied = (permissions.deny ?? []).flatMap((pattern) => parseBashRule(pattern) ?? []);
  return [...(permissions.allow ?? []), ...(permissions.ask ?? [])].filter((pattern) => {
    const rule = parseBashRule(pattern);
    return rule !== null && rule.command !== '' && denied.some((deny) => coversRule(deny, rule));
  });
}

export function buildToolPermissions(permissions: Permissions): Record<string, unknown> | null {
  let fallback: Decision | undefined;
  const commands = new Map<string, Decision>();
  const tools = new Map<string, Decision>();
  const blocked = new Set(blockedRovoRules(permissions));
  // Strictest list last, so it wins when a rule is listed twice.
  for (const decision of DECISIONS) {
    for (const pattern of permissions[decision] ?? []) {
      const tool = ROVO_FILE_TOOLS.get(pattern.trim());
      if (tool) tools.set(tool, decision);
      const rule = parseBashRule(pattern);
      if (rule === null || (decision !== 'deny' && blocked.has(pattern))) continue;
      if (rule.command === '') fallback = decision;
      else commands.set(bashRegex(rule), decision);
    }
  }
  if (!tools.size && !commands.size && !fallback) return null;
  return {
    ...(tools.size > 0 && { tools: Object.fromEntries(tools) }),
    ...((commands.size || fallback) && {
      bash: {
        ...(fallback && { default: fallback }),
        ...(commands.size > 0 && {
          commands: [...commands]
            .sort((a, b) => DECISIONS.indexOf(b[1]) - DECISIONS.indexOf(a[1]))
            .map(([command, permission]) => ({ command, permission })),
        }),
      },
    }),
  };
}

export function parseRovoPermissions(raw: unknown): Permissions | null {
  if (!isRecord(raw)) return null;
  const permissions: Required<Permissions> = { allow: [], ask: [], deny: [] };
  if (isRecord(raw.tools)) {
    for (const [tool, permission] of Object.entries(raw.tools)) {
      if (!NATIVE_TOOLS.has(tool) || !isDecision(permission)) continue;
      permissions[permission].push(canonicalToolName(tool));
    }
  }
  if (isRecord(raw.bash)) {
    if (isDecision(raw.bash.default)) permissions[raw.bash.default].push('Bash');
    if (Array.isArray(raw.bash.commands)) {
      for (const definition of raw.bash.commands) {
        if (
          !isRecord(definition) ||
          typeof definition.command !== 'string' ||
          !isDecision(definition.permission)
        )
          continue;
        const translated = patternFromRegex(definition.command);
        if (translated) permissions[definition.permission].push(translated);
      }
    }
  }
  return DECISIONS.some((key) => permissions[key].length) ? permissions : null;
}

export async function importRovoPermissions(root: string, results: ImportResult[]): Promise<void> {
  const fromPath = join(root, ROVODEV_GLOBAL_CONFIG_FILE);
  const content = await readFileSafe(fromPath);
  if (!content) return;
  let parsed: unknown;
  try {
    parsed = parse(content);
  } catch {
    return;
  }
  const permissions = isRecord(parsed) ? parseRovoPermissions(parsed.toolPermissions) : null;
  if (!permissions) return;
  const dest = join(root, AB_PERMISSIONS);
  let existing: unknown;
  const before = await readFileSafe(dest);
  if (before) {
    try {
      existing = parse(before);
    } catch {
      return;
    }
  }
  const combined = isRecord(existing) ? { ...existing } : {};
  // Don't remove existing canonical policies this adapter cannot represent,
  // and do not replace a more restrictive canonical decision.
  const decisions = new Map<string, Decision>();
  for (const list of DECISIONS) {
    const current = combined[list];
    if (Array.isArray(current)) {
      for (const item of current) if (typeof item === 'string') decisions.set(item, list);
    }
    for (const item of permissions[list] ?? []) decisions.set(item, list);
  }
  for (const list of DECISIONS) {
    combined[list] = [...decisions]
      .filter(([, decision]) => list === decision)
      .map(([pattern]) => pattern);
  }
  await mkdirp(dirname(dest));
  await writeFileAtomic(dest, stringify(combined));
  results.push({
    fromTool: ROVODEV_TARGET,
    fromPath,
    toPath: AB_PERMISSIONS,
    feature: 'permissions',
  });
}
