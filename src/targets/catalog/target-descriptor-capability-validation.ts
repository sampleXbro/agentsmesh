/** Capability levels of a descriptor, and the check that each one has an implementation. */

import { z } from 'zod';

const capabilityLevelSchema = z.union([
  z.enum(['native', 'embedded', 'partial', 'none']),
  z.object({
    level: z.enum(['native', 'embedded', 'partial', 'none']),
    flavor: z.string().optional(),
  }),
]);

export const capabilitiesSchema = z.object({
  rules: capabilityLevelSchema,
  additionalRules: capabilityLevelSchema,
  commands: capabilityLevelSchema,
  agents: capabilityLevelSchema,
  skills: capabilityLevelSchema,
  mcp: capabilityLevelSchema,
  hooks: capabilityLevelSchema,
  ignore: capabilityLevelSchema,
  permissions: capabilityLevelSchema,
});

type CapabilitiesShape = z.infer<typeof capabilitiesSchema>;

interface DescriptorShape {
  readonly generators: { readonly [generator: string]: unknown };
  readonly emitScopedSettings?: unknown;
  readonly projectScopeExtras?: unknown;
  readonly globalSupport?: { readonly scopeExtras?: unknown };
}

const generatorRequirements = [
  { feature: 'commands', generator: 'generateCommands' },
  { feature: 'agents', generator: 'generateAgents' },
  { feature: 'skills', generator: 'generateSkills' },
  { feature: 'mcp', generator: 'generateMcp' },
  { feature: 'hooks', generator: 'generateHooks' },
  { feature: 'ignore', generator: 'generateIgnore' },
  { feature: 'permissions', generator: 'generatePermissions' },
] as const;

const settingsBackedFeatures = ['mcp', 'hooks', 'ignore', 'permissions'] as const;

function capabilityLevel(capability: CapabilitiesShape[keyof CapabilitiesShape]): string {
  return typeof capability === 'string' ? capability : capability.level;
}

function canUseScopedSettings(feature: (typeof generatorRequirements)[number]['feature']): boolean {
  return (settingsBackedFeatures as readonly string[]).includes(feature);
}

export function validateCapabilityImplementations(
  descriptor: DescriptorShape,
  capabilities: CapabilitiesShape,
  ctx: z.RefinementCtx,
  pathPrefix: readonly (string | number)[],
): void {
  // A legacy global callback may receive project scope, but it does not
  // declare that it implements the project capability. Use its explicit
  // counterpart for a settings surface that reads project files.
  const isGlobalScope = pathPrefix[0] === 'globalSupport';
  const scopeExtrasName = isGlobalScope ? 'globalSupport.scopeExtras' : 'projectScopeExtras';
  const hasScopeExtras =
    typeof (isGlobalScope
      ? descriptor.globalSupport?.scopeExtras
      : descriptor.projectScopeExtras) === 'function';
  for (const requirement of generatorRequirements) {
    const level = capabilityLevel(capabilities[requirement.feature]);
    if (level === 'none') continue;
    const settingsBacked = canUseScopedSettings(requirement.feature);
    const hasGenerator = typeof descriptor.generators[requirement.generator] === 'function';
    const hasSettingsEmitter =
      settingsBacked && typeof descriptor.emitScopedSettings === 'function';
    const hasScopeExtrasEmitter = settingsBacked && hasScopeExtras;
    if (hasGenerator || hasSettingsEmitter || hasScopeExtrasEmitter) continue;
    const settingsHint = settingsBacked ? ` or emitScopedSettings or ${scopeExtrasName}` : '';
    ctx.addIssue({
      code: 'custom',
      path: [...pathPrefix, requirement.feature],
      message:
        `Capability "${requirement.feature}" is "${level}" but ` +
        `generators.${requirement.generator}${settingsHint} is missing.`,
    });
  }
}
