/** Factory standalone files are event maps; only settings.json has a hooks wrapper. */
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { GenerateResult } from '../../core/types.js';
import type { ScopeExtrasFn } from '../catalog/target-descriptor.js';
import { isRecord } from '../../utils/types/guards.js';
import { readFileSafe, readNonBlankFile } from '../../utils/filesystem/fs.js';
import { computeStatus } from '../../core/generate/feature-loop.js';
import { mergeOwnedHookGroups } from '../../core/generate/hook-group-ownership.js';
import {
  skippedEvents,
  skippedFile,
  skippedHookResults,
} from '../../core/generate/skipped-hooks.js';
import {
  FACTORY_DROID_HOOK_OWNERSHIP,
  FACTORY_DROID_HOOKS_FILE,
  FACTORY_DROID_LEGACY_HOOKS_FILE,
  FACTORY_DROID_SETTINGS_FILE,
  FACTORY_DROID_TARGET,
} from './constants.js';
import { FACTORY_HOOK_RULES as RULES, factoryGroups, parseHookFile } from './hooks-format.js';
import { canMigrateOldWrapper, isOwnOldWrapper } from './old-hooks.js';
import { parseSettings } from './settings-file.js';
import {
  hiddenReason,
  isHiddenBySettings,
  limitedNotice,
  settingsCover,
} from './unwritten-hooks.js';

const INVALID =
  'Factory hooks.json or its ownership record is not valid or has comments, or an older hooks file needs manual migration.';
const BROKEN_SETTINGS =
  'Factory settings.json is not valid JSON, so agentsmesh cannot see which hooks it defines. Fix it, then generate again.';

type Json = Record<string, unknown>;

const isEmpty = (map: Json): boolean => Object.keys(map).length === 0;

function output(path: string, before: string | null, root: Json): GenerateResult {
  const unchanged = before !== null && isDeepStrictEqual(parseHookFile(before), root);
  const content = unchanged ? before : JSON.stringify(root, null, 2);
  return {
    path,
    target: FACTORY_DROID_TARGET,
    content,
    currentContent: before ?? undefined,
    status: computeStatus(before, content),
  };
}

export const emitFactoryNativeHooks: ScopeExtrasFn = async (canonical, root, _scope, features) => {
  const generated = features.has('hooks') ? factoryGroups(canonical.hooks ?? {}) : {};
  const [before, beforeOwnership, rawSettings, legacy] = await Promise.all([
    readNonBlankFile(join(root, FACTORY_DROID_HOOKS_FILE)),
    readFileSafe(join(root, FACTORY_DROID_HOOK_OWNERSHIP)),
    readFileSafe(join(root, FACTORY_DROID_SETTINGS_FILE)),
    readFileSafe(join(root, FACTORY_DROID_LEGACY_HOOKS_FILE)),
  ]);
  const target = FACTORY_DROID_TARGET;
  const hooksFile = { target, path: FACTORY_DROID_HOOKS_FILE, before };
  const ownership = parseHookFile(beforeOwnership);
  const base = parseHookFile(before);
  const settings = parseSettings(rawSettings);
  const isOldOutput = await isOwnOldWrapper(root, before, base);
  const hasNothingOfOurs =
    before === null || (ownership !== null && isEmpty(ownership) && !isOldOutput);
  if (isEmpty(generated) && hasNothingOfOurs) return [];
  const skip = (reason: string): GenerateResult[] =>
    skippedHookResults({
      ...hooksFile,
      ownershipPath: FACTORY_DROID_HOOK_OWNERSHIP,
      beforeOwnership,
      reason,
    });
  if (
    !base ||
    !ownership ||
    (!before && legacy) ||
    !(isOldOutput || canMigrateOldWrapper(base, generated))
  ) {
    return skip(INVALID);
  }
  if (!settings && !isEmpty(generated)) return skip(BROKEN_SETTINGS);
  // The old wrapper holds only hooks agentsmesh generated, now written natively.
  const { hooks: oldWrapper, ...standalone } = base;
  if (isRecord(oldWrapper) && oldWrapper.hooksDisabled === true) standalone.hooksDisabled = true;

  // Don't silence a settings.json event the user already relies on.
  const settingsHooks = isRecord(settings?.hooks) ? settings.hooks : {};
  const users = mergeOwnedHookGroups(standalone, {}, ownership, RULES).groups;
  const events = Object.entries(generated).map(([event, groups]) => ({
    event,
    generated: groups,
    standalone: users[event],
    settings: settingsHooks[event],
  }));
  const hidden = events.filter(isHiddenBySettings);
  const written = Object.fromEntries(
    events.filter((hooks) => !hidden.includes(hooks)).map((e) => [e.event, e.generated]),
  );
  const merged = mergeOwnedHookGroups(standalone, written, ownership, RULES);

  const settingsFile = { target, path: FACTORY_DROID_SETTINGS_FILE, before: rawSettings };
  const uncovered = hidden.filter((hooks) => settingsCover(hooks) === 'not');
  const skipped = [
    ...(uncovered.length > 0
      ? [skippedFile(settingsFile, hiddenReason(uncovered.map(({ event }) => event)))]
      : []),
    ...skippedEvents(hooksFile, 'Factory', users, written),
  ];
  const notices = [
    ...hidden
      .filter((hooks) => settingsCover(hooks) === 'limited')
      .map(({ event }) => limitedNotice('settings.json', event)),
    ...merged.limited.map((event) => limitedNotice('hooks.json', event)),
  ];
  if (before === null && isEmpty(merged.groups)) {
    // Do not create an empty file only to carry the notices.
    const carrier = output(FACTORY_DROID_SETTINGS_FILE, '{}', {});
    return [...(notices.length > 0 ? [{ ...carrier, notices, isCleanup: true }] : []), ...skipped];
  }
  if (isEmpty(written) && hasNothingOfOurs && notices.length === 0) return skipped;

  const file = {
    ...output(FACTORY_DROID_HOOKS_FILE, before, merged.groups),
    ...(notices.length > 0 ? { notices } : {}),
  };
  // Without a result for it, cleanup removes the record.
  if (isEmpty(merged.ownership)) return [{ ...file, isCleanup: true }, ...skipped];
  return [
    file,
    output(FACTORY_DROID_HOOK_OWNERSHIP, beforeOwnership, merged.ownership),
    ...skipped,
  ];
};
