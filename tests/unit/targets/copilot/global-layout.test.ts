import { afterAll, describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { getTargetLayout } from '../../../../src/targets/catalog/builtin-targets.js';
import { generate } from '../../../../src/core/generate/engine.js';
import { AGENTSMESH_ROOT_INSTRUCTION_PARAGRAPH } from '../../../../src/targets/projection/root-instruction-paragraph.js';
import type { CanonicalFiles } from '../../../../src/core/types.js';
import type { ValidatedConfig } from '../../../../src/config/core/schema.js';

describe('copilot global layout — paths', () => {
  const layout = getTargetLayout('copilot', 'global')!;

  it('resolves rule path to .copilot/instructions/ as a scoped file', () => {
    expect(
      layout.paths.rulePath('typescript', {
        source: 'typescript.md',
        root: false,
        targets: [],
        description: '',
        globs: [],
        body: '',
      }),
    ).toBe('.copilot/instructions/typescript.instructions.md');
  });

  it('resolves command path to null (no global commands surface)', () => {
    // Copilot CLI has no prompt-file/slash-command mechanism (no `prompts/`
    // entry in the official ~/.copilot config-dir reference); global commands
    // capability is 'none'.
    expect(layout.paths.commandPath('deploy', {} as never)).toBeNull();
  });

  it('resolves agent path to .copilot/agents/', () => {
    expect(
      layout.paths.agentPath('my-agent', {
        features: [],
        targets: [],
        version: 1,
        extends: [],
        overrides: {},
        collaboration: { strategy: 'merge', lock_features: [] },
      }),
    ).toBe('.copilot/agents/my-agent.agent.md');
  });
});

describe('copilot global layout — rewriteGeneratedPath', () => {
  const layout = getTargetLayout('copilot', 'global')!;
  const rewrite = layout.rewriteGeneratedPath!;

  it('rewrites .github/copilot-instructions.md to .copilot/copilot-instructions.md', () => {
    expect(rewrite('.github/copilot-instructions.md')).toBe('.copilot/copilot-instructions.md');
  });

  it('suppresses .github/prompts/ in global mode (returns null — no global commands surface)', () => {
    expect(rewrite('.github/prompts/deploy.prompt.md')).toBeNull();
  });

  it('rewrites .github/agents/ to .copilot/agents/', () => {
    expect(rewrite('.github/agents/my-agent.agent.md')).toBe('.copilot/agents/my-agent.agent.md');
  });

  it('rewrites .github/skills/ to .copilot/skills/', () => {
    expect(rewrite('.github/skills/ts-pro/SKILL.md')).toBe('.copilot/skills/ts-pro/SKILL.md');
  });

  it('rebases project instructions to native global scoped files', () => {
    expect(rewrite('.github/instructions/review.instructions.md')).toBe(
      '.copilot/instructions/review.instructions.md',
    );
  });

  it('suppresses .github/hooks/ in global mode (returns null)', () => {
    expect(rewrite('.github/hooks/scripts/pre-commit.sh')).toBeNull();
  });

  it('suppresses .vscode/mcp.json, because global servers go to ~/.copilot/mcp-config.json', () => {
    expect(rewrite('.vscode/mcp.json')).toBeNull();
  });

  it('keeps a path that is global already', () => {
    expect(rewrite('.copilot/AGENTS.md')).toBe('.copilot/AGENTS.md');
  });
});

describe('copilot global layout — mirrorGlobalPath', () => {
  const layout = getTargetLayout('copilot', 'global')!;
  const mirror = layout.mirrorGlobalPath!;

  it('mirrors .copilot/skills/ to .agents/skills/ and .claude/skills/', () => {
    expect(mirror('.copilot/skills/ts-pro/SKILL.md', [])).toEqual([
      '.agents/skills/ts-pro/SKILL.md',
      '.claude/skills/ts-pro/SKILL.md',
    ]);
  });

  it('mirrors nested supporting file under .copilot/skills/', () => {
    expect(mirror('.copilot/skills/ts-pro/references/checklist.md', [])).toEqual([
      '.agents/skills/ts-pro/references/checklist.md',
      '.claude/skills/ts-pro/references/checklist.md',
    ]);
  });

  it('does not mirror when codex-cli is active', () => {
    expect(mirror('.copilot/skills/ts-pro/SKILL.md', ['codex-cli'])).toBeNull();
  });

  it('returns null for instruction file (not mirrored)', () => {
    expect(mirror('.copilot/copilot-instructions.md', [])).toBeNull();
  });

  it('returns null for prompt files (not mirrored)', () => {
    expect(mirror('.copilot/prompts/commit.prompt.md', [])).toBeNull();
  });
});

describe('copilot global layout — engine emits dual mirror end-to-end', () => {
  const TEST_DIR = mkdtempSync(join(tmpdir(), 'am-copilot-global-dual-mirror-'));
  afterAll(() => rmSync(TEST_DIR, { recursive: true, force: true }));

  function makeConfig(targets: readonly string[]): ValidatedConfig {
    return {
      version: 1,
      targets: [...targets],
      features: ['rules', 'skills'],
      extends: [],
      overrides: {},
      collaboration: { strategy: 'merge', lock_features: [] },
    };
  }

  function makeCanonical(): CanonicalFiles {
    return {
      rules: [
        {
          source: join(TEST_DIR, '.agentsmesh', 'rules', '_root.md'),
          root: true,
          targets: [],
          description: 'Root rule',
          globs: [],
          body: '# Root\nUse TypeScript.',
        },
      ],
      commands: [],
      agents: [],
      skills: [
        {
          source: join(TEST_DIR, '.agentsmesh', 'skills', 'ts-pro', 'SKILL.md'),
          name: 'ts-pro',
          description: 'TypeScript expert',
          body: '# TS Pro skill body',
          supportingFiles: [
            {
              relativePath: 'references/checklist.md',
              absolutePath: join(
                TEST_DIR,
                '.agentsmesh',
                'skills',
                'ts-pro',
                'references',
                'checklist.md',
              ),
              content: 'Checklist content',
            },
          ],
        },
      ],
      mcp: null,
      permissions: null,
      hooks: null,
      ignore: [],
    };
  }

  it('emits both .agents/skills/<name>/ AND .claude/skills/<name>/ when codex-cli is NOT active', async () => {
    const results = await generate({
      config: makeConfig(['copilot']),
      canonical: makeCanonical(),
      projectRoot: TEST_DIR,
      scope: 'global',
    });

    const skillPaths = results
      .filter((r) => r.target === 'copilot' && r.path.endsWith('.md'))
      .map((r) => r.path)
      .filter((p) => p.includes('/skills/'))
      .sort();

    expect(skillPaths).toEqual([
      '.agents/skills/ts-pro/SKILL.md',
      '.agents/skills/ts-pro/references/checklist.md',
      '.claude/skills/ts-pro/SKILL.md',
      '.claude/skills/ts-pro/references/checklist.md',
      '.copilot/skills/ts-pro/SKILL.md',
      '.copilot/skills/ts-pro/references/checklist.md',
    ]);
  });

  it('preserves skill frontmatter in global mode', async () => {
    const results = await generate({
      config: makeConfig(['copilot']),
      canonical: {
        ...makeCanonical(),
        skills: [
          {
            source: '/proj/.agentsmesh/skills/debugging/SKILL.md',
            name: 'debugging',
            description: 'Debug workflow',
            body: '# Debugging\n\nReproduce first.',
            supportingFiles: [],
          },
        ],
      },
      projectRoot: TEST_DIR,
      scope: 'global',
    });

    const skill = results.find(
      (r) => r.target === 'copilot' && r.path === '.copilot/skills/debugging/SKILL.md',
    );
    expect(skill).toBeDefined();
    expect(skill!.content).toContain('name: debugging');
    expect(skill!.content).toContain('description: Debug workflow');
    expect(skill!.content).toContain('# Debugging');
  });

  it('emits global scoped rules as separate files with native applyTo', async () => {
    const results = await generate({
      config: makeConfig(['copilot']),
      canonical: {
        ...makeCanonical(),
        skills: [],
        rules: [
          {
            source: '/proj/.agentsmesh/rules/_root.md',
            root: true,
            targets: [],
            description: 'Root rule',
            globs: [],
            body: '# Root\nUse TypeScript.',
          },
          {
            source: '/proj/.agentsmesh/rules/ts.md',
            root: false,
            targets: [],
            description: 'TypeScript standards',
            globs: ['src/**/*.ts'],
            body: 'Use strict mode.',
          },
        ],
      },
      projectRoot: TEST_DIR,
      scope: 'global',
    });

    // Current Copilot CLI loads modular instructions separately in global mode.
    const rootContent = `${AGENTSMESH_ROOT_INSTRUCTION_PARAGRAPH}\n\n# Root\nUse TypeScript.`;
    expect(
      results
        .map(({ target, path, content }) => ({ target, path, content }))
        .sort((a, b) => a.path.localeCompare(b.path)),
    ).toEqual([
      { target: 'copilot', path: '.copilot/AGENTS.md', content: rootContent },
      {
        target: 'copilot',
        path: '.copilot/copilot-instructions.md',
        content: rootContent,
      },
      {
        target: 'copilot',
        path: '.copilot/instructions/ts.instructions.md',
        content:
          '---\ndescription: TypeScript standards\napplyTo: src/**/*.ts\n---\n\nUse strict mode.',
      },
    ]);
  });

  it('skips the .agents/skills/ mirror when codex-cli is also being generated (codex owns that prefix)', async () => {
    const results = await generate({
      config: makeConfig(['copilot', 'codex-cli']),
      canonical: makeCanonical(),
      projectRoot: TEST_DIR,
      scope: 'global',
    });

    const copilotSkillPaths = results
      .filter((r) => r.target === 'copilot' && r.path.endsWith('.md'))
      .map((r) => r.path)
      .filter((p) => p.includes('/skills/'))
      .sort();

    expect(copilotSkillPaths).toEqual([
      '.copilot/skills/ts-pro/SKILL.md',
      '.copilot/skills/ts-pro/references/checklist.md',
    ]);
  });
});
