import { describe, it, expect } from 'vitest';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { runCli } from './helpers/run-cli.js';
import {
  fileExists,
  fileContains,
  readText,
  validJson,
  dirFilesExactly,
} from './helpers/assertions.js';
import { markdownFrontmatter, markdownHasNoFrontmatter } from './helpers/file-shape.js';
import { useGlobalEnv } from './helpers/global-roundtrip-setup.js';

/**
 * Global Antigravity layout (descriptor.globalSupport + constants):
 * - Rules: ~/.gemini/config/GEMINI.md plus scoped rules in ~/.gemini/config/rules/
 * - Commands: ~/.gemini/config/global_workflows/*.md
 * - Skills: ~/.gemini/config/skills/<name>/SKILL.md
 * - MCP: ~/.gemini/config/mcp_config.json
 */
describe('global mode round-trip: Antigravity', () => {
  const env = useGlobalEnv();

  it('canonical → generate --global → import --global → restores commands, skills, MCP, root rule', async () => {
    const { homeDir, canonicalDir, projectDir } = env;
    mkdirSync(join(canonicalDir, 'rules'), { recursive: true });
    mkdirSync(join(canonicalDir, 'commands'), { recursive: true });
    mkdirSync(join(canonicalDir, 'skills', 'ag-skill'), { recursive: true });
    mkdirSync(join(canonicalDir, 'skills', 'ag-skill', 'references'), { recursive: true });

    writeFileSync(
      join(canonicalDir, 'rules', '_root.md'),
      '---\ndescription: Root\n---\n# Root\nAntigravity root body\n',
    );
    writeFileSync(
      join(canonicalDir, 'rules', 'quality.md'),
      '---\ndescription: Quality\nglobs: ["**/*.ts", "**/*.tsx"]\n---\n# Quality\nUse AG checks\n',
    );
    writeFileSync(
      join(canonicalDir, 'commands', 'ship.md'),
      '---\ndescription: Ship\n---\n# Ship\nShip the release\n',
    );
    writeFileSync(
      join(canonicalDir, 'skills', 'ag-skill', 'SKILL.md'),
      '---\ndescription: AG skill\n---\n# AG Skill\nSkill content\n',
    );
    writeFileSync(
      join(canonicalDir, 'skills', 'ag-skill', 'references', 'notes.md'),
      '# Notes\nUse Antigravity.\n',
    );
    writeFileSync(
      join(canonicalDir, 'mcp.json'),
      JSON.stringify({ mcpServers: { demo: { command: 'node', args: ['--version'] } } }, null, 2),
    );
    writeFileSync(
      join(canonicalDir, 'agentsmesh.yaml'),
      'version: 1\ntargets: [antigravity]\nfeatures: [rules, commands, skills, mcp]\n',
    );

    const gen = await runCli('generate --global --targets antigravity', projectDir);
    expect(gen.exitCode).toBe(0);

    fileExists(join(homeDir, '.gemini', 'config', 'GEMINI.md'));
    fileContains(join(homeDir, '.gemini', 'config', 'GEMINI.md'), 'Antigravity root body');
    expect(readText(join(homeDir, '.gemini', 'config', 'GEMINI.md'))).not.toContain(
      'Use AG checks',
    );
    fileContains(join(homeDir, '.gemini', 'config', 'rules', 'quality.md'), 'Use AG checks');
    expect(
      markdownFrontmatter(join(homeDir, '.gemini', 'config', 'rules', 'quality.md')).trigger,
    ).toBe('glob');
    markdownHasNoFrontmatter(join(homeDir, '.gemini', 'config', 'GEMINI.md'));

    fileExists(join(homeDir, '.gemini', 'config', 'global_workflows', 'ship.md'));
    fileContains(
      join(homeDir, '.gemini', 'config', 'global_workflows', 'ship.md'),
      'Ship the release',
    );
    markdownHasNoFrontmatter(join(homeDir, '.gemini', 'config', 'global_workflows', 'ship.md'));

    fileExists(join(homeDir, '.gemini', 'config', 'skills', 'ag-skill', 'SKILL.md'));
    fileContains(
      join(homeDir, '.gemini', 'config', 'skills', 'ag-skill', 'SKILL.md'),
      'Skill content',
    );
    expect(
      markdownFrontmatter(join(homeDir, '.gemini', 'config', 'skills', 'ag-skill', 'SKILL.md'))
        .name,
    ).toBe('ag-skill');
    fileExists(join(homeDir, '.gemini', 'config', 'skills', 'ag-skill', 'references', 'notes.md'));

    fileExists(join(homeDir, '.gemini', 'config', 'mcp_config.json'));
    validJson(join(homeDir, '.gemini', 'config', 'mcp_config.json'));
    expect(
      JSON.parse(readText(join(homeDir, '.gemini', 'config', 'mcp_config.json'))).mcpServers,
    ).toHaveProperty('demo');
    dirFilesExactly(join(homeDir, '.gemini'), [
      'config/GEMINI.md',
      'config/global_workflows/ship.md',
      'config/rules/quality.md',
      'config/mcp_config.json',
      'config/skills/ag-skill/SKILL.md',
      'config/skills/ag-skill/references/notes.md',
    ]);

    rmSync(canonicalDir, { recursive: true, force: true });
    mkdirSync(canonicalDir, { recursive: true });

    const imp = await runCli('import --global --from antigravity', projectDir);
    expect(imp.exitCode).toBe(0);

    fileExists(join(canonicalDir, 'rules', '_root.md'));
    fileContains(join(canonicalDir, 'rules', '_root.md'), 'Antigravity root body');
    const quality = join(canonicalDir, 'rules', 'quality.md');
    fileContains(quality, 'Use AG checks');
    expect(markdownFrontmatter(quality).globs).toEqual(['**/*.ts', '**/*.tsx']);
    fileExists(join(canonicalDir, 'commands', 'ship.md'));
    fileContains(join(canonicalDir, 'commands', 'ship.md'), 'Ship the release');
    fileExists(join(canonicalDir, 'skills', 'ag-skill', 'SKILL.md'));
    fileContains(join(canonicalDir, 'skills', 'ag-skill', 'SKILL.md'), 'Skill content');
    fileExists(join(canonicalDir, 'skills', 'ag-skill', 'references', 'notes.md'));
    fileExists(join(canonicalDir, 'mcp.json'));
    validJson(join(canonicalDir, 'mcp.json'));
  });
});
