/** Global rules keep their scope: always-on stays always-on, manual never becomes always-on. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { configSchema } from '../../../../src/config/core/schema.js';
import { loadCanonicalFiles } from '../../../../src/canonical/load/loader.js';
import { generate } from '../../../../src/core/generate/engine.js';
import { importFromCopilot } from '../../../../src/targets/copilot/importer.js';
import { useTempProject } from '../../../helpers/temp-project.js';

const config = configSchema.parse({ version: 1, targets: ['copilot'], features: ['rules'] });

describe('Copilot global rule scope', () => {
  const project = useTempProject('am-copilot-rule-scope-');

  async function generateGlobal(): Promise<string[]> {
    const root = project.root();
    const canonical = await loadCanonicalFiles(root);
    const results = await generate({ config, canonical, projectRoot: root, scope: 'global' });
    for (const { path, content } of results) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
    }
    return results.map(({ path }) => path).sort();
  }

  it('a global `manual` rule is not written', async () => {
    project.write('.agentsmesh/rules/asked.md', '---\ntrigger: manual\n---\n\nOnly when asked.');
    expect(await generateGlobal()).toEqual([]);
  });

  it('a global always-on rule without globs round-trips as `globs: []`', async () => {
    const text = '---\nroot: false\ndescription: Style\nglobs: []\n---\n\nBe brief.';
    project.write('.agentsmesh/rules/style.md', text);
    expect(await generateGlobal()).toEqual(['.copilot/instructions/style.instructions.md']);
    // The marker must also clear globs that were narrowed by hand since then.
    project.write('.agentsmesh/rules/style.md', text.replace('globs: []', 'globs: [old/**]'));
    await importFromCopilot(project.root(), { scope: 'global' });
    expect(project.read('.agentsmesh/rules/style.md')).toBe(text);
  });

  it.each([
    ['a `**` the user wrote', 'applyTo: "**"', ['**']],
    [
      'an applyTo the user narrowed under the marker',
      'applyTo: src/**\nx-agentsmesh-applyTo-default: true',
      ['src/**'],
    ],
  ])('keeps %s', async (_name, frontmatter, globs) => {
    project.write('.copilot/instructions/x.instructions.md', `---\n${frontmatter}\n---\n\nX.`);
    await importFromCopilot(project.root(), { scope: 'global' });
    const { rules } = await loadCanonicalFiles(project.root());
    expect(rules.map((rule) => rule.globs)).toEqual([globs]);
  });
});
