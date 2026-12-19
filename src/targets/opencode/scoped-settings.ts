import { z } from 'zod';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { applyEdits, modify } from 'jsonc-parser';
import { codeConfigPaths, hasV2McpBlock, parseOpenCodeConfig } from './config-format.js';
import type { CanonicalFiles } from '../../core/types.js';
import type {
  GeneratedOutputMerger,
  ScopeExtrasFn,
  TargetLayoutScope,
} from '../catalog/target-descriptor.js';
import { OPENCODE_CONFIG_FILE, OPENCODE_TARGET } from './constants.js';
import {
  generateMcp,
  generatePermissions,
  generateInstructions,
  generateIgnore,
} from './generator.js';

// Generated V1 settings stay compatible. Existing V2 fields keep their shape.
const openCodeIncomingSchema = z
  .object({
    mcp: z.record(z.string(), z.unknown()).optional(),
    permission: z.record(z.string(), z.unknown()).optional(),
    instructions: z.array(z.string()).optional(),
  })
  .passthrough();

export const mergeOpenCodeSettings: GeneratedOutputMerger = (
  existing,
  pending,
  newContent,
  resolvedPath,
) => {
  if (![...codeConfigPaths('project'), ...codeConfigPaths('global')].includes(resolvedPath)) {
    return null;
  }
  const base = pending?.content ?? existing;
  if (base === null) return newContent;
  const previous = parseOpenCodeConfig(base);
  if (!previous) return base;
  const incoming = openCodeIncomingSchema.safeParse(parseOpenCodeConfig(newContent));
  if (!incoming.success) return base;

  let updated = base;
  const set = (path: Array<string | number>, value: unknown, prior: unknown): void => {
    if (isDeepStrictEqual(value, prior)) return;
    updated = applyEdits(
      updated,
      modify(updated, path, value, {
        formattingOptions: { insertSpaces: true, tabSize: 2 },
      }),
    );
  };

  if (incoming.data.mcp && (previous.mcp === undefined || isRuleMap(previous.mcp))) {
    const existing = previous.mcp;
    const v2 = hasV2McpBlock(existing);
    const servers = v2 ? existing.servers : isRuleMap(existing) ? existing : {};
    const prefix = v2 ? ['mcp', 'servers'] : ['mcp'];
    for (const [name, server] of Object.entries(incoming.data.mcp)) {
      if (!name || ['__proto__', 'constructor', 'prototype'].includes(name) || !isRuleMap(server))
        continue;
      const before = servers[name];
      if (!isRuleMap(before)) {
        set([...prefix, name], server, before);
        continue;
      }
      for (const field of ['type', 'command', 'url', 'headers', 'environment', 'description']) {
        set([...prefix, name, field], server[field], before[field]);
      }
      if (
        'oauth' in before &&
        before.oauth !== false &&
        (before.type !== server.type || before.url !== server.url)
      ) {
        set([...prefix, name, 'oauth'], undefined, before.oauth);
      }
    }
  }

  // Native ordered permission policies are not an equivalent legacy map.
  // Never weaken or rewrite a user's V2 rules by inserting a V1 mirror.
  if (incoming.data.permission && !Array.isArray(previous.permissions)) {
    const permission = isRuleMap(previous.permission) ? previous.permission : {};
    if (previous.permission === undefined || isRuleMap(previous.permission)) {
      for (const [tool, setting] of Object.entries(incoming.data.permission)) {
        if (['__proto__', 'constructor', 'prototype'].includes(tool)) continue;
        set(['permission', tool], setting, permission[tool]);
      }
    }
  }
  if (incoming.data.instructions) {
    if (previous.instructions === undefined) {
      set(['instructions'], incoming.data.instructions, undefined);
    } else if (Array.isArray(previous.instructions)) {
      const known = new Set<unknown>(previous.instructions);
      for (const instruction of incoming.data.instructions) {
        if (known.has(instruction)) continue;
        // Append instead of rewriting the array so inline notes survive.
        set(['instructions', -1], instruction, undefined);
        known.add(instruction);
      }
    }
  }
  return updated;
};

