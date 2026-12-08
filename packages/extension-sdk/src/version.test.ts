import { describe, expect, it } from 'vitest';
import {
  compareVersions,
  isCompatibleEngine,
  isValidRange,
  parseVersion,
  satisfies,
} from './version';

describe('版と互換範囲', () => {
  it('版を読み、新旧を比べる（試験版は正式版より前）', () => {
    expect(parseVersion('1.2.3')).toEqual({ major: 1, minor: 2, patch: 3, prerelease: [] });
    expect(parseVersion('1.2')).toBeNull();
    expect(parseVersion('01.2.3')).toBeNull();
    expect(compareVersions('1.10.0', '1.9.9')).toBe(1);
    expect(compareVersions('1.0.0-beta.2', '1.0.0-beta.10')).toBe(-1);
    expect(compareVersions('1.0.0-rc.1', '1.0.0')).toBe(-1);
    expect(compareVersions('2.0.0', '2.0.0+build.5')).toBe(0);
  });

  it('npm と同じ書き方の範囲を判定する', () => {
    const cases: [string, string, boolean][] = [
      ['1.4.2', '^1.0.0', true],
      ['2.0.0', '^1.0.0', false],
      ['0.2.9', '^0.2.3', true],
      ['0.3.0', '^0.2.3', false],
      ['0.0.4', '^0.0.3', false],
      ['1.2.9', '~1.2.3', true],
      ['1.3.0', '~1.2.3', false],
      ['1.5.0', '>=1.0.0 <2.0.0', true],
      ['2.0.0', '>=1.0.0 <2.0.0', false],
      ['1.9.0', '1.x', true],
      ['3.1.0', '^1.0.0 || ^3.0.0', true],
      ['5.0.0', '*', true],
      ['1.0.0', '1.0.0', true],
      ['1.0.1', '=1.0.0', false],
      ['1.2.0', '> 1.1', true],
      ['1.1.9', '> 1.1', false],
      ['1.0.0-beta.1', '^1.0.0', false],
      ['1.0.0-beta.2', '>=1.0.0-beta.1', true],
    ];
    for (const [v, r, want] of cases) expect(satisfies(v, r), `${v} ${r}`).toBe(want);
  });

  it('読めない範囲は不正として扱い、互換としない', () => {
    expect(isValidRange('^1.0.0')).toBe(true);
    expect(isValidRange('')).toBe(false);
    expect(isValidRange('latest')).toBe(false);
    expect(isValidRange('^1.0.0 ||')).toBe(false);
    expect(satisfies('1.0.0', 'latest')).toBe(false);
    expect(isCompatibleEngine('^1.0.0', '1.0.0')).toBe(true);
    expect(isCompatibleEngine('^2.0.0', '1.0.0')).toBe(false);
    expect(isCompatibleEngine('^1.1.0', '1.0.0')).toBe(false);
  });
});
