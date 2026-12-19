/**
 * Import OpenCode config into canonical `.agentsmesh/`.
 *
 * Reads:
 *   - `AGENTS.md`                    — root rule
 *   - `.opencode/rules/*.md`         — additional rules
 *   - `.opencode/commands/*.md`      — slash commands
 *   - `.opencode/agents/*.md`        — custom agents
 *   - `.opencode/skills/`            — skill bundles
 *   - `opencode.json`               — MCP servers from `mcp` key
 *
 * MCP import is custom because OpenCode uses `mcp` (not `mcpServers`)
 * and a different server format (array `command`, `environment` key).
 */

import { AB_IGNORE, AB_MCP, AB_PERMISSIONS } from '../../core/canonical-paths.js';
import { join } from 'node:path';
import type { ImportResult } from '../../core/types.js';
import type { McpServer } from '../../core/mcp-types.js';
import type { TargetLayoutScope } from '../catalog/target-descriptor.js';
import { importEmbeddedSkills } from '../import/embedded-skill.js';
import { beginImport } from '../import/descriptor-import-runner.js';
import { writeMcpWithMerge } from '../import/mcp-merge.js';
import { readFileSafe } from '../../utils/filesystem/fs.js';
import { mkdirp, writeFileAtomic } from '../../utils/filesystem/fs.js';
import { stringify as stringifyYaml } from 'yaml';
import { OPENCODE_TARGET, OPENCODE_SKILLS_DIR, OPENCODE_GLOBAL_SKILLS_DIR } from './constants.js';
import { mapOpenCodePermissionToIgnore } from './ignore-map.js';
import { descriptor } from './index.js';
import { codeConfigPaths, hasV2McpBlock, parseOpenCodeConfig } from './config-format.js';
import { isRecord } from '../../utils/types/guards.js';

function toStringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) {
    if (typeof v === 'string') out[k] = v;
  }
  return out;
}

type ConfigLayer = { path: string; settings: Record<string, unknown> };

async function readLayers(root: string, scope: TargetLayoutScope): Promise<ConfigLayer[]> {
  const layers: ConfigLayer[] = [];
  for (const relativePath of codeConfigPaths(scope)) {
    const path = join(root, relativePath);
    const content = await readFileSafe(path);
    if (content === null) continue;
    const settings = parseOpenCodeConfig(content);
    if (settings) layers.push({ path, settings });
  }
  return layers;
}

function readServer(entry: Record<string, unknown>): McpServer | null {
  if (entry.enabled === false || entry.disabled === true) return null;
  const desc = typeof entry.description === 'string' ? { description: entry.description } : {};
  if (typeof entry.url === 'string' && entry.url.trim()) {
    return {
      type: 'url',
      url: entry.url,
      headers: toStringRecord(entry.headers),
      env: toStringRecord(entry.environment),
      ...desc,
    };
  }
  if (!Array.isArray(entry.command) || !entry.command.every((part) => typeof part === 'string'))
    return null;
  const [command, ...args] = entry.command as string[];
  if (!command?.trim()) return null;
  return { type: 'stdio', command, args, env: toStringRecord(entry.environment), ...desc };
}

async function importMcp(
  projectRoot: string,
  layers: readonly ConfigLayer[],
  results: ImportResult[],
): Promise<void> {
  const servers = new Map<string, { path: string; entry: Record<string, unknown> }>();
  // Explicit native V2 server values take precedence over V1 equivalents.
  for (const v2 of [false, true]) {
    for (const { path, settings } of layers) {
      const mcp = settings.mcp;
      if (!isRecord(mcp) || hasV2McpBlock(mcp) !== v2) continue;
      const entries = hasV2McpBlock(mcp) ? mcp.servers : mcp;
      for (const [name, entry] of Object.entries(entries)) {
        if (!isRecord(entry)) continue;
        const lower = servers.get(name)?.entry;
        const effective = { ...lower, ...entry };
        if (
          typeof entry.url === 'string' &&
          lower?.url !== entry.url &&
          !Object.hasOwn(entry, 'headers')
        ) {
          delete effective.headers;
        }
        if (Array.isArray(entry.command) && !Object.hasOwn(entry, 'url')) {
          delete effective.url;
          delete effective.headers;
        }
        if (v2 && Object.hasOwn(entry, 'disabled')) delete effective.enabled;
        servers.set(name, { path, entry: effective });
      }
    }
  }
  const collected = [...servers].flatMap(([name, { path, entry }]) => {
    const server = readServer(entry);
    return server ? [{ name, path, server }] : [];
  });
  if (!collected.length) return;
  await writeMcpWithMerge(
    projectRoot,
    AB_MCP,
    Object.fromEntries(collected.map(({ name, server }) => [name, server])),
  );
  for (const fromPath of new Set(collected.map(({ path }) => path))) {
    results.push({ feature: 'mcp', fromTool: OPENCODE_TARGET, fromPath, toPath: AB_MCP });
  }
}

type LegacyPermission = { path: string; rules: Record<string, unknown> };

function legacyPermissions(layers: readonly ConfigLayer[]): LegacyPermission | undefined {
  // Native ordered V2 rules cannot be represented by the legacy tool map.
  if (layers.some(({ settings }) => Array.isArray(settings.permissions))) return undefined;

  const rules = new Map<string, unknown>();
  let sourcePath: string | undefined;
  for (const { path, settings } of layers) {
    const raw = settings.permission;
    // OpenCode V1 normalizes a top-level action to the wildcard tool.
    const map = raw === 'allow' || raw === 'ask' || raw === 'deny' ? { '*': raw } : raw;
    if (!isRecord(map)) continue;
    for (const [tool, rule] of Object.entries(map)) {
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

export async function importFromOpenCode(
  projectRoot: string,
  options: { scope?: TargetLayoutScope } = {},
): Promise<ImportResult[]> {
  const { scope, results, normalize } = await beginImport(descriptor, projectRoot, options);

  const skillDir = scope === 'global' ? OPENCODE_GLOBAL_SKILLS_DIR : OPENCODE_SKILLS_DIR;
  const beforeSkills = results.length;
  await importEmbeddedSkills(projectRoot, skillDir, OPENCODE_TARGET, results, normalize);
  if (scope === 'global' && results.length === beforeSkills) {
    await importEmbeddedSkills(
      projectRoot,
      OPENCODE_SKILLS_DIR,
      OPENCODE_TARGET,
      results,
      normalize,
    );
  }

  const layers = await readLayers(projectRoot, scope);
  await importMcp(projectRoot, layers, results);
  const permission = legacyPermissions(layers);
  if (permission) {
    await importPermissions(projectRoot, permission, results);
    await importIgnore(projectRoot, permission, results);
  }

  return results;
}
