/**
 * privacy-mask.test.tsx — 화면 공유·캡처용 "가리기" 회귀 테스트 (ux-clarity E4)
 *
 * 재현한 문제:
 *  - 회의 화면 공유·스크린샷 한 장에 프롬프트·Bash 명령·파일 경로·대화 원문·홈 경로가 그대로 나갔다.
 *    화면에는 이것을 가리는 수단이 없었다.
 *
 * 검증 핵심:
 *  - 상태는 브라우저 localStorage 하나(설정 파일 키 없음). 기본 꺼짐, 저장소가 막혀도 꺼짐으로 동작.
 *  - 켜면 <html data-privacy-mask> 가 붙고, CSS 가 민감 칸을 흐린다. 다른 탭과 storage 이벤트로 맞춘다.
 *  - 앱 레일에 버튼 하나(aria-pressed). 누르면 켜고 끈다.
 *  - CSS 가 가리는 클래스가 실제 화면 소스에 있다(클래스 이름이 바뀌면 가리기가 조용히 풀리는 것을 막음).
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ensureDom } from '../../test-support/ensure-dom';
import {
  PRIVACY_MASK_STORAGE_KEY,
  PRIVACY_MASK_ATTR,
  readPrivacyMask,
  setPrivacyMask,
} from '../privacy-mask';
import { AppRail } from '../../app/AppRail';

ensureDom();

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB = join(HERE, '../../..');

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute(PRIVACY_MASK_ATTR);
});

describe('가리기 상태 — localStorage 하나', () => {
  it('기본은 꺼짐', () => {
    expect(readPrivacyMask()).toBe(false);
  });

  it('켜면 저장하고 <html> 에 표시를 붙인다, 끄면 뗀다', () => {
    setPrivacyMask(true);
    expect(localStorage.getItem(PRIVACY_MASK_STORAGE_KEY)).toBe('1');
    expect(document.documentElement.hasAttribute(PRIVACY_MASK_ATTR)).toBe(true);
    expect(readPrivacyMask()).toBe(true);
    setPrivacyMask(false);
    expect(localStorage.getItem(PRIVACY_MASK_STORAGE_KEY)).toBeNull();
    expect(document.documentElement.hasAttribute(PRIVACY_MASK_ATTR)).toBe(false);
  });

  it('저장소가 예외를 던져도 꺼짐으로 읽고, 켜기는 화면에만 적용된다', () => {
    const orig = Storage.prototype.getItem;
    const origSet = Storage.prototype.setItem;
    Storage.prototype.getItem = () => { throw new Error('blocked'); };
    Storage.prototype.setItem = () => { throw new Error('blocked'); };
    try {
      expect(readPrivacyMask()).toBe(false);
      expect(() => setPrivacyMask(true)).not.toThrow();
      expect(document.documentElement.hasAttribute(PRIVACY_MASK_ATTR)).toBe(true);
    } finally {
      Storage.prototype.getItem = orig;
      Storage.prototype.setItem = origSet;
      setPrivacyMask(false);
    }
  });
});

describe('앱 레일 가리기 버튼', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    document.body.innerHTML = '';
  });

  const btn = (): HTMLButtonElement => container.querySelector<HTMLButtonElement>('[data-privacy-mask-toggle]')!;

  it('버튼 하나가 있고 누르면 켜지고 다시 누르면 꺼진다', () => {
    act(() => root.render(<AppRail page="home" docsToFix={null} settingsAlert={false} onSelect={() => {}} onGo={() => {}} />));
    expect(container.querySelectorAll('[data-privacy-mask-toggle]').length).toBe(1);
    expect(btn().getAttribute('aria-pressed')).toBe('false');
    act(() => btn().click());
    expect(btn().getAttribute('aria-pressed')).toBe('true');
    expect(document.documentElement.hasAttribute(PRIVACY_MASK_ATTR)).toBe(true);
    act(() => btn().click());
    expect(btn().getAttribute('aria-pressed')).toBe('false');
    expect(document.documentElement.hasAttribute(PRIVACY_MASK_ATTR)).toBe(false);
  });

  it('저장된 켜짐 상태로 시작하면 처음부터 켜져 있다', () => {
    localStorage.setItem(PRIVACY_MASK_STORAGE_KEY, '1');
    act(() => root.render(<AppRail page="home" docsToFix={null} settingsAlert={false} onSelect={() => {}} onGo={() => {}} />));
    expect(btn().getAttribute('aria-pressed')).toBe('true');
    expect(document.documentElement.hasAttribute(PRIVACY_MASK_ATTR)).toBe(true);
  });

  it('다른 탭에서 바꾸면(storage 이벤트) 따라간다', () => {
    act(() => root.render(<AppRail page="home" docsToFix={null} settingsAlert={false} onSelect={() => {}} onGo={() => {}} />));
    localStorage.setItem(PRIVACY_MASK_STORAGE_KEY, '1');
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: PRIVACY_MASK_STORAGE_KEY, newValue: '1' }));
    });
    expect(btn().getAttribute('aria-pressed')).toBe('true');
  });
});

describe('가리기 — 흐림 대신 별칭(4.17 E5)', () => {
  const css = readFileSync(join(WEB, 'assets/css/state.css'), 'utf8');

  /** src 아래 파일 본문(테스트 제외) — 경로 → 본문. */
  const sources = (() => {
    const out = new Map<string, string>();
    const walk = (d: string): void => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) { if (n !== '__tests__') walk(p); }
        else if (p.endsWith('.tsx')) out.set(p, readFileSync(p, 'utf8'));
      }
    };
    walk(join(WEB, 'src'));
    return out;
  })();

  it('흐림을 쓰지 않는다 — 켜짐 표시로 글자를 흐리거나 숨기는 CSS 가 없다', () => {
    expect(css).not.toMatch(/html\[data-privacy-mask\][^{]*\{[^}]*(filter|blur|opacity)/);
    expect(css).toContain('.privacy-alias');
  });

  it('원문 칸(요청 미리보기·첫 입력·턴 입력·대화 본문·시스템 프롬프트·경로·진단 정보·홈 비싼 세션)을 그리는 파일이 별칭 도우미를 쓴다', () => {
    for (const c of [
      'prompt-preview', 'prompt-expand-content', 'sess-row-preview', 'turn-line-prompt',
      'chat-clamp-content', 'chat-act-sub', 'chat-inspector-body', 'llm-input-syspin-body', 'syslib-detail-content',
      'dhd-facts-paths', 'settings-sheet-diag-row', 'usage-top-text', 'turn-system-reminder-popover-body',
    ]) {
      // className 속성 안에 쓰인 경우만(주석에 이름만 나오는 파일은 제외).
      const used = new RegExp(`className=["{\`][^"}\`]*(?<![\\w-])${c}(?![\\w-])`);
      const files = [...sources].filter(([, body]) => used.test(body));
      expect(files.length, c).toBeGreaterThan(0);
      for (const [path, body] of files) {
        expect(/PrivacyGuard|usePrivacyAlias|SessionRowPreview/.test(body), `${c} @ ${path}`).toBe(true);
      }
    }
  });
});
