/** `~/.rovodev/config.yml` as a YAML document, so user comments and order survive. */

import { isMap, parseDocument, YAMLMap, type Document } from 'yaml';
import { isRecord } from '../../utils/types/guards.js';

export interface RovoConfig {
  readonly doc: Document;
  /** The values Rovo Dev sees, with aliases and merge keys (`<<`) resolved. */
  readonly values: Record<string, unknown>;
}

export const TOOLS_PATH: readonly string[] = ['toolPermissions', 'tools'];
export const BASH_PATH: readonly string[] = ['toolPermissions', 'bash'];

/** The parsed config, or null when it is not a YAML map that is safe to edit. */
export function parseRovoConfig(text: string): RovoConfig | null {
  const doc: Document = parseDocument(text, { merge: true });
  if (doc.errors.length > 0) return null;
  doc.contents ??= new YAMLMap(doc.schema);
  if (!isMap(doc.contents)) return null;
  try {
    const values: unknown = doc.toJS();
    return isRecord(values) ? { doc, values } : null;
  } catch {
    return null;
  }
}

export function valueAt(values: unknown, path: readonly string[]): unknown {
  return path.reduce((value, key) => (isRecord(value) ? value[key] : undefined), values);
}

/** Make every step of `path` a map of its own, expanding an alias or an inherited value. */
export function ensureMap({ doc, values }: RovoConfig, path: readonly string[]): void {
  for (let depth = 1; depth <= path.length; depth += 1) {
    const at = path.slice(0, depth);
    if (isMap(doc.getIn(at, true))) continue;
    const value = valueAt(values, at);
    doc.setIn(at, doc.createNode(isRecord(value) ? value : {}));
  }
}
