import { describe, expect, it } from 'vitest';
import { formatBytes, interpolate } from './format';

describe('formatBytes', () => {
  it('uses the unit that suits the size', () => {
    expect(formatBytes(312, 'en')).toBe('1 kB');
    expect(formatBytes(48 * 1024, 'ja')).toBe('48 KB');
    expect(formatBytes(2.44 * 1024 * 1024, 'ja')).toBe('2.4 MB');
    expect(formatBytes(311.7 * 1024 * 1024, 'en')).toBe('312 MB');
  });
});

describe('interpolate', () => {
  it('chooses the Korean particle that follows from the sound before it', () => {
    const ko = (text: string, v: string | number) => interpolate(text, { v }, 'ko');
    expect(ko('버전 {v}을(를) 공개합니다', 5)).toBe('버전 5를 공개합니다');
    expect(ko('버전 {v}을(를) 공개합니다', 6)).toBe('버전 6을 공개합니다');
    expect(ko('공개 #{v}(으)로 되돌립니다', 1)).toBe('공개 #1로 되돌립니다');
    expect(ko('공개 #{v}(으)로 되돌립니다', 10)).toBe('공개 #10으로 되돌립니다');
    expect(ko('“{v}”은(는) 계약 중입니다', '하늘공방')).toBe('“하늘공방”은 계약 중입니다');
    expect(ko('“{v}”이(가) 없습니다', '회사 개요')).toBe('“회사 개요”가 없습니다');
    expect(ko('‘{v}’(버전 1.0)을(를) 설치했습니다', '달력')).toBe(
      '‘달력’(버전 1.0)을 설치했습니다',
    );
    expect(ko('{v}(으)로 변경', 'Personal')).toBe('Personal로 변경');
    expect(ko('{v}(으)로 변경', 'Team')).toBe('Team으로 변경');
    expect(ko('{v}(으)로 변경', 'Enterprise')).toBe('Enterprise로 변경');
    // Not certain how it is read: both forms stay
    expect(ko('“{v}”을(를) 삭제', '株式会社ひかり')).toBe('“株式会社ひかり”을(를) 삭제');
    expect(ko('{v}을(를) 제거', 'example.jp')).toBe('example.jp을(를) 제거');
    expect(interpolate('{v}을(를)', { v: 5 }, 'en')).toBe('5을(를)');
  });
});
