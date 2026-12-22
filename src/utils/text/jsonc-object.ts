import { parse, type ParseError } from 'jsonc-parser';
import { isRecord } from '../types/guards.js';
import { stripJsonComments } from './json-comments.js';

/**
 * Read a config file that may hold comments and trailing commas. A blank file, or
 * one with comments only, is an empty object. Null when it is no JSON object.
 */
export function parseJsoncObject(text: string): Record<string, unknown> | null {
  if (stripJsonComments(text).trim() === '') return {};
  const errors: ParseError[] = [];
  const parsed: unknown = parse(text, errors, { allowTrailingComma: true });
  return errors.length === 0 && isRecord(parsed) ? parsed : null;
}
