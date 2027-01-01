/**
 * 맥 앱다운 느낌 가드 — 글 고르기, 끌기, 누르는 모양, 스크롤 막대, 튕김, 글꼴, 움직임 줄이기.
 * 화면을 띄우지 않고 CSS 규칙을 그대로 읽어 실제 마크업 모양에 대 본다.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const WEB = join(__dirname, '../../..');
const CSS = join(WEB, 'assets/css');
const read = (path: string): string => readFileSync(join(WEB, path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? cssFiles(path) : name.endsWith('.css') ? [path] : [];
  });
}
const allCss = cssFiles(CSS).map((path) => ({ name: path.slice(CSS.length + 1), css: readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '') }));

interface Rule { selector: string; value: string; weight: number }
/** :where() 는 우선순위가 0 이다 — 나머지 선택자 조각만 센다. */
function weightOf(selector: string): number {
  let s = selector;
  for (let at = s.indexOf(':where('); at >= 0; at = s.indexOf(':where(')) {
    let depth = 0;
    let end = at + 6;
    for (; end < s.length; end++) {
      if (s[end] === '(') depth++;
      else if (s[end] === ')' && --depth === 0) break;
    }
    s = s.slice(0, at) + s.slice(end + 1);
  }
  return (s.match(/#[\w-]+/g)?.length ?? 0) * 10000 + (s.match(/\.[\w-]+|\[[^\]]+\]|:[\w-]+/g)?.length ?? 0) * 100 + (s.match(/(^|[\s>+~])[a-z][\w-]*/g)?.length ?? 0);
}
const selectRules: Rule[] = [...allCss.filter((f) => f.name !== 'app-feel.css'), ...allCss.filter((f) => f.name === 'app-feel.css')].flatMap(({ css }) =>
  [...css.matchAll(/([^{};]+)\{([^{}]*)\}/g)].flatMap((m) => {
    const value = /(?:^|[;\s])user-select\s*:\s*([\w-]+)/.exec(m[2])?.[1];
    const selector = m[1].trim();
    return value && !selector.includes('::') ? [{ selector, value, weight: weightOf(selector) }] : [];
  }),
);
/** user-select 는 물려받듯 부모 값을 따른다. */
function selectable(el: Element | null): boolean {
  for (let at = el; at; at = at.parentElement) {
    const hit = selectRules.filter((r) => at!.matches(r.selector)).sort((a, b) => a.weight - b.weight).pop();
    if (hit) return hit.value !== 'none';
  }
  return true;
}

function draw(html: string, inApp: boolean): (selector: string) => boolean {
  document.documentElement.toggleAttribute('data-desktop-app', inApp);
  document.body.innerHTML = html;
  return (selector) => {
    const el = document.querySelector(selector);
    if (!el) throw new Error(`없는 요소: ${selector}`);
    return selectable(el);
  };
}
afterEach(() => {
  document.documentElement.removeAttribute('data-desktop-app');
  document.body.innerHTML = '';
});

const CONTROLS = `
  <button id="btn"><span id="btn-text">다시 확인</span><b class="data-num" id="btn-count">3</b></button>
  <div role="tablist"><button role="tab" id="tab">대화</button></div>
  <ul role="listbox"><li role="option" id="option">오늘</li></ul>
  <span role="button" id="role-button">연속 실패</span>`;
const VALUES = `
  <p class="turn-input"><span id="turn-text">배포해 줘</span></p>
  <pre id="pre">code</pre><p><code id="code">git push</code></p>
  <button class="chat-bubble"><span id="bubble">대화 본문</span></button>
  <button class="chat-act-call"><code id="act">ls</code></button>
  <div class="prompt-expand-content" id="expand">본문</div>
  <button class="id-copy num"><span id="session-id">0195abcd…</span></button>
  <button class="turn-no" id="turn-no">T12</button>
  <div class="dhd-body"><a class="dhd-turn" href="#"><span class="dhd-turn-cmd" id="evidence">git push</span><span data-copy-id="s1" id="short-id">0195abcd</span></a></div>
  <div class="dhd-path" id="path">~/a/SKILL.md</div>
  <p class="fix-path data-num" id="settings-path">~/.claude/settings.json</p>
  <aside class="dhd-panel"><header class="dhd-head"><div class="dhd-title"><h2 id="doc-title"><span>push</span></h2></div></header></aside>
  <button class="dh-row-main"><span class="dh-doc-name" id="fix-doc">push</span></button>
  <a class="weekly-doc" href="#"><span class="weekly-doc-name"><span id="weekly-doc">push</span></span></a>
  <button class="fl-top-row"><span class="fl-sent"><b id="flow-doc">push</b></span></button>
  <p role="alert" id="alert">저장하지 못했습니다</p>
  <span class="load-failed"><span class="load-failed-text" id="failed">읽지 못했습니다</span></span>
  <div class="turn-fail"><dl><dd id="last-error">exit 1</dd></dl></div>
  <table><tbody>
    <tr data-kb-row><td id="cell">12</td><td><span class="meta-doc-name" id="table-doc">push</span></td></tr>
    <tr role="button"><td id="button-row-cell">4 KB</td></tr>
    <tr><td><span class="sess-id-link" role="button" id="session-cell">첫 입력</span></td></tr>
  </tbody></table>
  <h2 class="session-title"><span id="session-title">첫 입력</span></h2>
  <span class="overall danger"><b id="overall">문제 있음</b></span>
  <div class="usage-number"><strong class="usage-weight" id="weight">1520.3<span class="usage-weight-unit" id="weight-unit">M</span></strong></div>
  <span class="usage-compare"><b id="compare">55% 많음</b><small id="compare-before">그 전주 979.8M</small></span>
  <div class="usage-chart-scale"><span id="scale">703.7M</span></div><figcaption class="usage-chart-dates"><span id="chart-date">12월 18일</span></figcaption>
  <details class="usage-method"><summary>계산 방식</summary><p id="method">오늘 원 토큰 3M</p></details>
  <li class="model-bar-row"><span class="model-chip" id="model">Opus 5.5</span><span class="weekly-project-name" id="weekly-project">claude-hub</span></li>
  <p class="weekly-saved" id="saved">캐시 덕분에 보내지 않은 토큰 10M</p>
  <span class="session-status" id="session-status">끝남</span><span class="flow-tools-meta"><span id="turn-count">턴 32개</span></span>
  <span class="sessions-list-retention" id="retention">30일 보관</span>
  <div class="obs-meta-row"><span class="obs-meta-name" id="top-doc">general-purpose</span><span class="obs-cat-pct" id="top-count">266</span></div>
  <div class="dh-cell"><b class="dh-num" id="doc-count">368</b></div><span class="dh-sentence" id="sentence">옛 이름으로 10번 불림</span>
  <div class="dh-row dh-row-static"><span class="dh-faint" id="unregistered">등록된 문서 없음</span></div>
  <div class="sheet-line"><span class="sheet-line-label" id="version">spyglass 5.6.0</span><span class="sheet-line-hint" id="new-version">새 버전 v5.6.1</span></div>
  <p class="storage-note" id="storage">읽지 못했습니다</p><div class="cleanup-note"><p id="room">빈 공간 3 GB</p></div>
  <div class="quota-fly"><p class="quota-forecast" id="forecast">15시에 가득 참</p><p class="quota-meta" id="quota-meta">2분 전 값</p></div><span class="q-name" id="quota-name">5시간</span>
  <div class="notice good"><b id="updated">v5.6.1 업데이트 완료</b></div>
  <button class="alert-go"><b id="alert-title">도구가 거듭 실패했습니다</b><span id="alert-detail">claude-hub 에서 Bash 10번</span></button>
  <button class="usage-top-row"><span class="usage-top-tokens" id="top-tokens">3M</span><span class="usage-top-project" id="top-project">claude-hub</span></button>`;
/** 앱에서 막아 두는 고정 안내 글. */
const LABELS = `
  <div class="product"><b id="product">spyglass</b></div>
  <h2 id="card-title">쓴 양</h2><span class="home-card-period" id="period">최근 14일 추이</span>
  <span class="pulse-label" id="pulse">활동 중</span><span class="dh-cell-label" id="cell-label">손볼 문서</span>
  <div class="dh-section-head"><span class="dh-faint" id="order">규칙 놓침 많은 순</span></div>
  <span class="meta-docs-filter-label" id="filter-label">타입</span><span class="panel-label" id="panel-label">최근 요청</span>
  <div class="usage-method"><button id="notice-close">닫기</button></div>`;
const idsOf = (html: string): string[] => [...html.matchAll(/ id="([\w-]+)"/g)].map((m) => `#${m[1]}`);

describe('글 고르기', () => {
  it('단추·탭·고르는 목록은 브라우저와 앱 모두에서 고를 수 없다', () => {
    for (const inApp of [false, true]) {
      const can = draw(CONTROLS, inApp);
      expect(idsOf(CONTROLS).filter(can)).toEqual([]);
    }
  });

  it('번호·경로·본문·문서 이름·오류 글·표 값은 브라우저와 앱 모두에서 고를 수 있다', () => {
    for (const inApp of [false, true]) {
      const can = draw(VALUES, inApp);
      expect(idsOf(VALUES).filter((id) => !can(id))).toEqual([]);
    }
  });

  it('앱에서는 고정 안내 글을 고를 수 없다', () => {
    const can = draw(LABELS, true);
    expect(idsOf(LABELS).filter(can)).toEqual([]);
  });

  it('앱에서는 제목과 바탕 글을 고를 수 없고, 브라우저에서는 전과 같다', () => {
    const html = '<main><h2 id="heading">손볼 문서</h2><p id="plain">설명</p></main><div class="dhd-body"><h3 id="inner-heading">근거</h3></div>';
    const inApp = draw(html, true);
    expect(idsOf(html).filter(inApp)).toEqual([]);
    const inBrowser = draw(html, false);
    expect(idsOf(html).filter((id) => !inBrowser(id))).toEqual([]);
  });

  it('앱 표지가 없으면 앱 전용 규칙은 걸리지 않는다', () => {
    const appOnly = selectRules.filter((r) => r.selector.includes('data-desktop-app'));
    expect(appOnly.length).toBeGreaterThan(0);
    document.body.innerHTML = VALUES;
    expect(appOnly.filter((r) => document.querySelector(r.selector))).toEqual([]);
  });
});

describe('앱 표지', () => {
  const scripts = [...readFileSync(join(WEB, 'index.html'), 'utf8').matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const run = (win: object): HTMLElement => {
    const html = document.createElement('html');
    const source = scripts.find((s) => s.includes('electronAPI')) ?? '';
    new Function('window', 'document', source)(win, { documentElement: html });
    return html;
  };

  it('머리에서 도는 스크립트가 window.electronAPI 가 있을 때만 <html> 에 붙인다', () => {
    expect(run({ electronAPI: {}, addEventListener() {} }).hasAttribute('data-desktop-app')).toBe(true);
    expect(run({ addEventListener() {} }).hasAttribute('data-desktop-app')).toBe(false);
  });
});

describe('둘 다 걸리는 모양', () => {
  const feel = (): string => read('assets/css/app-feel.css');
  const tokens = (): string => read('assets/css/design-tokens.css');

  it('화면이 새 CSS 파일을 싣는다', () => {
    expect(readFileSync(join(WEB, 'vite.config.ts'), 'utf8')).toContain("'/assets/css/app-feel.css'");
  });

  it('링크와 그림을 끌어도 따라오지 않는다', () => {
    expect(feel()).toMatch(/a,\s*img\s*\{[^}]*-webkit-user-drag:\s*none/);
  });

  it('누르는 동안 어두워지고, 테마 안에서는 그 대신 테마의 색만 깔린다. 둘이 겹치지 않는다', () => {
    const pressed = [...feel().matchAll(/([^{}]+):active[^{}]*\{([^{}]*)\}/g)];
    expect(pressed.map((m) => m[2].trim())).toEqual([
      expect.stringMatching(/^filter:\s*var\(--press-filter, brightness\(0\.\d+\)\);$/), 'background-image: linear-gradient(var(--press), var(--press));',
    ]);
    expect(pressed[1][0]).toContain('[data-theme]');
    expect(feel()).toMatch(/\[data-theme\] \{ --press-filter: none; \}/);
    for (const part of ['button', 'a[href]', '[role="tab"]', 'tr[data-kb-row]']) expect(pressed[0][0]).toContain(part);
  });

  it('스크롤 막대는 맥 기본이다 — 일부러 숨긴 한 곳만 남는다', () => {
    const own = allCss.flatMap(({ name, css }) =>
      [...css.matchAll(/([^{};]+)\{([^{}]*)\}/g)]
        .filter((m) => m[1].includes('::-webkit-scrollbar') || /scrollbar-(width|color)\s*:/.test(m[2]))
        .map((m) => `${name} ${m[1].trim()}`));
    expect(own).toEqual([
      'default-view.css #defaultView .type-filter-btns',
      'default-view.css #defaultView .type-filter-btns::-webkit-scrollbar',
    ]);
  });

  it('창 전체는 위아래로 튕기지 않고, 옆으로 밀어 뒤로 가기는 막지 않는다', () => {
    expect(tokens()).toMatch(/(?:^|\})\s*html\s*\{[^}]*overscroll-behavior-y:\s*none/);
    expect(tokens()).not.toMatch(/overscroll-behavior(-x)?\s*:/);
  });

  it('기본 부품은 어두운 모양이고 단추와 입력 칸은 화면 글꼴을 물려받는다', () => {
    expect(tokens()).toMatch(/color-scheme:\s*dark/);
    expect(tokens()).toMatch(/button,\s*input,\s*select,\s*textarea\s*\{[^}]*font-family:\s*inherit/);
  });

  it('움직임 줄이기를 켜면 모든 요소의 전환과 애니메이션이 멈춘다', () => {
    const block = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?\})\s*\}/.exec(feel())?.[1] ?? '';
    expect(block).toMatch(/\*,\s*\*::before,\s*\*::after/);
    for (const rule of ['animation-duration', 'animation-delay', 'animation-iteration-count', 'transition-duration', 'transition-delay', 'scroll-behavior']) {
      expect(block).toMatch(new RegExp(`${rule}:[^;]+!important`));
    }
  });
});
