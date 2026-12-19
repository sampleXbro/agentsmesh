import type { SupportLevel } from '../types.js';
import type { TargetCapabilities } from '../../targets/catalog/target.interface.js';
import type { TargetCapabilityValue } from '../../targets/catalog/capabilities.js';
import { TARGET_IDS } from '../../targets/catalog/target-ids.js';
import { configSchema } from '../../config/core/schema.js';
import {
  getEffectiveTargetSupportLevel,
  getTargetCapabilities,
} from '../../targets/catalog/builtin-targets.js';
import { colorEnabled } from '../../utils/output/color.js';

const FEATURE_IDS = [
  'rules',
  'additionalRules',
  'commands',
  'agents',
  'skills',
  'mcp',
  'hooks',
  'ignore',
  'permissions',
] as const satisfies ReadonlyArray<keyof TargetCapabilities>;

function buildSupportMatrix(
  scope: 'project' | 'global',
): Record<string, Record<string, TargetCapabilityValue>> {
  const defaults = configSchema.parse({ version: 1 });
  return Object.fromEntries(
    FEATURE_IDS.map((feature) => [
      feature,
      Object.fromEntries(
        TARGET_IDS.map((targetId) => {
          const cell = getTargetCapabilities(targetId, scope)?.[feature];
          const level = getEffectiveTargetSupportLevel(targetId, feature, defaults, scope);
          return [targetId, cell?.level === level ? cell : { level }];
        }),
      ),
    ]),
  ) as Record<string, Record<string, TargetCapabilityValue>>;
}

/** Default project support including enabled skill conversions. */
export const SUPPORT_MATRIX = buildSupportMatrix('project');

/** Default global support including enabled skill conversions. */
export const SUPPORT_MATRIX_GLOBAL = buildSupportMatrix('global');

export const LEVEL_SYMBOL: Record<SupportLevel, string> = {
  native: '✓',
  embedded: '◆',
  partial: '◐',
  none: '–',
};

/** ANSI color codes for support levels */
const ANSI = {
  green: '\x1b[32m',
  blue: '\x1b[34m',
  yellow: '\x1b[33m',
  dim: '\x1b[2m',
  cyan: '\x1b[36m',
  magenta: '\x1b[35m',
  bold: '\x1b[1m',
  reset: '\x1b[0m',
};

function colorize(code: string, text: string): string {
  return colorEnabled() ? `${code}${text}${ANSI.reset}` : text;
}

export const LEVEL_COLOR: Record<SupportLevel, string> = {
  native: ANSI.green,
  embedded: ANSI.blue,
  partial: ANSI.yellow,
  none: ANSI.dim,
};

export function coloredSymbol(level: SupportLevel): string {
  const symbol = LEVEL_SYMBOL[level];
  return colorize(LEVEL_COLOR[level], symbol);
}
