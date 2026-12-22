/** Program text of a generated Cline hook file. It is never run inside agentsmesh. */

import type { HookEntry } from '../../core/hook-types.js';
import { CLINE_TOOLS } from './tool-names.js';

export const DISPATCHER_MARKER = '// agentsmesh-hook-v2: ';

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

const tool = payload.tool_call?.name ?? payload.tool_result?.name ??
  payload.preToolUse?.toolName ?? payload.postToolUse?.toolName;
// Cline names an MCP tool server__tool; matchers of other tools say mcp__server__tool.
const candidates = typeof tool === 'string'
  ? [
      tool,
      ...(Object.hasOwn(names, tool) ? names[tool] : []),
      ...(tool.includes('__') ? ['mcp__' + tool] : []),
    ]
  : [];
const MAX_MIB = 64;

function parseControl(stdout) {
  const tagged = stdout.split(/\r?\n/)
    .filter((line) => line.startsWith('HOOK_CONTROL\t')).pop();
  try {
    const value = JSON.parse(tagged ? tagged.slice('HOOK_CONTROL\t'.length) : stdout);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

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
    shell: true, input, timeout, maxBuffer: MAX_MIB * 1024 * 1024, encoding: 'utf8',
  });
  if (result.stderr) process.stderr.write(result.stderr);
  if (event === 'PreToolUse' && result.error?.code === 'ENOBUFS') {
    control.cancel = true;
    control.errorMessage = [
      control.errorMessage,
      'A hook wrote more than ' + MAX_MIB + ' MiB of output, so its decision is unknown.',
    ].filter(Boolean).join('\n');
    continue;
  }
  // A fast hook may close its stdin without reading the payload. Node can
  // report EPIPE even when it exited successfully and produced valid output.
  if (result.status === null || (result.error && result.error.code !== 'EPIPE')) continue;
  const next = parseControl(result.stdout || '');
  if (result.status === 2) {
    // Exit code 2 blocks a tool call. After the tool has run, cancel would stop
    // the whole run, so there the message only goes to the agent.
    if (event === 'PreToolUse') next.cancel = true;
    const reason = (result.stderr || '').trim();
    if (reason) next.errorMessage = reason;
  } else if (result.status !== 0 && next.cancel !== true) {
    continue;
  }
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

/** JSON that stays on one line of a script: these two characters end a comment there. */
function toOneLine(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll(String.fromCharCode(0x2028), '\\u2028')
    .replaceAll(String.fromCharCode(0x2029), '\\u2029');
}

export function buildDispatcher(event: string, entries: HookEntry[]): string {
  const data = toOneLine({ event, entries });
  return [
    DISPATCHER_MARKER + data,
    `const { event, entries } = ${data};`,
    `const names = ${JSON.stringify(CLINE_TOOLS)};`,
    RUNNER.trimStart(),
  ].join('\n');
}
