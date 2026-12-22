/** Import MCP servers, permissions and ignore patterns from OpenCode's config files. */

import { join } from 'node:path';
import { stringify as stringifyYaml } from 'yaml';
import { AB_IGNORE, AB_PERMISSIONS } from '../../core/canonical-paths.js';
import type { ImportResult } from '../../core/types.js';
import { mkdirp, writeFileAtomic } from '../../utils/filesystem/fs.js';
import { logger } from '../../utils/output/logger.js';
import { isRecord } from '../../utils/types/guards.js';
import type { TargetLayoutScope } from '../catalog/target-descriptor.js';
import { readConfigLayers, type ConfigLayer } from './config-format.js';
import { OPENCODE_TARGET } from './constants.js';
import { mapOpenCodePermissionToIgnore } from './ignore-map.js';
import { importOpenCodeMcp } from './importer-mcp.js';

interface LegacyPermission {
  path: string;
  rules: Record<string, unknown>;
}

/** One action for every tool: importing it as `*` would invent a tool of that name. */
function warnAboutBlanketPermission(layers: readonly ConfigLayer[]): void {
  const files = layers
    .filter(({ settings }) => typeof settings.permission === 'string')
    .map(({ file }) => file);
  if (files.length === 0) return;
  logger.warn(
    `OpenCode: "permission" in ${files.join(', ')} is one action for every tool. That has no canonical form, so it was not imported. List the tools by name in ${AB_PERMISSIONS}.`,
  );
}

function legacyPermissions(layers: readonly ConfigLayer[]): LegacyPermission | undefined {
  // Native ordered V2 rules cannot be represented by the legacy tool map.
  if (layers.some(({ settings }) => Array.isArray(settings.permissions))) return undefined;
  warnAboutBlanketPermission(layers);

  const rules = new Map<string, unknown>();
  let sourcePath: string | undefined;
  for (const { path, settings } of layers) {
    if (!isRecord(settings.permission)) continue;
    for (const [tool, rule] of Object.entries(settings.permission)) {
      const lower = rules.get(tool);
      // V1 deep-merges only object/object pairs. Changing shape replaces the
      // tool's rule; overriding an existing pattern retains its match position.
      rules.set(tool, isRecord(lower) && isRecord(rule) ? { ...lower, ...rule } : rule);
    }
    sourcePath = path;
  }
  return sourcePath === undefined
    ? undefined
    : { path: sourcePath, rules: Object.fromEntries(rules) };
}

async function importPermissions(
  projectRoot: string,
  layer: LegacyPermission,
  results: ImportResult[],
): Promise<void> {
  const { path: srcPath, rules: permission } = layer;
  const canonical = { allow: [] as string[], ask: [] as string[], deny: [] as string[] };
  for (const [name, rule] of Object.entries(permission)) {
    // A tool whose rules were folded into the object form keeps its blanket action
    // under the `"*"` catch-all; without one, the globs belong to ignore, not permissions.
    const level =
      typeof rule === 'string'
        ? rule
        : rule && typeof rule === 'object' && !Array.isArray(rule)
          ? (rule as Record<string, unknown>)['*']
          : undefined;
    if (level === 'allow') canonical.allow.push(name);
    if (level === 'ask') canonical.ask.push(name);
    if (level === 'deny') canonical.deny.push(name);
  }
  if (canonical.allow.length + canonical.ask.length + canonical.deny.length === 0) return;
  const destPath = join(projectRoot, AB_PERMISSIONS);
  await mkdirp(join(projectRoot, '.agentsmesh'));
  await writeFileAtomic(destPath, stringifyYaml(canonical));
  results.push({
    feature: 'permissions',
    fromTool: OPENCODE_TARGET,
    fromPath: srcPath,
    toPath: AB_PERMISSIONS,
  });
}

async function importIgnore(
  projectRoot: string,
  layer: LegacyPermission,
  results: ImportResult[],
): Promise<void> {
  const patterns = mapOpenCodePermissionToIgnore(layer.rules);
  if (patterns.length === 0) return;
  await mkdirp(join(projectRoot, '.agentsmesh'));
  await writeFileAtomic(join(projectRoot, AB_IGNORE), `${patterns.join('\n')}\n`);
  results.push({
    feature: 'ignore',
    fromTool: OPENCODE_TARGET,
    fromPath: layer.path,
    toPath: AB_IGNORE,
  });
}

export async function importOpenCodeConfig(
  projectRoot: string,
  scope: TargetLayoutScope,
  results: ImportResult[],
): Promise<void> {
  const layers = await readConfigLayers(projectRoot, scope);
  await importOpenCodeMcp(projectRoot, layers, results);
  const permission = legacyPermissions(layers);
  if (!permission) return;
  await importPermissions(projectRoot, permission, results);
  await importIgnore(projectRoot, permission, results);
}
