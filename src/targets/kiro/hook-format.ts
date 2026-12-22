import { getHookText } from '../../core/hook-command.js';
import type { HookEntry, Hooks } from '../../core/types.js';
import { isRecord } from '../../utils/types/guards.js';

interface KiroHookAction {
  type: 'agent' | 'command';
  prompt?: string;
  command?: string;
}

interface KiroHookEntry {
  name: string;
  description?: string;
  trigger: string;
  matcher?: string;
  action: KiroHookAction;
  timeout?: number;
  enabled?: boolean;
}

interface KiroHookFile {
  version: 'v1';
  hooks: KiroHookEntry[];
}

// The names match the upstream events exactly. Stop is not SubagentStop.
export const KIRO_HOOK_EVENTS = [
  'PreToolUse',
  'PostToolUse',
  'UserPromptSubmit',
  'Stop',
  'SubagentStop',
] as const;
const EVENTS: ReadonlySet<string> = new Set(KIRO_HOOK_EVENTS);

export function toKebab(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/_/g, '-')
    .toLowerCase();
}

function hookText(entry: HookEntry): string | undefined {
  return entry.type === 'prompt' ? entry.prompt : entry.command;
}

export function acceptsKiroHook(event: string, entry: HookEntry): boolean {
  return EVENTS.has(event) && Boolean(hookText(entry));
}

export interface KiroHookOutput {
  readonly name: string;
  readonly content: string;
}

/** The file for the hook at `index` of its event; null when Kiro cannot hold it. */
export function kiroHookOutput(
  event: string,
  entry: HookEntry,
  index: number,
): KiroHookOutput | null {
  const text = hookText(entry);
  if (!acceptsKiroHook(event, entry) || !text) return null;
  const matcher = entry.matcher && entry.matcher !== '*' ? entry.matcher : undefined;
  const action: KiroHookAction =
    entry.type === 'prompt' ? { type: 'agent', prompt: text } : { type: 'command', command: text };
  const name = `${toKebab(event)}-${index}`;
  const hookEntry: KiroHookEntry = {
    name,
    trigger: event,
    ...(matcher !== undefined && { matcher }),
    ...(entry.type !== 'prompt' && entry.timeout !== undefined && { timeout: entry.timeout }),
    action,
  };
  const file: KiroHookFile = { version: 'v1', hooks: [hookEntry] };
  return { name: `${name}.json`, content: JSON.stringify(file, null, 2) };
}

export function generateKiroHooks(hooks: Hooks): KiroHookOutput[] {
  return Object.entries(hooks).flatMap(([event, entries]) =>
    (Array.isArray(entries) ? entries : [])
      .filter((entry) => acceptsKiroHook(event, entry))
      .flatMap((entry, index) => kiroHookOutput(event, entry, index + 1) ?? []),
  );
}

/** The canonical form of a native hook; null when Kiro does not run it. */
export function toCanonicalEntry(
  hook: Record<string, unknown>,
): { event: string; entry: HookEntry } | null {
  const { trigger, action, timeout } = hook;
  const matcher = hook.matcher ?? '*';
  if (typeof trigger !== 'string' || !EVENTS.has(trigger) || typeof matcher !== 'string') {
    return null;
  }
  if (hook.enabled === false || !isRecord(action)) return null;
  if (action.type === 'agent' && typeof action.prompt === 'string') {
    const text = action.prompt;
    return { event: trigger, entry: { matcher, command: text, prompt: text, type: 'prompt' } };
  }
  if (action.type !== 'command' || typeof action.command !== 'string') return null;
  const seconds = typeof timeout === 'number' ? { timeout } : {};
  return {
    event: trigger,
    entry: { matcher, command: action.command, type: 'command', ...seconds },
  };
}

export interface KiroFileHooks {
  readonly entries: ReadonlyArray<{ readonly event: string; readonly entry: HookEntry }>;
  /** What the hooks run that canonical cannot express, such as switched off ones. */
  readonly leftOut: ReadonlyArray<{ readonly event: string; readonly text: string }>;
}

/** Null when Kiro cannot read the file. */
export function parseKiroHookFile(
  content: string,
  onSkippedConfirmation?: (index: number) => void,
): KiroFileHooks | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed.version !== 'v1' || !Array.isArray(parsed.hooks)) return null;
  const entries: Array<{ event: string; entry: HookEntry }> = [];
  const leftOut: Array<{ event: string; text: string }> = [];
  parsed.hooks.forEach((hook: unknown, index) => {
    if (!isRecord(hook) || typeof hook.trigger !== 'string') return;
    // The portable HookEntry has no execution gate. Even an unrecognized
    // confirm shape must never become an unconditional command on export.
    const hasGate = Object.hasOwn(hook, 'confirm');
    if (hasGate) onSkippedConfirmation?.(index);
    const native = hasGate ? null : toCanonicalEntry(hook);
    if (native) entries.push(native);
    else if (isRecord(hook.action)) {
      leftOut.push({ event: hook.trigger, text: getHookText(hook.action) });
    }
  });
  return { entries, leftOut };
}