function readPermission(output: { content: string } | undefined): Record<string, unknown> {
  if (!output) return {};
  const parsed = JSON.parse(output.content) as { permission?: Record<string, unknown> };
  return parsed.permission ?? {};
}

function isRuleMap(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Ignore rules and canonical permissions share the `permission` key. When both
 * touch the same tool, the blanket action becomes the `"*"` catch-all so the
 * ignore rules still match last and win.
 */
function withIgnoreRules(
  permission: Record<string, unknown>,
  ignoreRules: Record<string, unknown>,
): Record<string, unknown> {
  const merged = { ...permission };
  for (const [tool, rules] of Object.entries(ignoreRules)) {
    const blanket = merged[tool];
    merged[tool] =
      typeof blanket === 'string' && isRuleMap(rules) ? { '*': blanket, ...rules } : rules;
  }
  return merged;
}

export function emitOpenCodeScopedSettings(
  canonical: CanonicalFiles,
  scope: TargetLayoutScope,
  enabledFeatures: ReadonlySet<string>,
): readonly { readonly path: string; readonly content: string }[] {
  const content: Record<string, unknown> = {};
  if (enabledFeatures.has('rules')) {
    const generated = generateInstructions(canonical, scope)[0];
    if (generated) Object.assign(content, JSON.parse(generated.content) as Record<string, unknown>);
  }
  if (enabledFeatures.has('mcp') && canonical.mcp) {
    const generated = generateMcp(canonical)[0];
    if (generated) Object.assign(content, JSON.parse(generated.content) as Record<string, unknown>);
  }
  let permission: Record<string, unknown> = {};
  if (enabledFeatures.has('permissions') && canonical.permissions) {
    permission = readPermission(generatePermissions(canonical)[0]);
  }
  if (enabledFeatures.has('ignore')) {
    permission = withIgnoreRules(permission, readPermission(generateIgnore(canonical)[0]));
  }
  if (Object.keys(permission).length > 0) content.permission = permission;
  return Object.keys(content).length === 0
    ? []
    : [{ path: OPENCODE_CONFIG_FILE, content: JSON.stringify(content, null, 2) }];
}

/** Don't route generation through links or choose a regular config from a conflicting layout. */
async function inspectConfigPath(
  root: string,
  path: string,
): Promise<'missing' | 'file' | 'blocked'> {
  const segments = path.split('/');
  let directory = root;
  for (const [index, segment] of segments.entries()) {
    directory = join(directory, segment);
    const stat = await lstat(directory).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (!stat) return 'missing';
    if (index === segments.length - 1) return stat.isFile() ? 'file' : 'blocked';
    if (!stat.isDirectory()) return 'blocked';
  }
  return 'missing';
}

/** Reuse the user's sole JSON/JSONC layer; don't guess where to write layered policy. */
export const emitOpenCodeConfig: ScopeExtrasFn = async (canonical, root, scope, features) => {
  const [output] = emitOpenCodeScopedSettings(canonical, scope, features);
  if (!output) return [];
  const paths = codeConfigPaths(scope);
  const observed = await Promise.all(
    paths.map(async (path) => ({
      path,
      state: await inspectConfigPath(root, path),
    })),
  );
  const present = observed.filter(({ state }) => state !== 'missing');
  const path = present[0]?.path ?? paths[0]!;
  if (present.length > 1 || present[0]?.state === 'blocked') {
    const reason = present.some(({ state }) => state === 'blocked')
      ? 'OpenCode config path is not a regular file or is reached through a link.'
      : 'Multiple OpenCode config files exist in this scope. Consolidate them before generating settings.';
    return [{ target: OPENCODE_TARGET, path, status: 'skipped', content: '', skipReason: reason }];
  }
  return [{ target: OPENCODE_TARGET, path, status: 'created', content: output.content }];
};
