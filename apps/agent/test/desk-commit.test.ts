/** The rule for writing to the Desk: clean, contained in main, containing the already_listed fix. */
import { describe, expect, it } from 'vitest';
import { ALREADY_LISTED_FIX, deskWritable, gitIsAncestor } from '../src/desk-commit.js';

// A toy history: b00b35f → b3acdaa → b9ff3b8 on main; c15c2aa only on fallback-cis2, after
// b00b35f; f00dbad is a branch that never merged.
const order = ['b00b35f', 'b3acdaa', 'b9ff3b8'];
const inMain = (c: string) => order.findIndex((x) => c.startsWith(x));
const isAncestor = (a: string, d: string) => {
  if (d === 'main') return inMain(a) >= 0;
  if (d === 'fallback-cis2') return inMain(a) >= 0 || a === 'c15c2aa';
  if (a === ALREADY_LISTED_FIX && d === 'c15c2aa') return true;
  const ia = inMain(a);
  const id = inMain(d);
  return ia >= 0 && id >= 0 && ia <= id;
};

describe('deskWritable', () => {
  it('accepts a clean Desk on any main commit at or after the fix', () => {
    expect(deskWritable({ commit: 'b9ff3b8d85cc', dirty: false }, isAncestor)).toEqual({
      ok: true,
      commit: 'b9ff3b8d85cc',
    });
    expect(deskWritable({ commit: ALREADY_LISTED_FIX, dirty: false }, isAncestor).ok).toBe(true);
  });

  it('refuses local changes, a commit outside main and a missing commit', () => {
    expect(deskWritable({ commit: 'b9ff3b8', dirty: true }, isAncestor)).toMatchObject({
      ok: false,
      reason: /local changes/,
    });
    expect(deskWritable({ commit: 'f00dbad', dirty: false }, isAncestor)).toMatchObject({
      ok: false,
      reason: /neither main nor fallback-cis2 contains/,
    });
    expect(deskWritable({ dirty: false }, isAncestor)).toMatchObject({ ok: false });
  });

  it('accepts a clean Desk on fallback-cis2 after the fix', () => {
    expect(deskWritable({ commit: 'c15c2aa', dirty: false }, isAncestor).ok).toBe(true);
  });

  it('refuses a main commit before the already_listed fix', () => {
    const before = (a: string, d: string) =>
      d === 'main' || d === 'fallback-cis2' ? true : a !== ALREADY_LISTED_FIX;
    expect(deskWritable({ commit: 'b05d239', dirty: false }, before)).toMatchObject({
      ok: false,
      reason: /predates the already_listed fix/,
    });
  });

  it('checks real history with git merge-base', () => {
    const git = gitIsAncestor();
    expect(git(ALREADY_LISTED_FIX, 'main')).toBe(true);
    expect(git('b9ff3b8', ALREADY_LISTED_FIX)).toBe(false);
    expect(git('0000000000000000000000000000000000000000', 'main')).toBe(false);
  });
});
