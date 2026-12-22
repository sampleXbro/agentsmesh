import { describe, expect, it } from 'vitest';
import {
  toCanonicalTools,
  toClineTools,
  toolsWithoutClineId,
} from '../../../../src/targets/cline/tool-names.js';

describe('Cline tool names', () => {
  it('maps Claude names to every SDK tool that does the same', () => {
    expect(toClineTools(['Read', 'Grep', 'Bash', 'WebFetch', 'Skill'])).toEqual([
      'read_files',
      'search_codebase',
      'run_commands',
      'fetch_web_content',
      'skills',
    ]);
    expect(toClineTools(['Edit', 'Write'])).toEqual(['editor', 'apply_patch']);
  });

  it('keeps Cline ids and leaves out what Cline cannot limit or does not have', () => {
    const tools = ['read_files', 'submit_and_exit', 'Bash(git *)', 'Glob', 'toString'];
    expect(toClineTools(tools)).toEqual(['read_files', 'submit_and_exit']);
    expect(toolsWithoutClineId(tools)).toEqual(['Bash(git *)', 'Glob', 'toString']);
  });

  it('maps SDK and older ids back, and keeps names it does not know', () => {
    expect(toCanonicalTools(['read_files', 'read_file', 'editor', 'apply_patch'])).toEqual([
      'Read',
      'Edit',
      'Write',
    ]);
    expect(toCanonicalTools(['ask_question', 'Grep', 'toString'])).toEqual([
      'ask_question',
      'Grep',
      'toString',
    ]);
  });
});
