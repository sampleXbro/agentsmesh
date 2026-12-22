/**
 * src/targets/copilot/linter.ts — the non-root-without-globs warning mapper and
 * the project/global scope switch for shared glob checks.
 */
import { describe, it, expect } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { lintRules } from '../../../../src/targets/copilot/linter.js';
import { COPILOT_TARGET } from '../../../../src/targets/copilot/constants.js';
import { runLint } from '../../../../src/core/lint/linter.js';
import { configSchema } from '../../../../src/config/core/schema.js';
import type { CanonicalFiles, CanonicalRule } from '../../../../src/core/types.js';

const projectRoot = join(tmpdir(), 'am-copilot-linter');
const rootSource = join(projectRoot, '.agentsmesh', 'rules', '_root.md');
const apiSource = join(projectRoot, '.agentsmesh', 'rules', 'api.md');

function rule(overrides: Partial<CanonicalRule>): CanonicalRule {
  return {
    source: apiSource,
    root: false,
    targets: [],
    description: 'API',
    globs: [],
    body: 'Body',
    ...overrides,
  };
}

function canonical(rules: CanonicalRule[]): CanonicalFiles {
  return {
    rules,
    commands: [],
    agents: [],
    skills: [],
    mcp: null,
    permissions: null,
    hooks: null,
    ignore: [],
  };
}

const rootRule = rule({ source: rootSource, root: true, description: 'Root' });

describe('copilot lintRules — non-root rules without globs', () => {
  it('warns once, pointing at the rule source, when a non-root rule has no globs', () => {
    const diags = lintRules(canonical([rootRule, rule({ globs: [] })]), projectRoot, []);

    expect(diags).toEqual([
      {
        level: 'warning',
        file: apiSource,
        target: COPILOT_TARGET,
        message:
          'Copilot path-specific instructions require applyTo globs; non-root rules without globs are not generated.',
      },
    ]);
  });

  it('stays quiet in global mode, where such a rule is written for every file', () => {
    expect(
      lintRules(canonical([rootRule, rule({ globs: [] })]), projectRoot, [], { scope: 'global' }),
    ).toEqual([]);
  });

  it('stays quiet about a rule meant for other tools', () => {
    const rules = [rootRule, rule({ globs: [], targets: ['cursor'] })];
    expect(lintRules(canonical(rules), projectRoot, [])).toEqual([]);
  });

  it('emits no applyTo warning when the non-root rule has globs', () => {
    const diags = lintRules(canonical([rootRule, rule({ globs: ['src/**/*.ts'] })]), projectRoot, [
      'src/index.ts',
    ]);

    expect(diags).toEqual([]);
  });
});

describe('copilot lintRules — scope switch', () => {
  it('runs the shared glob-match check in project scope', () => {
    const diags = lintRules(canonical([rootRule, rule({ globs: ['lib/**'] })]), projectRoot, [
      'src/index.ts',
    ]);

    expect(diags).toEqual([
      {
        level: 'warning',
        file: join('.agentsmesh', 'rules', 'api.md'),
        target: COPILOT_TARGET,
        message: 'globs "lib/**" match 0 files in project',
      },
    ]);
  });

  it('skips the shared glob-match check in global scope', () => {
    const diags = lintRules(
      canonical([rootRule, rule({ globs: ['lib/**'] })]),
      projectRoot,
      ['src/index.ts'],
      { scope: 'global' },
    );

    expect(diags).toEqual([]);
  });
});

describe('copilot lint — manual rules', () => {
  const config = configSchema.parse({ version: 1, targets: ['copilot'], features: ['rules'] });
  const cases: [string, 'project' | 'global', string[], string][] = [
    [
      'a global rule is not written',
      'global',
      [],
      "Rule has trigger: 'manual', but Copilot loads every global instruction file by itself, so the rule is not generated. Make it a skill, or limit it with `targets`.",
    ],
    [
      'a global rule with globs is not written',
      'global',
      ['src/**'],
      "Rule has trigger: 'manual', but Copilot loads every global instruction file by itself, so the rule is not generated. Make it a skill, or limit it with `targets`.",
    ],
    [
      'a project rule with globs loads by its globs',
      'project',
      ['src/**'],
      "Rule has trigger: 'manual', but Copilot loads it for every file that matches its globs. Make it a skill, or limit it with `targets`.",
    ],
    [
      'a project rule without globs is not written',
      'project',
      [],
      'Copilot path-specific instructions require applyTo globs; non-root rules without globs are not generated.',
    ],
  ];

  it.each(cases)('says once that %s', async (_name, scope, globs, message) => {
    const root = mkdtempSync(join(tmpdir(), 'am-copilot-manual-'));
    try {
      mkdirSync(join(root, 'src'));
      writeFileSync(join(root, 'src/a.ts'), '');
      const files = canonical([
        { ...rootRule, source: join(root, '.agentsmesh/rules/_root.md') },
        rule({ trigger: 'manual', globs }),
      ]);
      const { diagnostics } = await runLint(config, files, root, undefined, { scope });
      expect(diagnostics).toEqual([
        { level: 'warning', file: apiSource, target: COPILOT_TARGET, message },
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
