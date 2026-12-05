/**
 * Runs the unit tests and the KYAJPY CIS-2 contract's tests, and keeps the result as evidence:
 * evidence/tests/unit-tests.json.
 *
 *   pnpm test:report
 *
 * The file lists every test with its outcome, the commit it ran on and whether the working tree
 * had uncommitted changes. The contract part runs the documented build
 * (`cargo concordium test --out concordium-out/module.wasm.v1` in contracts/kyajpy-cis2) and records
 * each Rust test, the toolchain and the SHA-256 of the built module. Paths are relative to the repository; nothing else about the machine
 * is kept.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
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

// The contract: the documented build and test command, then the module's hash.
const contractDir = path.join(REPO_ROOT, 'contracts', 'kyajpy-cis2');
const cargo = spawnSync('cargo', ['concordium', 'test', '--out', 'concordium-out/module.wasm.v1'], {
  cwd: contractDir,
  encoding: 'utf8',
});
const cargoOut = `${cargo.stdout}\n${cargo.stderr}`;
const rustTests = [...cargoOut.matchAll(/^test (\S+) \.\.\. (ok|FAILED|ignored)$/gm)].map((m) => ({
  name: m[1]!,
  status: m[2] === 'ok' ? 'passed' : m[2] === 'ignored' ? 'skipped' : 'failed',
}));
const version = (cmd: string, args: string[]) =>
  execFileSync(cmd, args, { cwd: contractDir, encoding: 'utf8' }).trim();
const contract = {
  dir: path.relative(REPO_ROOT, contractDir),
  command: 'cargo concordium test --out concordium-out/module.wasm.v1',
  rustc: version('rustc', ['--version']),
  cargoConcordium: version('cargo', ['concordium', '--version']),
  passed: cargo.status === 0 && rustTests.every((t) => t.status !== 'failed'),
  tests: rustTests,
  moduleSha256: createHash('sha256')
    .update(readFileSync(path.join(contractDir, 'concordium-out', 'module.wasm.v1')))
    .digest('hex'),
};

const text = JSON.stringify({ ...report, contract }, null, 2) + '\n';
if (text.includes(REPO_ROOT) || text.includes(path.dirname(REPO_ROOT))) {
  throw new Error('the report still contains a local path; not writing it');
}
mkdirSync(evidenceDir('tests'), { recursive: true });
const file = evidenceDir('tests', 'unit-tests.json');
writeFileSync(file, text);
console.log(
  `${report.totals.passed} of ${report.totals.tests} tests passed in ${report.totals.files} files; contract: ${contract.tests.filter((t) => t.status === 'passed').length} of ${contract.tests.length} passed, module ${contract.moduleSha256.slice(0, 8)}… (commit ${report.commit.slice(0, 7)}${report.uncommittedChanges ? ', with uncommitted changes' : ''}). Wrote ${path.relative(REPO_ROOT, file)}.`,
);
if (run.status !== 0 || !report.passed || !contract.passed) process.exitCode = 1;
