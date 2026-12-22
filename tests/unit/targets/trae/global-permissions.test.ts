import { AB_PERMISSIONS } from '../../../../src/core/canonical-paths.js';
import { describe, it, expect, afterEach } from 'vitest';
import { join } from 'node:path';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { parse as parseYaml } from 'yaml';
import type { CanonicalFiles, ImportResult, Permissions } from '../../../../src/core/types.js';
import {
  generateTraeGlobalPermissions,
  importTraeGlobalPermissions,
  serializeTraePermissions,
} from '../../../../src/targets/trae/global-permissions.js';
import { TRAE_GLOBAL_PERMISSIONS_FILE } from '../../../../src/targets/trae/constants.js';

const FEATURES = new Set(['permissions']);
let root = '';

function setup(files: Record<string, string> = {}): string {
  root = join(tmpdir(), `trae-perms-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, rel);
    mkdirSync(join(abs, '..'), { recursive: true });
    writeFileSync(abs, content, 'utf-8');
  }
  mkdirSync(root, { recursive: true });
  return root;
}

function canonical(permissions: Permissions | null): CanonicalFiles {
  return {
    rules: [],
    commands: [],
    agents: [],
    skills: [],
    mcp: null,
    permissions,
    hooks: null,
    ignore: [],
  };
}

function parsed(content: string): Record<string, never> {
  return JSON.parse(content) as Record<string, never>;
}

afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = '';
});

describe('serializeTraePermissions', () => {
  it('creates only the containers it needs, with no invented policy keys', () => {
    const content = serializeTraePermissions(
      { allow: ['Bash(npm run test:*)', 'Read(./docs)'], deny: ['Bash(curl:*)'] },
      null,
    );

    expect(content).not.toBeNull();
    const json = JSON.parse(content!) as Record<string, never>;
    expect(Object.keys(json)).toEqual(['customProfiles', 'resourceAuthorization']);
    expect(json).toEqual({
      customProfiles: {
        defaultCustomProfile: {
          approval: {
            commandRules: {
              'npm run test *': { approval: 'allow' },
              'curl *': { approval: 'deny' },
            },
          },
        },
      },
      resourceAuthorization: { filesystem: { readOnly: ['./docs'] } },
    });
    expect(content!.endsWith('\n')).toBe(true);
  });

  it('keeps every key of an existing file that agentsmesh does not own', () => {
    const existing = JSON.stringify({
      customProfiles: {
        defaultCustomProfile: {
          displayName: 'mine',
          approval: {
            reviewer: 'agent',
            sceneRules: { shellFileProtection: true },
            commandRules: { regex: { '^ls': { approval: 'allow' } } },
            mcpRules: { 'server/tool': { approval: 'ask' } },
          },
        },
        otherProfile: { displayName: 'other' },
      },
      resourceAuthorization: { network: { allow: ['example.com'], deny: [] } },
      unrelatedTopLevel: true,
    });

    const json = parsed(serializeTraePermissions({ allow: ['Bash(ls:*)'], deny: [] }, existing)!);

    expect(json).toMatchObject({
      customProfiles: {
        defaultCustomProfile: {
          displayName: 'mine',
          approval: {
            reviewer: 'agent',
            sceneRules: { shellFileProtection: true },
            commandRules: {
              regex: { '^ls': { approval: 'allow' } },
              'ls *': { approval: 'allow' },
            },
            mcpRules: { 'server/tool': { approval: 'ask' } },
          },
        },
        otherProfile: { displayName: 'other' },
      },
      resourceAuthorization: { network: { allow: ['example.com'] } },
      unrelatedTopLevel: true,
    });
  });

  it('preserves sandbox and does not relax a native deny into allow', () => {
    const existing = JSON.stringify({
      customProfiles: {
        defaultCustomProfile: {
          approval: { commandRules: { 'ls *': { approval: 'deny', execEnv: 'sandbox' } } },
        },
      },
    });

    const json = parsed(serializeTraePermissions({ allow: ['Bash(ls:*)'], deny: [] }, existing)!);
    expect(json).toMatchObject({
      customProfiles: {
        defaultCustomProfile: {
          approval: {
            commandRules: { 'ls *': { approval: 'deny', execEnv: 'sandbox' } },
          },
        },
      },
    });
  });

  it('keeps a rule and a folder grant that canonical no longer names', () => {
    const existing = JSON.stringify({
      customProfiles: {
        defaultCustomProfile: {
          approval: { commandRules: { prefix: { curl: { approval: 'allow' } } } },
        },
      },
      resourceAuthorization: { filesystem: { readWrite: ['./src'], readOnly: [] } },
    });

    const json = parsed(serializeTraePermissions({ allow: ['Bash(ls:*)'], deny: [] }, existing)!);
    expect(json).toMatchObject({
      customProfiles: {
        defaultCustomProfile: {
          approval: {
            commandRules: {
              prefix: { curl: { approval: 'allow' } },
              'ls *': { approval: 'allow' },
            },
          },
        },
      },
      resourceAuthorization: { filesystem: { readWrite: ['./src'], readOnly: [] } },
    });
  });

  it('leaves the file alone when canonical manages or grants nothing', () => {
    expect(serializeTraePermissions(null, null)).toBeNull();
    expect(serializeTraePermissions({ allow: [], deny: [] }, '{"unrelated": 1}')).toBeNull();
  });

  it('does not replace a malformed native permissions file', () => {
    expect(serializeTraePermissions({ allow: ['Bash(ls:*)'], deny: [] }, '{broken')).toBeNull();
  });
});

describe('generateTraeGlobalPermissions', () => {
  it('emits the global permission file with a created status', async () => {
    const projectRoot = setup();
    const results = await generateTraeGlobalPermissions(
      canonical({ allow: ['Bash(ls:*)'], deny: [] }),
      projectRoot,
      FEATURES,
    );

    expect(results).toHaveLength(1);
    expect(results[0].target).toBe('trae');
    expect(results[0].path).toBe(TRAE_GLOBAL_PERMISSIONS_FILE);
    expect(results[0].status).toBe('created');
  });

  it('emits nothing when the permissions feature is off', async () => {
    const projectRoot = setup();
    const results = await generateTraeGlobalPermissions(
      canonical({ allow: ['Bash(ls:*)'], deny: [] }),
      projectRoot,
      new Set(['rules']),
    );
    expect(results).toHaveLength(0);
  });

  const guarded: Permissions = { allow: ['Edit(./src)', 'mcp__a__b'], deny: ['Bash(rm:*)'] };
  const inProfile = (approval: unknown): unknown => ({
    customProfiles: { defaultCustomProfile: { approval } },
  });
  const wrongValue = (key: string): string =>
    `TRAE ~/.trae/permission/global.json has a ${key} value agentsmesh cannot add rules to, so canonical permissions are not written. Fix it, then generate again.`;

  it.each([
    [
      '{ // mine\n}',
      'TRAE ~/.trae/permission/global.json is not valid JSON, so canonical permissions are not written. Fix it, then generate again.',
    ],
    [{ customProfiles: [] }, wrongValue('customProfiles')],
    [{ customProfiles: { defaultCustomProfile: 'x' } }, wrongValue('defaultCustomProfile')],
    [inProfile([]), wrongValue('approval')],
    [inProfile({ commandRules: [{ x: 1 }] }), wrongValue('commandRules')],
    [inProfile({ mcpRules: 'x' }), wrongValue('mcpRules')],
    [{ resourceAuthorization: true }, wrongValue('resourceAuthorization')],
    [{ resourceAuthorization: { filesystem: [] } }, wrongValue('filesystem')],
    [{ resourceAuthorization: { filesystem: { readWrite: '/a' } } }, wrongValue('readWrite')],
  ])('reports a file it cannot add rules to: %j', async (native, skipReason) => {
    const content = typeof native === 'string' ? native : JSON.stringify(native);
    const projectRoot = setup({ [TRAE_GLOBAL_PERMISSIONS_FILE]: content });
    expect(await generateTraeGlobalPermissions(canonical(guarded), projectRoot, FEATURES)).toEqual([
      {
        target: 'trae',
        path: TRAE_GLOBAL_PERMISSIONS_FILE,
        content,
        status: 'skipped',
        skipReason,
      },
    ]);
  });

  it.each([
    ['canonical has nothing for the file', '{ broken', { allow: ['Grep'], deny: [] }],
    ['the wrong value is one it does not write', '{"resourceAuthorization":1}', null],
  ])('does not report when %s', async (_label, content, permissions) => {
    const projectRoot = setup({ [TRAE_GLOBAL_PERMISSIONS_FILE]: content });
    const results = await generateTraeGlobalPermissions(
      canonical(permissions ?? { allow: ['Bash(ls)'], deny: [] }),
      projectRoot,
      FEATURES,
    );
    expect(results.map(({ status }) => status)).toEqual(permissions ? [] : ['updated']);
  });

  it('writes into a blank file, a null value, and keeps grants that are no text', async () => {
    for (const [native, readWrite] of [
      [' ', ['./src']],
      [{ customProfiles: null, resourceAuthorization: null }, ['./src']],
      [
        { resourceAuthorization: { filesystem: { readWrite: ['/a', { path: '/b' }] } } },
        ['/a', { path: '/b' }, './src'],
      ],
    ] as const) {
      const content = typeof native === 'string' ? native : JSON.stringify(native);
      const projectRoot = setup({ [TRAE_GLOBAL_PERMISSIONS_FILE]: content });
      const [file] = await generateTraeGlobalPermissions(canonical(guarded), projectRoot, FEATURES);
      expect(JSON.parse(file!.content)).toEqual({
        customProfiles: {
          defaultCustomProfile: {
            approval: {
              commandRules: { 'rm *': { approval: 'deny' } },
              mcpRules: { a__b: { approval: 'allow' } },
            },
          },
        },
        resourceAuthorization: { filesystem: { readWrite } },
      });
    }
  });

  it('emits nothing when there is nothing to write or clear', async () => {
    const projectRoot = setup();
    expect(await generateTraeGlobalPermissions(canonical(null), projectRoot, FEATURES)).toEqual([]);
  });
});

describe('importTraeGlobalPermissions', () => {
  it('writes the Trae rules into canonical permissions', async () => {
    const projectRoot = setup({
      [TRAE_GLOBAL_PERMISSIONS_FILE]: JSON.stringify({
        customProfiles: {
          defaultCustomProfile: {
            approval: { commandRules: { prefix: { 'npm test': { approval: 'allow' } } } },
          },
        },
        resourceAuthorization: { filesystem: { readOnly: ['./docs'] } },
      }),
    });
    const results: ImportResult[] = [];

    await importTraeGlobalPermissions(projectRoot, results);

    expect(results).toEqual([
      {
        fromTool: 'trae',
        fromPath: join(projectRoot, TRAE_GLOBAL_PERMISSIONS_FILE),
        toPath: AB_PERMISSIONS,
        feature: 'permissions',
      },
    ]);
    const canonicalFile = readFileSync(join(projectRoot, AB_PERMISSIONS), 'utf-8');
    expect(parseYaml(canonicalFile)).toEqual({
      allow: ['Bash(npm test:*)', 'Read(./docs)'],
      deny: [],
    });
  });

  it('keeps canonical entries Trae cannot express, plus comments and ask', async () => {
    const projectRoot = setup({
      [TRAE_GLOBAL_PERMISSIONS_FILE]: JSON.stringify({
        customProfiles: {
          defaultCustomProfile: {
            approval: { commandRules: { prefix: { ls: { approval: 'allow' } } } },
          },
        },
      }),
      [AB_PERMISSIONS]:
        '# my rules\nallow:\n  - Grep\n  - Bash(old:*)\ndeny:\n  - Read(./.env)\nask:\n  - WebFetch\n',
    });

    await importTraeGlobalPermissions(projectRoot, []);

    const raw = readFileSync(join(projectRoot, AB_PERMISSIONS), 'utf-8');
    expect(raw).toContain('# my rules');
    expect(parseYaml(raw)).toEqual({
      allow: ['Bash(ls:*)', 'Grep'],
      deny: ['Read(./.env)'],
      ask: ['WebFetch'],
    });
  });

  it('does nothing when the file is missing, unparseable or expresses nothing', async () => {
    const results: ImportResult[] = [];
    await importTraeGlobalPermissions(setup(), results);
    rmSync(root, { recursive: true, force: true });

    await importTraeGlobalPermissions(
      setup({ [TRAE_GLOBAL_PERMISSIONS_FILE]: '{broken' }),
      results,
    );
    rmSync(root, { recursive: true, force: true });

    await importTraeGlobalPermissions(setup({ [TRAE_GLOBAL_PERMISSIONS_FILE]: '{}' }), results);
    expect(results).toHaveLength(0);
  });

  it('keeps the canonical Write() spelling that Trae flattens into readWrite', async () => {
    const projectRoot = setup({
      [TRAE_GLOBAL_PERMISSIONS_FILE]: JSON.stringify({
        resourceAuthorization: { filesystem: { readWrite: ['./src', './tmp'] } },
      }),
      [AB_PERMISSIONS]: 'allow:\n  - Write(./src)\ndeny: []\n',
    });

    await importTraeGlobalPermissions(projectRoot, []);

    expect(parseYaml(readFileSync(join(projectRoot, AB_PERMISSIONS), 'utf-8'))).toEqual({
      allow: ['Write(./src)', 'Edit(./tmp)'],
      deny: [],
    });
  });

  it('starts from a fresh canonical file when the existing one is not a YAML map', async () => {
    const projectRoot = setup({
      [TRAE_GLOBAL_PERMISSIONS_FILE]: JSON.stringify({
        customProfiles: {
          defaultCustomProfile: {
            approval: { commandRules: { exact: { ls: { approval: 'allow' } } } },
          },
        },
      }),
      [AB_PERMISSIONS]: 'allow: [broken\n',
    });

    await importTraeGlobalPermissions(projectRoot, []);

    expect(parseYaml(readFileSync(join(projectRoot, AB_PERMISSIONS), 'utf-8'))).toEqual({
      allow: ['Bash(ls)'],
      deny: [],
    });
  });

  it('round-trips generate -> write -> import -> generate', async () => {
    const permissions: Permissions = {
      allow: ['Bash(npm run test:*)', 'Bash(git status)', 'Read(./docs)', 'Edit(./src)'],
      deny: ['Bash(curl:*)'],
      ask: ['Bash(git push:*)'],
    };
    const first = serializeTraePermissions(permissions, null)!;
    const projectRoot = setup({ [TRAE_GLOBAL_PERMISSIONS_FILE]: first });

    await importTraeGlobalPermissions(projectRoot, []);
    const reimported = parseYaml(
      readFileSync(join(projectRoot, AB_PERMISSIONS), 'utf-8'),
    ) as Permissions;

    expect(serializeTraePermissions(reimported, first)).toBe(first);
  });
});
