import { describe, expect, it } from 'vitest';
import {
  installedByRecord,
  NEVER_INSTALLED,
} from '../../../../src/targets/import/installed-hooks.js';
import { useTempProject } from '../../../helpers/temp-project.js';

const project = useTempProject('am-installed-hooks-');

describe('installedByRecord', () => {
  it.each([
    ['is broken', '{ broken'],
    ['holds a list', '[]'],
  ])('proves nothing when the ownership record %s', async (_name, record) => {
    project.write('record.json', record);
    expect(await installedByRecord(project.root(), 'record.json', () => ({}))).toBe(
      NEVER_INSTALLED,
    );
  });

  it('proves nothing without a record', async () => {
    expect(await installedByRecord(project.root(), 'record.json', () => ({}))).toBe(
      NEVER_INSTALLED,
    );
  });
});
