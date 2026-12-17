import { NO_OUTPUTS } from '../catalog/no-outputs.js';
import type {
  FeatureGeneratorOutput,
  GenerateFeatureContext,
} from '../catalog/target.interface.js';
import { basename } from 'node:path';
import type { CanonicalFiles, CanonicalRule } from '../../core/types.js';
import { generateEmbeddedSkills } from '../import/embedded-skill.js';
import { serializeFrontmatter } from '../../utils/text/markdown.js';
export { generateHooks } from './hooks-format.js';
import { serializeAntigravityAgent } from './agents-format.js';
import {
  ANTIGRAVITY_AGENTS_DIR,
  ANTIGRAVITY_GLOBAL_ROOT,
  ANTIGRAVITY_IGNORE_FILE,
  ANTIGRAVITY_RULES_ROOT,
  ANTIGRAVITY_RULES_DIR,
  ANTIGRAVITY_WORKFLOWS_DIR,
  ANTIGRAVITY_SKILLS_DIR,
} from './constants.js';
import { ignoreOutput } from '../catalog/ignore-output.js';

export type AntigravityOutput = FeatureGeneratorOutput;

// https://antigravity.google/docs/rules/ — modular rule files without a valid
// trigger are discarded. Standalone GEMINI.md has no such requirement.
function modularRule(rule: CanonicalRule, slug: string): string {
  const trigger = rule.root
    ? 'always_on'
    : rule.trigger === 'manual' || rule.trigger === 'model_decision'
      ? rule.trigger
      : rule.globs.length
        ? 'glob'
        : rule.trigger === 'glob'
          ? 'manual' // A malformed scoped rule must not become always-on.
          : 'always_on';
  const description = rule.description || (trigger === 'model_decision' ? slug : undefined);
  return serializeFrontmatter(
    {
      trigger,
      ...(description ? { description } : {}),
      ...(trigger === 'glob' ? { globs: rule.globs.join(', ') } : {}),
    },
    rule.body.trim(),
  );
}

export function generateRules(
  canonical: CanonicalFiles,
  ctx?: GenerateFeatureContext,
): AntigravityOutput[] {
  const root = canonical.rules.find((rule) => rule.root);
  const outputs: AntigravityOutput[] = root
    ? [
        {
          path: ANTIGRAVITY_RULES_ROOT,
          content: ctx?.scope === 'global' ? root.body.trim() : modularRule(root, 'general'),
        },
      ]
    : [];

  for (const rule of canonical.rules) {
    if (rule.root) continue;
    if (rule.targets.length > 0 && !rule.targets.includes('antigravity')) continue;
    const slug = basename(rule.source, '.md');
    outputs.push({ path: `${ANTIGRAVITY_RULES_DIR}/${slug}.md`, content: modularRule(rule, slug) });
  }
  return outputs;
}

export function generateCommands(canonical: CanonicalFiles): AntigravityOutput[] {
  return canonical.commands.map((cmd) => {
    const intro = cmd.description.trim();
    const body = cmd.body.trim();
    const content =
      intro && body && !body.startsWith(intro) ? `${intro}\n\n${body}` : body || intro;
    return {
      path: `${ANTIGRAVITY_WORKFLOWS_DIR}/${cmd.name}.md`,
      content,
    };
  });
}

export function generateSkills(canonical: CanonicalFiles): AntigravityOutput[] {
  return generateEmbeddedSkills(canonical, ANTIGRAVITY_SKILLS_DIR);
}

export function generateAgents(canonical: CanonicalFiles): AntigravityOutput[] {
  return canonical.agents.map((agent) => ({
    path: `${ANTIGRAVITY_AGENTS_DIR}/${agent.name}.md`,
    content: serializeAntigravityAgent(agent),
  }));
}

/** Project-only; the global layout suppresses this path (no home-dir ignore file). */
export const generateIgnore = ignoreOutput(ANTIGRAVITY_IGNORE_FILE);

export const generatePermissions = NO_OUTPUTS;

export { ANTIGRAVITY_GLOBAL_ROOT };
