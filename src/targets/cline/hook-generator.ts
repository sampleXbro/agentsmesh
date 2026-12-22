/** Cline's SDK loads a single dispatcher per recognized event basename. */

import { join } from 'node:path';
import type { CanonicalFiles } from '../../core/types.js';
import type { HookEntry } from '../../core/hook-types.js';
import { hasHookCommand } from '../../core/hook-command.js';
import { isPristineLockedOutput } from '../../core/generate/pristine-output.js';
import { readFileSafe } from '../../utils/filesystem/fs.js';
import { CLINE_HOOKS_DIR } from './constants.js';
import { buildDispatcher, DISPATCHER_MARKER } from './hook-runner.js';
import type { RulesOutput } from './generator.js';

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

async function isOwnDispatcher(root: string, path: string, content: string): Promise<boolean> {
  const previous = readGeneratedClineHook(content);
  if (
    previous &&
    content.replace(/\r\n/g, '\n') === buildDispatcher(previous.event, previous.entries)
  ) {
    return true;
  }
  // An older version writes another runner; the lock proves it is unedited.
  return isPristineLockedOutput(root, path, content);
}

/** Do not overwrite or claim an independently authored native Cline script. */
export async function protectNativeClineHooks(
  root: string,
  _canonical: CanonicalFiles,
  outputs: readonly RulesOutput[],
): Promise<Array<RulesOutput & { skipReason?: string }>> {
  return Promise.all(
    outputs.map(async (output) => {
      const existing = await readFileSafe(join(root, output.path));
      if (existing === null || (await isOwnDispatcher(root, output.path, existing))) return output;
      return {
        path: output.path,
        content: existing,
        skipReason: 'Cline hook path already contains a user-authored or locally edited script.',
      };
    }),
  );
}
