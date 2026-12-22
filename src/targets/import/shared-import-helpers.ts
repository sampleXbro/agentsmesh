export function toGlobsArray(v: unknown): string[] {
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string');
  if (typeof v === 'string') return v ? [v] : [];
  return [];
}

/** Split documented comma-separated glob fields without breaking brace expansion
 * (e.g. *.{ts,tsx}) or treating an escaped comma as a separator. */
export function toCommaSeparatedGlobs(value: unknown): string[] {
  if (typeof value !== 'string') return toGlobsArray(value);
  let braces = 0;
  let brackets = 0;
  let escaped = false;
  let start = 0;
  const patterns: string[] = [];
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === '\\') {
      escaped = true;
      continue;
    }
    if (char === '[') brackets++;
    if (char === ']' && brackets) brackets--;
    if (!brackets && char === '{') braces++;
    if (!brackets && char === '}' && braces) braces--;
    if (char === ',' && !braces && !brackets) {
      patterns.push(value.slice(start, i).trim());
      start = i + 1;
    }
  }
  patterns.push(value.slice(start).trim());
  return patterns.filter(Boolean);
}

export function toToolsArray(v: unknown): string[] {
  if (Array.isArray(v)) {
    return v
      .filter((x): x is string => typeof x === 'string')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (typeof v === 'string') {
    return v
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

export function toStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : [];
}

export function toStringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

/** Delete `undefined`-valued keys in place; returns the same record. */
export function pruneUndefined(record: Record<string, unknown>): Record<string, unknown> {
  for (const key of Object.keys(record)) {
    if (record[key] === undefined) delete record[key];
  }
  return record;
}

/**
 * Refuse a native agent that may use no tool at all: canonical reads an empty
 * list as "no limit", so the import would open every tool to it.
 */
export function assertAllowsSomeTool(tools: readonly string[] | undefined): void {
  if (tools?.length !== 0) return;
  throw new Error(
    'its empty "tools" list allows no tool, but in a canonical agent it would allow every tool',
  );
}
