import { stringify as yamlStringify } from 'yaml';
import type { HookEntry, Hooks } from '../../core/types.js';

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

function toKebab(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/_/g, '-')
    .toLowerCase();
}

function hookText(entry: HookEntry): string | undefined {
  return entry.type === 'prompt' ? entry.prompt : entry.command;
}

export function generateKiroHooks(hooks: Hooks): Array<{ name: string; content: string }> {
  const outputs: Array<{ name: string; content: string }> = [];
  for (const [event, entries] of Object.entries(hooks)) {
    if (!EVENTS.has(event) || !Array.isArray(entries)) continue;
    let index = 1;
    for (const entry of entries) {
      const text = hookText(entry);
      if (!text) continue;
      const matcher = entry.matcher && entry.matcher !== '*' ? entry.matcher : undefined;
      const action: KiroHookAction =
        entry.type === 'prompt'
          ? { type: 'agent', prompt: text }
          : { type: 'command', command: text };
      const hookEntry: KiroHookEntry = {
        name: `${toKebab(event)}-${index}`,
        trigger: event,
        ...(matcher !== undefined && { matcher }),
        ...(entry.type !== 'prompt' && entry.timeout !== undefined && { timeout: entry.timeout }),
        action,
      };
      const file: KiroHookFile = {
        version: 'v1',
        hooks: [hookEntry],
      };
      outputs.push({
        name: `${toKebab(event)}-${index}.json`,
        content: JSON.stringify(file, null, 2),
      });
      index += 1;
    }
  }
  return outputs;
}

function toCanonicalEntry(hookEntry: KiroHookEntry): { event: string; entry: HookEntry } | null {
  if (!EVENTS.has(hookEntry.trigger) || hookEntry.enabled === false || !hookEntry.action)
    return null;
  const matcher = hookEntry.matcher ?? '*';
  if (hookEntry.action.type === 'agent' && typeof hookEntry.action.prompt === 'string') {
    return {
      event: hookEntry.trigger,
      entry: {
        matcher,
        command: hookEntry.action.prompt,
        prompt: hookEntry.action.prompt,
        type: 'prompt',
      },
    };
  }
  if (hookEntry.action.type === 'command' && typeof hookEntry.action.command === 'string') {
    return {
      event: hookEntry.trigger,
      entry: {
        matcher,
        command: hookEntry.action.command,
        type: 'command',
        ...(typeof hookEntry.timeout === 'number' && { timeout: hookEntry.timeout }),
      },
    };
  }
  return null;
}

export function parseKiroHookFile(
  content: string,
  onSkippedConfirmation?: (index: number) => void,
): Array<{ event: string; entry: HookEntry }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
  const file = parsed as Partial<KiroHookFile>;
  if (file.version !== 'v1' || !Array.isArray(file.hooks)) return [];
  return file.hooks.flatMap((hook, index) => {
    if (!hook || typeof hook.trigger !== 'string') return [];
    // The portable HookEntry has no execution gate. Even an unrecognized
    // confirm shape must never become an unconditional command on export.
    if (Object.hasOwn(hook, 'confirm')) {
      onSkippedConfirmation?.(index);
      return [];
    }
    const entry = toCanonicalEntry(hook);
    return entry ? [entry] : [];
  });
}

export function serializeCanonicalHooks(hooks: Hooks): string {
  return yamlStringify(hooks).trimEnd();
}
