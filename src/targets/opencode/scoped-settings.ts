/** What agentsmesh writes into OpenCode's config file, and which file that is. */

import { join } from 'node:path';
import { readFileSafe } from '../../utils/filesystem/fs.js';
import { parseJsoncObject } from '../../utils/text/jsonc-object.js';
import { isRecord } from '../../utils/types/guards.js';
import { emitToSoleConfig } from '../catalog/config-location.js';
import { codeConfigPaths } from './config-format.js';
import type { CanonicalFiles, GenerateResult } from '../../core/types.js';
import type { ScopeExtrasFn, TargetLayoutScope } from '../catalog/target-descriptor.js';
import { OPENCODE_CONFIG_FILE, OPENCODE_TARGET } from './constants.js';
import {
  generateMcp,
  generatePermissions,
  generateInstructions,
  generateIgnore,
} from './generator.js';

function readPermission(output: { content: string } | undefined): Record<string, unknown> {
  if (!output) return {};
  const parsed = JSON.parse(output.content) as { permission?: Record<string, unknown> };
  return parsed.permission ?? {};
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
      typeof blanket === 'string' && isRecord(rules) ? { '*': blanket, ...rules } : rules;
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

/** `settings-merge.ts` never adds to a V2 `permissions` list, because its order decides. */
async function noticeOrderedPermissions(
  root: string,
  result: GenerateResult,
): Promise<GenerateResult> {
  const existing = result.status === 'skipped' ? null : await readFileSafe(join(root, result.path));
  if (existing === null || !Array.isArray(parseJsoncObject(existing)?.permissions)) return result;
  const notice = `${result.path} has its own ordered "permissions" list, so agentsmesh did not add the canonical permission and ignore rules. Add them to that list yourself.`;
  return { ...result, notices: [notice] };
}

/** Reuse the user's sole JSON/JSONC layer; don't guess where to write layered policy. */
export const emitOpenCodeConfig: ScopeExtrasFn = async (canonical, root, scope, features) => {
  const [output] = emitOpenCodeScopedSettings(canonical, scope, features);
  if (!output) return [];
  const results = await emitToSoleConfig(root, {
    target: OPENCODE_TARGET,
    toolName: 'OpenCode',
    paths: codeConfigPaths(scope),
    content: output.content,
  });
  if (parseJsoncObject(output.content)?.permission === undefined) return results;
  return Promise.all(results.map((result) => noticeOrderedPermissions(root, result)));
};
