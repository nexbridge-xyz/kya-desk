/** Arguments of evidence:export. */
export interface ExportArgs {
  agent: number;
  out: string;
  log: string;
}

function value(argv: readonly string[], flag: string): string | undefined {
  const i = argv.indexOf(flag);
  if (i === -1) return undefined;
  const v = argv[i + 1];
  if (v === undefined || v.startsWith('--')) throw new Error(`${flag} needs a value`);
  return v;
}

export function exportArgs(argv: readonly string[]): ExportArgs {
  const agent = value(argv, '--agent');
  const out = value(argv, '--out');
  if (!agent || !out) throw new Error('usage: evidence:export --agent <number> --out <dir>');
  if (!/^\d{1,9}$/.test(agent)) throw new Error('--agent takes an agent number, e.g. 1679');
  return { agent: Number(agent), out, log: value(argv, '--log') ?? 'evidence/desk-log.jsonl' };
}
