/**
 * A merger hands the user's file back as it is when it cannot read it. That must
 * not pass for "up to date": canonical settings are then missing from the tool.
 */

import { extname } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parse as parseToml } from 'smol-toml';
import { isMap, parseDocument } from 'yaml';
import { parseJsoncObject } from '../../utils/text/jsonc-object.js';
import type { GenerateResult } from '../result-types.js';

type Remerge = (base: string) => string;

/** A merger throws it when it can read the user's file but not edit it safely; the message is the reason. */
export class LeaveFileAloneError extends Error {}

function parses(parse: () => unknown): boolean {
  try {
    parse();
    return true;
  } catch {
    return false;
  }
}

function jsonProblem(existing: string, remerge: Remerge): string | null {
  const value = parseJsoncObject(existing);
  if (value === null) {
    return parses(() => JSON.parse(existing)) ? 'does not hold a JSON object' : 'is not valid JSON';
  }
  if (parses(() => JSON.parse(existing))) return null;
  // Some mergers keep comments. This one does if it has nothing to add here either.
  const merged = parseJsoncObject(remerge(JSON.stringify(value)));
  return isDeepStrictEqual(merged, value) ? null : 'comments';
}

/** Big integers are valid TOML, though JavaScript numbers cannot hold them. */
export function isToml(text: string): boolean {
  return parses(() => parseToml(text, { integersAsBigInt: true }));
}

function yamlProblem(existing: string): string | null {
  const { errors, contents } = parseDocument(existing);
  if (errors.length > 0) return 'is not valid YAML';
  return contents === null || isMap(contents) ? null : 'does not hold a YAML map';
}

/** `generated` tells the format of a file whose name has no extension. */
function problemOf(
  path: string,
  existing: string,
  generated: string,
  remerge: Remerge,
): string | null {
  switch (extname(path)) {
    case '.json':
    case '.jsonc':
      return jsonProblem(existing, remerge);
    case '.yml':
    case '.yaml':
      return yamlProblem(existing);
    case '.toml':
      return isToml(existing) ? null : 'is not valid TOML';
    case '':
      return isMap(parseDocument(generated).contents) ? yamlProblem(existing) : null;
    default:
      return null;
  }
}

function fixIt(path: string, problem: string): string {
  return `${path} ${problem}, so agentsmesh left it as it is. Fix it, then generate again.`;
}

/** The user's value at `key` is not the object agentsmesh has to add entries to. */
export function notAnObject(path: string, key: string): LeaveFileAloneError {
  return new LeaveFileAloneError(fixIt(path, `has an "${key}" value that is not an object`));
}

/**
 * For an emitter that reads the user's file itself and gave up on it: the skipped
 * result, or nothing when the file is fine and there was only nothing to write.
 */
export function reportUnreadable(
  target: string,
  path: string,
  existing: string | null,
): GenerateResult[] {
  const problem = existing === null ? null : problemOf(path, existing, '', (base) => base);
  if (problem === null) return [];
  return [{ target, path, content: '', status: 'skipped', skipReason: fixIt(path, problem) }];
}

/**
 * Why a merge changed nothing in `existing`, or undefined when it is up to date.
 *
 * @param generated - What was to be merged into it
 * @param remerge - The same merge with another base
 */
export function leftAloneReason(
  path: string,
  existing: string,
  generated: string,
  remerge: Remerge,
): string | undefined {
  const problem = problemOf(path, existing, generated, remerge);
  if (problem === null) return undefined;
  return problem === 'comments'
    ? `${path} has comments or trailing commas, which agentsmesh would lose, so it left the file as it is. Remove them, then generate again.`
    : fixIt(path, problem);
}
