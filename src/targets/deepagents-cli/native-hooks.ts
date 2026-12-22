/** Deep Agents Code Hooks v2 JSON. The older dotted-event lists are replaced, never written. */
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { CanonicalFiles, GenerateResult } from '../../core/types.js';
import { computeStatus } from '../../core/generate/feature-loop.js';
import { mergeOwnedHookGroups } from '../../core/generate/hook-group-ownership.js';
import { isPristineLockedOutput } from '../../core/generate/pristine-output.js';
import { skippedEvents, skippedHookResults } from '../../core/generate/skipped-hooks.js';
import { readFileSafe, readNonBlankFile } from '../../utils/filesystem/fs.js';
import { isRecord } from '../../utils/types/guards.js';
import { isManagedLegacyHook } from './hooks-format.js';
import {
  DEEPAGENTS_HOOK_RULES,
  parseJsonObject,
  toDeepagentsNativeGroups,
} from './native-hooks-format.js';
import {
  DEEPAGENTS_CLI_GLOBAL_HOOKS_FILE as FILE, // same path relative to workspace or home
  DEEPAGENTS_CLI_HOOK_OWNERSHIP_FILE as OWNERSHIP,
  DEEPAGENTS_CLI_TARGET,
} from './constants.js';

type Json = Record<string, unknown>;

/** Older versions kept a user's hooks on other events, so an untouched list can hold some. */
async function isOwnOldList(root: string, before: string | null, list: unknown): Promise<boolean> {
  return (
    before !== null &&
    Array.isArray(list) &&
    list.length > 0 &&
    list.every(isManagedLegacyHook) &&
    (await isPristineLockedOutput(root, FILE, before))
  );
}

interface NativeState {
  readonly doc: Json;
  readonly ownership: Json;
}

/** The parsed files, or the reason why they must stay as they are. */
function usableState(
  doc: Json | null,
  ownership: Json | null,
  isOwnList: boolean,
): NativeState | string {
  const hooks = doc?.hooks;
  if (!doc || (hooks !== undefined && !isRecord(hooks) && !Array.isArray(hooks))) {
    return `Deep Agents ${FILE} is not a valid hooks file. Fix it, then generate again.`;
  }
  if (Array.isArray(hooks) && hooks.length > 0 && !isOwnList) {
    return `Deep Agents ${FILE} uses the old hook list format and holds hooks agentsmesh did not write. Migrate it to Hooks v2, then generate again.`;
  }
  return ownership
    ? { doc, ownership }
    : `${OWNERSHIP} is not valid. Fix or delete it, then generate again.`;
}

function limitedNotice(event: string): string {
  return `Deep Agents hooks.json has a canonical ${event} hook that runs its argv instead; it is not written a second time.`;
}

function output(path: string, before: string | null, next: Json): GenerateResult {
  const isSame = before !== null && isDeepStrictEqual(parseJsonObject(before), next);
  const content = isSame ? before : JSON.stringify(next, null, 2);
  return {
    target: DEEPAGENTS_CLI_TARGET,
    path,
    content,
    currentContent: before ?? undefined,
    status: computeStatus(before, content),
  };
}

export async function generateDeepagentsNativeHooks(
  canonical: CanonicalFiles,
  projectRoot: string,
  enabledFeatures: ReadonlySet<string>,
): Promise<GenerateResult[]> {
  const generated = enabledFeatures.has('hooks')
    ? toDeepagentsNativeGroups(canonical.hooks ?? {})
    : {};
  const [before, beforeOwnership] = await Promise.all([
    readNonBlankFile(join(projectRoot, FILE)),
    readFileSafe(join(projectRoot, OWNERSHIP)),
  ]);
  const hooksFile = { target: DEEPAGENTS_CLI_TARGET, path: FILE, before };
  const parsed = parseJsonObject(before);
  // A blank record says nothing about the groups that are still in the file.
  const record = beforeOwnership?.trim() === '' ? null : parseJsonObject(beforeOwnership);
  const isOwnList = await isOwnOldList(projectRoot, before, parsed?.hooks);
  const ownsNothing = before === null || (record !== null && Object.keys(record).length === 0);
  if (Object.keys(generated).length === 0 && ownsNothing && !isOwnList) return [];

  const state = usableState(parsed, record, isOwnList);
  if (typeof state === 'string') {
    return skippedHookResults({
      ...hooksFile,
      ownershipPath: OWNERSHIP,
      beforeOwnership,
      reason: state,
    });
  }
  const { doc } = state;
  const base = isRecord(doc.hooks) ? doc.hooks : {};
  const { groups, ownership, limited } = mergeOwnedHookGroups(
    base,
    generated,
    state.ownership,
    DEEPAGENTS_HOOK_RULES,
  );
  const notices = limited.map(limitedNotice);
  const skipped = skippedEvents(hooksFile, 'Deep Agents', base, generated);
  const file = {
    ...output(FILE, before, { ...doc, hooks: groups }),
    ...(notices.length > 0 ? { notices } : {}),
  };
  // Without a result for it, cleanup removes the record.
  if (Object.keys(ownership).length === 0) return [{ ...file, isCleanup: true }, ...skipped];
  return [file, output(OWNERSHIP, beforeOwnership, ownership), ...skipped];
}
