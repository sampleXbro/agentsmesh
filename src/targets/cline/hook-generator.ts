/** Cline's SDK loads a single dispatcher per recognized event basename. */

import { join } from 'node:path';
import type { CanonicalFiles } from '../../core/types.js';
import type { HookEntry } from '../../core/hook-types.js';
import { hasHookCommand } from '../../core/hook-command.js';
import { readFileSafe } from '../../utils/filesystem/fs.js';
import { CLINE_HOOKS_DIR } from './constants.js';
import type { RulesOutput } from './generator.js';

const DISPATCHER_MARKER = '// agentsmesh-hook-v2: ';
const MAPPING: Readonly<Record<string, string>> = {
  PreToolUse: 'PreToolUse',
  PostToolUse: 'PostToolUse',
  UserPromptSubmit: 'UserPromptSubmit',
  SessionEnd: 'SessionShutdown',
};

export function nativeClineEvent(event: string): string | undefined {
  return Object.hasOwn(MAPPING, event) ? MAPPING[event] : undefined;
}

export function acceptsClineHook(event: string, entry: HookEntry): boolean {
  if (
    !nativeClineEvent(event) ||
    !entry ||
    !hasHookCommand(entry) ||
    entry.type === 'prompt' ||
    typeof entry.matcher !== 'string'
  ) {
    return false;
  }
  if (entry.matcher === '' || entry.matcher === '*') return true;
  if (event !== 'PreToolUse' && event !== 'PostToolUse') return false;
  try {
    new RegExp(entry.matcher);
    return true;
  } catch {
    return false;
  }
}

export function readGeneratedClineHook(
  content: string,
): { event: string; entries: HookEntry[] } | null {
  const marker = content.split('\n', 1)[0]?.replace(/\r$/, '');
  if (!marker?.startsWith(DISPATCHER_MARKER)) return null;
  try {
    const { event, entries } = JSON.parse(marker.slice(DISPATCHER_MARKER.length)) as {
      event: unknown;
      entries: unknown;
    };
    if (typeof event !== 'string' || !Array.isArray(entries) || entries.length === 0) return null;
    if (!entries.every((entry) => acceptsClineHook(event, entry))) return null;
    return { event, entries };
  } catch {
    return null;
  }
}

// Raw stdin is forwarded verbatim as data, never interpolated into the command.
// The command itself is the explicitly authored canonical hook shell program.
const RUNNER = String.raw`
const { readFileSync } = require('node:fs');
const { spawnSync } = require('node:child_process');

const input = readFileSync(0);
let payload;
try { payload = JSON.parse(input.toString('utf8')); } catch { process.exit(0); }
if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) process.exit(0);
if (event === 'PostToolUse' && (payload.tool_result?.error || payload.postToolUse?.success === false)) {
  process.exit(0);
}

const names = {
  read_file: ['Read'],
  read_files: ['Read'],
  run_commands: ['Bash'],
  execute_command: ['Bash'],
  replace_in_file: ['Edit'],
  write_to_file: ['Write'],
  search_codebase: ['Grep'],
};
const tool = payload.tool_call?.name ?? payload.tool_result?.name ??
  payload.preToolUse?.toolName ?? payload.postToolUse?.toolName;
const candidates = typeof tool === 'string'
  ? [tool, ...(Object.hasOwn(names, tool) ? names[tool] : [])]
  : [];
const control = {};
for (const hook of entries) {
  if (hook.matcher && hook.matcher !== '*') {
    const pattern = new RegExp('^(?:' + hook.matcher + ')$');
    if (!candidates.some((name) => pattern.test(name))) continue;
  }
  const timeout = Number.isFinite(hook.timeout) && hook.timeout > 0
    ? Math.max(1, Math.min(2147483647, Math.floor(hook.timeout * 1000)))
    : undefined;
  const result = spawnSync(hook.command, {
    shell: true, input, timeout, maxBuffer: 1024 * 1024, encoding: 'utf8',
  });
  if (result.stderr) process.stderr.write(result.stderr);
  // A fast hook may close its stdin without reading the payload. Node can
  // report EPIPE even when it exited successfully and produced valid output.
  if (result.status !== 0 || (result.error && result.error.code !== 'EPIPE') || !result.stdout) {
    continue;
  }
  const tagged = result.stdout.split(/\r?\n/)
    .filter((line) => line.startsWith('HOOK_CONTROL\t')).pop();
  let next;
  try { next = JSON.parse(tagged ? tagged.slice('HOOK_CONTROL\t'.length) : result.stdout); }
  catch { continue; }
  if (typeof next !== 'object' || next === null || Array.isArray(next)) continue;
  if (next.review === true) control.review = true;
  const context = next.context ?? next.contextModification ?? next.errorMessage;
  if (next.cancel === true) {
    control.cancel = true;
    const message = next.errorMessage ?? context;
    if (typeof message === 'string') {
      control.errorMessage = [control.errorMessage, message].filter(Boolean).join('\n');
    }
  } else if (typeof context === 'string') {
    control.context = [control.context, context].filter(Boolean).join('\n');
  }
  if (Object.hasOwn(next, 'overrideInput')) control.overrideInput = next.overrideInput;
}
if (Object.keys(control).length) process.stdout.write(JSON.stringify(control) + '\n');
`;

function buildDispatcher(event: string, entries: HookEntry[]): string {
  return [
    DISPATCHER_MARKER + JSON.stringify({ event, entries }),
    `const { event, entries } = ${JSON.stringify({ event, entries })};`,
    RUNNER.trimStart(),
  ].join('\n');
}

export function generateHooks(canonical: CanonicalFiles): RulesOutput[] {
  const outputs: RulesOutput[] = [];
  for (const [event, entries] of Object.entries(canonical.hooks ?? {})) {
    const nativeEvent = nativeClineEvent(event);
    if (!nativeEvent || !Array.isArray(entries)) continue;
    const supported = entries.filter((entry) => acceptsClineHook(event, entry));
    if (supported.length === 0) continue;
    outputs.push({
      path: `${CLINE_HOOKS_DIR}/${nativeEvent}.cjs`,
      content: buildDispatcher(event, supported),
    });
  }
  return outputs;
}

/** Do not overwrite or claim an independently authored native Cline script. */
export async function protectNativeClineHooks(
  root: string,
  _canonical: CanonicalFiles,
  outputs: readonly RulesOutput[],
): Promise<Array<RulesOutput & { skipReason?: string }>> {
  const allowed: Array<RulesOutput & { skipReason?: string }> = [];
  for (const output of outputs) {
    const existing = await readFileSafe(join(root, output.path));
    if (existing === null) {
      allowed.push(output);
      continue;
    }
    const previous = readGeneratedClineHook(existing);
    if (
      previous &&
      existing.replace(/\r\n/g, '\n') === buildDispatcher(previous.event, previous.entries)
    ) {
      allowed.push(output);
    } else {
      allowed.push({
        path: output.path,
        content: existing,
        skipReason: 'Cline hook path already contains a user-authored or locally edited script.',
      });
    }
  }
  return allowed;
}
