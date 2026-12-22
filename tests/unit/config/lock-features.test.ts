import { describe, expect, it } from 'vitest';
import { detectLockedFeatureViolations } from '../../../src/config/core/lock-features.js';

const PATHS: Record<string, string> = {
  rules: 'rules/typescript.md',
  commands: 'commands/deploy.md',
  agents: 'agents/reviewer.md',
  skills: 'skills/qa/SKILL.md',
  mcp: 'mcp.json',
  permissions: 'permissions.yaml',
  hooks: 'hooks.yaml',
  ignore: 'ignore',
};
const EVERY_FILE_CHANGED = Object.fromEntries(Object.values(PATHS).map((path) => [path, 'new']));

describe('detectLockedFeatureViolations', () => {
  it.each(Object.entries(PATHS))('locking %s covers %s and nothing else', (feature, path) => {
    expect(detectLockedFeatureViolations({}, EVERY_FILE_CHANGED, [feature])).toEqual([path]);
  });

  it('ignores a feature name it does not know', () => {
    expect(detectLockedFeatureViolations({}, EVERY_FILE_CHANGED, ['unknown'])).toEqual([]);
  });
});
