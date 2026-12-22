/** Without a lock or a record, importing hooks must not drop any canonical hook. */
import { describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { useTempProject } from '../../../helpers/temp-project.js';
import { importFrom } from '../../../../src/public/engine.js';
import type { TargetLayoutScope } from '../../../../src/targets/catalog/target-descriptor.js';
import { buildDispatcher } from '../../../../src/targets/cline/hook-runner.js';

const HOOKS = '.agentsmesh/hooks.yaml';
const project = useTempProject('am-keep-hooks-');

const guard = { type: 'command', command: 'guard' } as const;
const imported = { matcher: 'Bash', ...guard } as const;
const groups = { PreToolUse: [{ matcher: 'Bash', hooks: [guard] }] };
const antigravity = { mine: { PreToolUse: [{ matcher: 'run_command', hooks: [guard] }] } };

const TOOLS: ReadonlyArray<readonly [string, TargetLayoutScope, string, unknown]> = [
  ['factory-droid', 'project', '.factory/hooks.json', groups],
  ['factory-droid', 'global', '.factory/hooks.json', groups],
  ['trae', 'project', '.trae/hooks.json', { version: 1, hooks: groups }],
  ['trae', 'global', '.trae/hooks.json', { version: 1, hooks: groups }],
  ['deepagents-cli', 'project', '.deepagents/hooks.json', { hooks: groups }],
  ['deepagents-cli', 'global', '.deepagents/hooks.json', { hooks: groups }],
  ['antigravity', 'project', '.agents/hooks.json', antigravity],
  ['antigravity', 'global', '.gemini/config/hooks.json', antigravity],
  [
    'kiro',
    'project',
    '.kiro/hooks/mine.json',
    {
      version: 'v1',
      hooks: [{ name: 'mine', trigger: 'PreToolUse', matcher: 'Bash', action: guard }],
    },
  ],
  ['cline', 'project', '.cline/hooks/PreToolUse.cjs', buildDispatcher('PreToolUse', [imported])],
];

describe('hook importers', () => {
  it.each(TOOLS)(
    'of %s keep what the tool never had in %s scope',
    async (id, scope, path, file) => {
      const kept = {
        PreToolUse: [{ matcher: '*', type: 'prompt', command: 'Think', prompt: 'Think' }],
        WorktreeCreate: [{ matcher: '*', command: 'prepare' }],
      };
      const other = { matcher: 'Bash', command: 'other' };
      project.write(HOOKS, stringify({ ...kept, PreToolUse: [other, ...kept.PreToolUse] }));
      project.write(path, typeof file === 'string' ? file : JSON.stringify(file));

      await importFrom(id, { root: project.root(), scope });

      expect(parse(project.read(HOOKS))).toEqual({
        PreToolUse: [imported, other, ...kept.PreToolUse],
        WorktreeCreate: kept.WorktreeCreate,
      });
    },
  );
});
