/**
 * The latest drill record and census summary, for desk-web. Only files directly in evidence/
 * whose names match are read; subdirectories, evidence/local/ among them, never are.
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { DrillRecord } from '@kya-desk/kya-core';

const DRILL = /^drill-\d{4}-\d{2}-\d{2}T[\d-]+Z\.json$/;
const CENSUS = /^census-\d{4}-\d{2}-\d{2}\.json$/;

/** The newest matching file: names hold the date or start time, so they sort in time order. */
function latest(dir: string, pattern: RegExp): string | undefined {
  let names: string[];
  try {
    names = readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && pattern.test(e.name))
      .map((e) => e.name);
  } catch {
    return undefined;
  }
  const name = names.sort().at(-1);
  return name ? path.join(dir, name) : undefined;
}

const readJson = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8')) as T;

export function latestDrill(dir: string): DrillRecord | null {
  const file = latest(dir, DRILL);
  return file ? readJson<DrillRecord>(file) : null;
}

export function latestCensus(dir: string): Record<string, unknown> | null {
  const file = latest(dir, CENSUS);
  return file
    ? { file: `evidence/${path.basename(file)}`, ...readJson<Record<string, unknown>>(file) }
    : null;
}
