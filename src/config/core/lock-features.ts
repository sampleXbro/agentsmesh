/** `collaboration.lock_features`: which canonical files belong to a locked feature. */

const FEATURE_PATTERNS: Record<string, (path: string) => boolean> = {
  rules: (path) => path.startsWith('rules/'),
  commands: (path) => path.startsWith('commands/'),
  agents: (path) => path.startsWith('agents/'),
  skills: (path) => /^skills\/[^/]+\/.+$/.test(path),
  mcp: (path) => path === 'mcp.json',
  permissions: (path) => path === 'permissions.yaml',
  hooks: (path) => path === 'hooks.yaml',
  ignore: (path) => path === 'ignore',
};

export function detectLockedFeatureViolations(
  lockChecksums: Record<string, string>,
  currentChecksums: Record<string, string>,
  lockFeatures: string[],
): string[] {
  if (lockFeatures.length === 0) return [];

  const matchers = lockFeatures
    .map((feature) => FEATURE_PATTERNS[feature])
    .filter((matcher): matcher is (path: string) => boolean => matcher !== undefined);

  if (matchers.length === 0) return [];

  const allPaths = new Set([...Object.keys(lockChecksums), ...Object.keys(currentChecksums)]);
  const violations: string[] = [];

  for (const path of allPaths) {
    if (!matchers.some((matcher) => matcher(path))) continue;
    if (lockChecksums[path] !== currentChecksums[path]) violations.push(path);
  }

  return violations;
}
