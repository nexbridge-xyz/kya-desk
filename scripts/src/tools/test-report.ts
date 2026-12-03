/**
 * Runs the unit tests and keeps the result as evidence: evidence/tests/unit-tests.json.
 *
 *   pnpm test:report
 *
 * The file lists every test with its outcome, the commit it ran on and whether the working tree
 * had uncommitted changes. Paths are relative to the repository; nothing else about the machine
 * is kept.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { REPO_ROOT, evidenceDir } from '../lib/env.js';

interface VitestJson {
  numTotalTests: number;
  numPassedTests: number;
  numFailedTests: number;
  numPendingTests: number;
  success: boolean;
  testResults: Array<{
    name: string;
    status: string;
    assertionResults: Array<{ ancestorTitles: string[]; title: string; status: string }>;
  }>;
}

const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' }).trim();

const raw = path.join(tmpdir(), `kya-desk-vitest-${process.pid}.json`);
const run = spawnSync(
  path.join(REPO_ROOT, 'node_modules/.bin/vitest'),
  ['run', '--project', 'unit', '--reporter=json', `--outputFile=${raw}`],
  { cwd: REPO_ROOT, encoding: 'utf8' },
);
const result = JSON.parse(readFileSync(raw, 'utf8')) as VitestJson;
rmSync(raw, { force: true });

const report = {
  ranAt: new Date().toISOString(),
  commit: git('rev-parse', 'HEAD'),
  uncommittedChanges: git('status', '--porcelain').length > 0,
  vitest: execFileSync(path.join(REPO_ROOT, 'node_modules/.bin/vitest'), ['--version'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  }).trim(),
  passed: result.success,
  totals: {
    files: result.testResults.length,
    tests: result.numTotalTests,
    passed: result.numPassedTests,
    failed: result.numFailedTests,
    skipped: result.numPendingTests,
  },
  files: result.testResults
    .map((f) => ({
      file: path.relative(REPO_ROOT, f.name),
      tests: f.assertionResults.map((t) => ({
        name: [...t.ancestorTitles, t.title].join(' > '),
        status: t.status,
      })),
    }))
    .sort((a, b) => a.file.localeCompare(b.file)),
};

const text = JSON.stringify(report, null, 2) + '\n';
if (text.includes(REPO_ROOT) || text.includes(path.dirname(REPO_ROOT))) {
  throw new Error('the report still contains a local path; not writing it');
}
mkdirSync(evidenceDir('tests'), { recursive: true });
const file = evidenceDir('tests', 'unit-tests.json');
writeFileSync(file, text);
console.log(
  `${report.totals.passed} of ${report.totals.tests} tests passed in ${report.totals.files} files (commit ${report.commit.slice(0, 7)}${report.uncommittedChanges ? ', with uncommitted changes' : ''}). Wrote ${path.relative(REPO_ROOT, file)}.`,
);
if (run.status !== 0 || !report.passed) process.exitCode = 1;
