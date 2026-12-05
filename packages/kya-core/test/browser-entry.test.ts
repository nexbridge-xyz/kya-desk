import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');

/** Drops comments, so a comment that mentions Buffer or process does not count. */
const code = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

/** Relative modules a file loads at run time (type-only imports and exports are erased). */
function runtimeImports(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/^\s*(import|export)\s+(type\s+)?[^;]*?from\s+'([^']+)'/gm)) {
    if (!m[2]) out.push(m[3]!);
  }
  for (const m of text.matchAll(/^\s*import\s+'([^']+)'/gm)) out.push(m[1]!);
  return out;
}

function graph(entry: string): Map<string, string> {
  const seen = new Map<string, string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    const text = code(readFileSync(file, 'utf8'));
    seen.set(file, text);
    for (const spec of runtimeImports(text)) {
      if (spec.startsWith('.'))
        visit(path.resolve(path.dirname(file), spec.replace(/\.js$/, '.ts')));
    }
  };
  visit(entry);
  return seen;
}

describe('the browser entry', () => {
  const files = graph(path.join(SRC, 'browser.ts'));

  it('reaches no Node module, fs, process or Buffer', () => {
    const problems: string[] = [];
    for (const [file, text] of files) {
      const rel = path.relative(SRC, file);
      for (const spec of runtimeImports(text)) {
        if (
          spec.startsWith('node:') ||
          ['fs', 'path', 'crypto', 'os', 'child_process'].includes(spec)
        ) {
          problems.push(`${rel} imports ${spec}`);
        }
      }
      if (/\bprocess\./.test(text)) problems.push(`${rel} uses process`);
      if (/\bBuffer\b/.test(text)) problems.push(`${rel} uses Buffer`);
      if (/\brequire\(/.test(text)) problems.push(`${rel} uses require`);
    }
    expect(problems).toEqual([]);
  });

  it('follows the expected graph, and not card.ts, badge.ts, util/hash.ts or config.ts', () => {
    const rels = [...files.keys()].map((f) => path.relative(SRC, f)).sort();
    expect(rels).toContain('agent-checks.ts');
    expect(rels).toContain('registry/reader.ts');
    expect(rels).toContain('registry/badge-address.ts');
    for (const banned of ['registry/card.ts', 'registry/badge.ts', 'util/hash.ts', 'config.ts']) {
      expect(rels).not.toContain(banned);
    }
  });

  it('the walker would catch a Node import', () => {
    expect(runtimeImports("import { createHash } from 'node:crypto';")).toEqual(['node:crypto']);
    expect(runtimeImports("import type { KyaConfig } from './config.js';")).toEqual([]);
  });
});
