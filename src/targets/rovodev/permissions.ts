/** Native Rovo Dev CLI toolPermissions, with escaped shell patterns. */
import { dirname, join } from 'node:path';
import { parse, stringify } from 'yaml';
import { AB_PERMISSIONS } from '../../core/canonical-paths.js';
import type { ImportResult, Permissions } from '../../core/types.js';
import { readFileSafe, mkdirp, writeFileAtomic } from '../../utils/filesystem/fs.js';
import { isRecord } from '../../utils/types/guards.js';
import { ROVODEV_GLOBAL_CONFIG_FILE, ROVODEV_TARGET } from './constants.js';

type Decision = 'allow' | 'ask' | 'deny';
const DECISIONS: Decision[] = ['allow', 'ask', 'deny'];
const TOOLS = new Map([
  ['Read', 'open_files'],
  ['Grep', 'grep'],
  ['create_file', 'create_file'],
  ['delete_file', 'delete_file'],
  ['move_file', 'move_file'],
  ['find_and_replace_code', 'find_and_replace_code'],
  ['open_files', 'open_files'],
  ['expand_code_chunks', 'expand_code_chunks'],
  ['expand_folder', 'expand_folder'],
  ['grep', 'grep'],
]);
const NATIVE_TOOLS = new Set(TOOLS.values());
const PREFIX_END = String.raw`(?:\s+.*)?$`;

function bashPattern(pattern: string): string | null {
  const match = /^Bash\(([^\r\n]*)\)$/.exec(pattern.trim());
  if (!match) return null;
  const raw = match[1]!.trim();
  const prefix = raw.endsWith(':*');
  const command = (prefix ? raw.slice(0, -2) : raw).trim();
  if (!command || command.includes('*')) return null;
  const escaped = command.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return '^' + escaped + (prefix ? PREFIX_END : '$');
}

function patternFromBash(regularExpression: string): string | null {
  if (/^[\w.\-/ ]+$/.test(regularExpression) && !regularExpression.includes('.')) {
    return `Bash(${regularExpression})`;
  }
  if (!regularExpression.startsWith('^') || !regularExpression.endsWith('$')) return null;
  const prefix = regularExpression.endsWith(PREFIX_END);
  const end = prefix ? PREFIX_END.length : 1;
  const command = regularExpression.slice(1, -end).replace(/\\(.)/g, '$1');
  const canonical = `Bash(${command}${prefix ? ':*' : ''})`;
  return bashPattern(canonical) === regularExpression ? canonical : null;
}

export function acceptsRovoPermission(pattern: string): boolean {
  const name = pattern.trim();
  return name === 'Bash' || bashPattern(name) !== null || TOOLS.has(name);
}

export function buildToolPermissions(permissions: Permissions): Record<string, unknown> | null {
  let fallback: Decision | undefined;
  const commands = new Map<string, Decision>();
  const tools = new Map<string, Decision>();
  for (const decision of DECISIONS) {
    for (const raw of permissions[decision] ?? []) {
      const pattern = raw.trim();
      if (pattern === 'Bash') {
        fallback = decision;
        continue;
      }
      const command = bashPattern(pattern);
      if (command) {
        commands.set(command, decision);
        continue;
      }
      const tool = TOOLS.get(pattern);
      if (tool) tools.set(tool, decision);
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

function isDecision(value: unknown): value is Decision {
  return value === 'allow' || value === 'ask' || value === 'deny';
}

export function parseRovoPermissions(raw: unknown): Permissions | null {
  if (!isRecord(raw)) return null;
  const permissions: Required<Permissions> = { allow: [], ask: [], deny: [] };
  if (isRecord(raw.tools)) {
    for (const [tool, permission] of Object.entries(raw.tools)) {
      if (!NATIVE_TOOLS.has(tool) || !isDecision(permission)) continue;
      permissions[permission].push(
        tool === 'open_files' ? 'Read' : tool === 'grep' ? 'Grep' : tool,
      );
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
        const translated = patternFromBash(definition.command);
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
