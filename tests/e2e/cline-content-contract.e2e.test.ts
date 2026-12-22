import { afterEach, describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCanonicalProject } from './helpers/canonical.js';
import { runCli } from './helpers/run-cli.js';
import { cleanup } from './helpers/setup.js';

function read(projectDir: string, relativePath: string): string {
  return readFileSync(join(projectDir, relativePath), 'utf-8');
}

function listFiles(dir: string, base = ''): string[] {
  const root = base ? join(dir, base) : dir;
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) return listFiles(dir, rel);
    return [rel];
  });
}

describe('cline content contract', () => {
  let projectDir = '';

  afterEach(() => {
    if (projectDir) cleanup(projectDir);
    projectDir = '';
  });

  it('generates cline-native files with documented content shapes', async () => {
    projectDir = createCanonicalProject(`version: 1
targets:
  - cline
features:
  - rules
  - commands
  - agents
  - skills
  - mcp
  - hooks
  - ignore
`);

    const generateResult = await runCli('generate --targets cline', projectDir);
    expect(generateResult.exitCode, generateResult.stderr).toBe(0);
    const generatedPaths = listFiles(projectDir)
      .filter((path) => path !== 'agentsmesh.yaml')
      .filter((path) => !path.startsWith('.agentsmesh/'))
      .filter((path) => !path.startsWith('.agentsmeshcache'))
      .sort();
    expect(generatedPaths).toEqual([
      '.cline/agents/code-reviewer.yaml',
      '.cline/agents/researcher.yaml',
      '.cline/hooks/PostToolUse.cjs',
      '.cline/rules/typescript.md',
      '.cline/skills/api-generator/SKILL.md',
      '.cline/skills/api-generator/references/route-checklist.md',
      '.cline/skills/api-generator/template.ts',
      '.clineignore',
      '.clinerules/workflows/review.md',
      'AGENTS.md',
    ]);

    const agentsRoot = read(projectDir, 'AGENTS.md');
    expect(agentsRoot).toContain('# Standards');

    const scopedRule = read(projectDir, '.cline/rules/typescript.md');
    expect(scopedRule).toContain('description: TypeScript specific rules');
    expect(scopedRule).toContain('paths:');
    expect(scopedRule).toContain('src/**/*.ts');

    const workflow = read(projectDir, '.clinerules/workflows/review.md');
    expect(workflow).toContain('Code review');
    expect(workflow).toContain('Review current changes for quality.');

    const skill = read(projectDir, '.cline/skills/api-generator/SKILL.md');
    expect(skill).toContain('name: api-generator');
    expect(skill).toContain('description: Generate API endpoints');
    expect(skill).toContain('# API Generator');
    const skillReference = read(
      projectDir,
      '.cline/skills/api-generator/references/route-checklist.md',
    );
    expect(skillReference).toContain('# Route Checklist');
    const skillTemplate = read(projectDir, '.cline/skills/api-generator/template.ts');
    expect(skillTemplate).toContain("import { z } from 'zod';");
    expect(skillTemplate).toContain('export const createRouteSchema = z.object');

    expect(read(projectDir, '.cline/agents/code-reviewer.yaml')).toBe(
      [
        '---',
        'name: code-reviewer',
        'description: Code review specialist',
        'x-agentsmesh-model: sonnet',
        'tools:',
        '  - read_files',
        '  - search_codebase',
        'x-agentsmesh-tools:',
        '  - Read',
        '  - Glob',
        '  - Grep',
        'maxIterations: 10',
        'x-agentsmesh-permission-mode: ask',
        '---',
        '',
        'You are a code reviewer.',
      ].join('\n'),
    );
    expect(read(projectDir, '.cline/agents/researcher.yaml')).toBe(
      [
        '---',
        'name: researcher',
        'description: Research documentation and summarize findings',
        'x-agentsmesh-model: haiku',
        'tools:',
        '  - read_files',
        '  - fetch_web_content',
        'x-agentsmesh-tools:',
        '  - Read',
        '  - WebSearch',
        '  - WebFetch',
        'maxIterations: 5',
        'x-agentsmesh-disallowed-tools:',
        '  - Write',
        '  - Edit',
        '---',
        '',
        'You are a research specialist. Find primary-source documentation, summarize the',
        'constraints, and cite the exact docs that justify the recommendation.',
      ].join('\n'),
    );

    const marker = '// agentsmesh-hook-v2: ';
    const [firstLine = ''] = read(projectDir, '.cline/hooks/PostToolUse.cjs').split('\n');
    expect(firstLine.slice(0, marker.length)).toBe(marker);
    expect(JSON.parse(firstLine.slice(marker.length))).toEqual({
      event: 'PostToolUse',
      entries: [{ matcher: 'Write|Edit', command: 'prettier --write $FILE_PATH' }],
    });

    const ignore = read(projectDir, '.clineignore');
    expect(ignore).toContain('node_modules');
    expect(ignore).toContain('dist');
  });
});
