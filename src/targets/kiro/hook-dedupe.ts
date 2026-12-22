/** Keeps generated hooks from repeating, or replacing, the hooks in a user's own Kiro files. */
import { basename, join, relative } from 'node:path';
import { handlerKey } from '../../core/generate/native-handlers.js';
import type { CanonicalFiles } from '../../core/types.js';
import { readDirRecursiveNoSymlinks, readFileSafe } from '../../utils/filesystem/fs.js';
import { isRecord } from '../../utils/types/guards.js';
import type { FeatureGeneratorOutput } from '../catalog/target.interface.js';
import { KIRO_HOOKS_DIR } from './constants.js';
import { KIRO_HOOK_EVENTS, toCanonicalEntry, toKebab } from './hook-format.js';

type Json = Record<string, unknown>;
type HookOutput = FeatureGeneratorOutput & { readonly skipReason?: string };

interface HookFile {
  readonly path: string;
  readonly content: string;
  readonly hooks: readonly Json[];
}

const GENERATED_NAME = new RegExp(`^(?:${KIRO_HOOK_EVENTS.map(toKebab).join('|')})-\\d+$`);
const GENERATED_KEYS: ReadonlySet<string> = new Set([
  'name',
  'trigger',
  'matcher',
  'timeout',
  'action',
]);

/** Null when the text is not JSON; no hooks when Kiro would not read it as a hook file. */
function parseHooks(content: string): Json[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed.version !== 'v1' || !Array.isArray(parsed.hooks)) return [];
  return parsed.hooks.filter(isRecord);
}

/** One hook named after its file, with no key that only a user or Kiro would add. */
function isGenerated({ path, hooks }: HookFile): boolean {
  const name = basename(path, '.json');
  const [hook, ...others] = hooks;
  return (
    hook !== undefined &&
    others.length === 0 &&
    path === `${KIRO_HOOKS_DIR}/${name}.json` &&
    GENERATED_NAME.test(name) &&
    hook.name === name &&
    Object.keys(hook).every((key) => GENERATED_KEYS.has(key))
  );
}

async function readUserFiles(root: string): Promise<HookFile[]> {
  const files: HookFile[] = [];
  for (const absPath of await readDirRecursiveNoSymlinks(join(root, KIRO_HOOKS_DIR))) {
    if (!absPath.endsWith('.json')) continue;
    const content = (await readFileSafe(absPath)) ?? '';
    const hooks = parseHooks(content);
    if (hooks === null) continue;
    const file = { path: relative(root, absPath).replaceAll('\\', '/'), content, hooks };
    if (!isGenerated(file)) files.push(file);
  }
  return files;
}

/** What the hook runs and when; undefined when Kiro does not run it. */
function runKey(hook: Json): string | undefined {
  const native = toCanonicalEntry(hook);
  return native
    ? `${native.event} ${handlerKey(native.entry.matcher || '*', { ...native.entry })}`
    : undefined;
}

function skip({ path, content }: HookFile, skipReason: string): HookOutput {
  return { path, content, skipReason };
}

function resolveOutput(output: FeatureGeneratorOutput, files: readonly HookFile[]): HookOutput[] {
  const hook = parseHooks(output.content)?.[0];
  const key = hook && runKey(hook);
  if (!hook || key === undefined) return [output];
  const same = files.flatMap((file) =>
    file.hooks.filter((other) => runKey(other) === key).map((other) => ({ file, other })),
  );
  const [first] = same;
  if (first && same.every(({ other }) => Object.hasOwn(other, 'confirm'))) {
    return [
      skip(
        first.file,
        `Kiro ${first.file.path} already runs this ${String(hook.trigger)} hook after a confirmation, so it is not written again without one. Remove one of the two.`,
      ),
    ];
  }
  if (first) return [];
  const occupied = files.find((file) => file.path === output.path);
  if (!occupied) return [output];
  return [
    skip(
      occupied,
      `Kiro ${occupied.path} was changed or not written by agentsmesh, so it is kept. Rename or delete it, then generate again.`,
    ),
  ];
}

export async function finishKiroHooks(
  root: string,
  _canonical: CanonicalFiles,
  outputs: readonly FeatureGeneratorOutput[],
): Promise<readonly HookOutput[]> {
  if (outputs.length === 0) return outputs;
  const files = await readUserFiles(root);
  return outputs.flatMap((output) => resolveOutput(output, files));
}
