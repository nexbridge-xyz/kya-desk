/** Arguments of evidence:export. */
export interface ExportArgs {
  agent: number;
  out: string;
  log: string;
  /**
   * Evidence files the log does not hold, copied into the pack byte for byte: for example a record
   * of transfers sent by hand after a drill. JSON under evidence/, never evidence/local/.
   */
  attach: string[];
}

function value(argv: readonly string[], flag: string): string | undefined {
  const i = argv.indexOf(flag);
  if (i === -1) return undefined;
  const v = argv[i + 1];
  if (v === undefined || v.startsWith('--')) throw new Error(`${flag} needs a value`);
  return v;
}

function values(argv: readonly string[], flag: string): string[] {
  return argv.flatMap((a, i) => {
    if (a !== flag) return [];
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Error(`${flag} needs a value`);
    return [v];
  });
}

export function exportArgs(argv: readonly string[]): ExportArgs {
  const agent = value(argv, '--agent');
  const out = value(argv, '--out');
  if (!agent || !out) throw new Error('usage: evidence:export --agent <number> --out <dir>');
  if (!/^\d{1,9}$/.test(agent)) throw new Error('--agent takes an agent number, e.g. 1679');
  const attach = values(argv, '--attach');
  for (const a of attach) {
    const parts = a.split('/');
    if (
      !/^evidence\/[\w./-]+\.json$/.test(a) ||
      parts[1] === 'local' ||
      parts.some((p) => p === '' || p === '.' || p === '..')
    ) {
      throw new Error(`--attach takes a JSON file under evidence/, not evidence/local/: ${a}`);
    }
  }
  return {
    agent: Number(agent),
    out,
    log: value(argv, '--log') ?? 'evidence/desk-log.jsonl',
    attach,
  };
}
