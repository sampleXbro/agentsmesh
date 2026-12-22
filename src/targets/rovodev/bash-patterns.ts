/** Canonical `Bash(...)` patterns and the escaped regular expressions Rovo Dev matches. */

const PREFIX_END = String.raw`(?:\s+.*)?$`;

/** `Bash(git push:*)` is the prefix `git push`; a bare `Bash` is the empty prefix. */
export interface BashRule {
  readonly command: string;
  readonly prefix: boolean;
}

export function parseBashRule(pattern: string): BashRule | null {
  const name = pattern.trim();
  if (name === 'Bash') return { command: '', prefix: true };
  const match = /^Bash\(([^\r\n]*)\)$/.exec(name);
  if (!match) return null;
  const raw = match[1]!.trim();
  const prefix = raw.endsWith(':*');
  const command = (prefix ? raw.slice(0, -2) : raw).trim();
  return !command || command.includes('*') ? null : { command, prefix };
}

export function bashRegex({ command, prefix }: BashRule): string {
  const escaped = command.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return '^' + escaped + (prefix ? PREFIX_END : '$');
}

/** Every command `rule` matches is also matched by the prefix rule `wider`. */
export function coversRule(wider: BashRule, rule: BashRule): boolean {
  if (!wider.prefix || !rule.command.startsWith(wider.command)) return false;
  return wider.command === '' || /^(?:\s|$)/.test(rule.command.slice(wider.command.length));
}

export function patternFromRegex(expression: string): string | null {
  if (/^[\w.\-/ ]+$/.test(expression) && !expression.includes('.')) return `Bash(${expression})`;
  if (!expression.startsWith('^') || !expression.endsWith('$')) return null;
  const prefix = expression.endsWith(PREFIX_END);
  const end = prefix ? PREFIX_END.length : 1;
  const command = expression.slice(1, -end).replace(/\\(.)/g, '$1');
  const canonical = `Bash(${command}${prefix ? ':*' : ''})`;
  const rule = parseBashRule(canonical);
  return rule && bashRegex(rule) === expression ? canonical : null;
}
