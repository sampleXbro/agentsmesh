/**
 * The config files Kilo deep-merges, and the ones agentsmesh may write.
 * Order: `packages/opencode/src/config/config.ts` in github.com/Kilo-Org/kilocode.
 */

import type { TargetLayoutScope } from '../catalog/target-descriptor.js';
import {
  KILO_CODE_DIR,
  KILO_CODE_GLOBAL_CONFIG_DIR,
  KILO_CODE_LEGACY_DIR,
  KILO_CONFIG_FILE,
  KILO_GLOBAL_CONFIG_FILE,
} from './constants.js';

/**
 * Kilo reads these too, but they are OpenCode's own files. Writing there would
 * mix two targets, and counting them as a second Kilo config would block both.
 */
const OPENCODE_FILES = ['opencode.json', 'opencode.jsonc'];

const inFolder = (folder: string, files: readonly string[]): string[] =>
  files.map((file) => `${folder}/${file}`);

const FOLDER_FILES = ['kilo.jsonc', 'kilo.json', 'opencode.jsonc', 'opencode.json'];

const LAYERS: Record<TargetLayoutScope, readonly string[]> = {
  project: [
    'kilo.json',
    KILO_CONFIG_FILE,
    ...OPENCODE_FILES,
    ...inFolder(KILO_CODE_LEGACY_DIR, FOLDER_FILES),
    ...inFolder(KILO_CODE_DIR, FOLDER_FILES),
  ],
  global: inFolder(KILO_CODE_GLOBAL_CONFIG_DIR, [
    'config.json',
    'kilo.json',
    'kilo.jsonc',
    ...OPENCODE_FILES,
  ]),
};

/** Every config file Kilo reads in `scope`; a later one wins. */
export function kiloConfigLayers(scope: TargetLayoutScope): readonly string[] {
  return LAYERS[scope];
}

/** The config files agentsmesh may write in `scope`, the default one first. */
export function kiloConfigPaths(scope: TargetLayoutScope): string[] {
  const preferred = scope === 'global' ? KILO_GLOBAL_CONFIG_FILE : KILO_CONFIG_FILE;
  return [
    preferred,
    ...LAYERS[scope].filter((path) => path !== preferred && !OPENCODE_FILES.includes(path)),
  ];
}
