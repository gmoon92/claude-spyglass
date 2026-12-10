/**
 * 서버 시작 실패 창(ux-clarity ops #34) — 영문 한 줄과 스택만 보이던 창을 시스템 언어의 안내 + 접은 오류 원문으로.
 */
import { describe, expect, it } from 'bun:test';
import { pickLang, startupErrorHtml } from '../main/startup-error.js';

describe('pickLang', () => {
  it('시스템 언어 앞부분으로 ko·ja·zh, 그 밖은 en', () => {
    expect(pickLang('ko-KR')).toBe('ko');
    expect(pickLang('ja')).toBe('ja');
    expect(pickLang('zh-TW')).toBe('zh');
    expect(pickLang('fr-FR')).toBe('en');
    expect(pickLang(null)).toBe('en');
  });
});

describe('startupErrorHtml', () => {
  it('4개 언어 모두 제목·해 볼 일·접은 오류 원문을 보이고, 영문 한 줄 제목은 없다', () => {
    for (const locale of ['ko', 'en', 'ja', 'zh']) {
      const html = startupErrorHtml('Error: boom\n    at x (y.js:1)', { locale, port: 45999 });
      expect(html).toContain(`lang="${locale}"`);
      expect(html).toMatch(/<ol><li>.+<\/li><li>.+<\/li><li>.+<\/li><\/ol>/);
      expect(html).toContain('45999'); // 실제로 띄우려던 포트로 안내
      // 서버는 기본으로 로그 파일을 남기지 않는다(옛 logs/server.log 는 쓰지 않는 경로) — 없는 파일을 안내하지 않는다.
      expect(html).not.toContain('server.log');
      expect(html).toMatch(/<details><summary>.+<\/summary><pre>Error: boom/);
      expect(html).not.toContain('spyglass server failed to start');
    }
  });

  it('긴 경로(공백 없는 file:// URL)도 창 안에서 줄바꿈된다', () => {
    expect(startupErrorHtml('x', { locale: 'en' })).toMatch(/pre\{[^}]*overflow-wrap:anywhere/);
  });

  it('오류 원문은 HTML 로 해석되지 않게 이스케이프한다', () => {
    const html = startupErrorHtml('<img src=x onerror=alert(1)>', { locale: 'en' });
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('<img');
  });
});
