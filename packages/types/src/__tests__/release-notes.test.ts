import { describe, expect, it } from 'bun:test';
import { releaseNotesUrl } from '../release-notes';

const at = (place: string) => `https://github.com/gmoon92/claude-spyglass/blob/v5.9.0/docs/releases/v5.9.0.md#${encodeURIComponent(place)}`;

describe('releaseNotesUrl', () => {
  it('5.9.0 부터는 그 판의 파일에서 자기 언어의 절을 연다', () => {
    expect(releaseNotesUrl('v5.9.0', 'ko')).toBe(at('한국어'));
    expect(releaseNotesUrl('5.9.0', 'en')).toBe(at('english'));
    expect(releaseNotesUrl('v5.9.0', 'ja')).toBe(at('日本語'));
    expect(releaseNotesUrl('v5.9.0', 'zh')).toBe(at('简体中文'));
    expect(releaseNotesUrl('v6.0.0', 'ko')).toContain('/blob/v6.0.0/');
  });

  it('네 언어가 아니면 영어 절을 연다', () => {
    expect(releaseNotesUrl('v5.9.0', 'fr')).toBe(at('english'));
  });

  it('네 절이 없는 지난 판은 배포 페이지를 연다', () => {
    expect(releaseNotesUrl('v5.8.2', 'ja')).toBe('https://github.com/gmoon92/claude-spyglass/releases/tag/v5.8.2');
  });

  it('버전이 아니면 주소가 없다', () => {
    for (const v of [null, undefined, '', 'latest', 'v5.9']) expect(releaseNotesUrl(v, 'ko')).toBeNull();
  });
});
