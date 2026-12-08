/**
 * The latest drill record, the transfers sent by hand after it, and the latest census summary, for
 * desk-web. Only files directly in evidence/ whose names match are read; subdirectories,
 * evidence/local/ among them, never are.
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { AfterDrillTransfers, AfterDrillTransfersFile, DrillRecord } from '@kya-desk/kya-core';

const DRILL = /^drill-\d{4}-\d{2}-\d{2}T[\d-]+Z\.json$/;
const AFTER_DRILL = /^after-drill-transfers-\d{4}-\d{2}-\d{2}T[\d-]+Z\.json$/;
const CENSUS = /^census-\d{4}-\d{2}-\d{2}\.json$/;

/** Matching file names, oldest first: names hold the date or start time, so they sort in time order. */
function matching(dir: string, pattern: RegExp): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && pattern.test(e.name))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

/** The newest matching file. */
function latest(dir: string, pattern: RegExp): string | undefined {
  const name = matching(dir, pattern).at(-1);
  return name ? path.join(dir, name) : undefined;
}

const readJson = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8')) as T;

export function latestDrill(dir: string): DrillRecord | null {
  const file = latest(dir, DRILL);
  return file ? readJson<DrillRecord>(file) : null;
}

/**
 * GET /kya/drill: the latest drill record, and the records of transfers sent by hand after that
 * drill, which name its file (oldest first). The drill record is served as written; the transfers
 * are not steps of it.
 */
export function drillAnswer(dir: string): {
  record: DrillRecord | null;
  afterDrill: AfterDrillTransfersFile[];
} {
  const file = latest(dir, DRILL);
  if (!file) return { record: null, afterDrill: [] };
  const drillName = path.basename(file);
  const afterDrill = matching(dir, AFTER_DRILL)
    .map((name) => ({ name, rec: readJson<AfterDrillTransfers>(path.join(dir, name)) }))
    .filter(
      ({ rec }) =>
        rec.kind === 'after-drill-transfers' &&
        typeof rec.drill === 'string' &&
        path.posix.basename(rec.drill) === drillName,
    )
    .map(({ name, rec }) => ({ ...rec, file: `evidence/${name}` }));
  return { record: readJson<DrillRecord>(file), afterDrill };
}

export function latestCensus(dir: string): Record<string, unknown> | null {
  const file = latest(dir, CENSUS);
  return file
    ? { file: `evidence/${path.basename(file)}`, ...readJson<Record<string, unknown>>(file) }
    : null;
}
