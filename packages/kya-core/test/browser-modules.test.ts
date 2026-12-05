/**
 * The modules desk-web imports in the browser (the package's subpath exports other than ".")
 * import nothing from Node and nothing that does: only each other and type-only imports.
 * "./browser" re-exports from deeper modules; browser-entry.test.ts follows its whole graph.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  exports: Record<string, string>;
};
const browserModules = Object.entries(pkg.exports)
  .filter(([subpath]) => subpath !== '.' && subpath !== './browser')
  .map(([, file]) => file.replace('./src/', ''));
const allowed = new Set(browserModules.map((f) => `./${f.replace(/\.ts$/, '.js')}`));

describe('browser modules', () => {
  it('cover config, day, amount and drill-record', () => {
    expect(browserModules.sort()).toEqual(
      ['amount.ts', 'config.ts', 'day.ts', 'drill-record.ts'].sort(),
    );
  });

  for (const file of browserModules) {
    it(`${file} imports only other browser modules, or types`, () => {
      const src = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
      for (const line of src.split('\n').filter((l) => /^import\b/.test(l))) {
        const from = /from '([^']+)'/.exec(line)?.[1] ?? line;
        const typeOnly = line.startsWith('import type ');
        expect(typeOnly ? !from.startsWith('node:') : allowed.has(from), `${file}: ${line}`).toBe(
          true,
        );
      }
      expect(src).not.toMatch(/\brequire\(|from 'node:/);
    });
  }
});
