/**
 * hook-files-missing.test.tsx — 훅 파일(수집 스크립트·프로필)이 없을 때 화면이 알리는지
 *
 * 배경: brew·DMG 판은 동봉 훅 경로(SPYGLASS_HOOKS_ROOT)를 쓴다. 그 경로에 파일이 없으면 서버 설치가
 *   "hook files not found" 로 실패하는데, 화면은 "미설치 — 자동 설치가 필요합니다" 만 보여 눌러도 계속 실패했다.
 *   서버 진단(hook-detect)의 hookFiles.missing 이 있으면 상태줄·진단 행이 "훅 파일을 찾을 수 없음" 과 경로를 보여야 한다.
 *
 * vitest.setup 의 t 는 키를 그대로 돌려주므로 문구 단언은 `ui:settings-view.*` 키로 한다.
 */
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { DiagPanelView } from '../DiagPanelView';
import { HooksPanelView } from '../HooksPanelView';
import { diagHookRowStatus, hookFilesMissing } from '../logic';
import type { DiagData, HookData } from '../types';

const ROOT = '/Applications/Spyglass.app/Contents/Resources/app/hooks';
const MISSING = [`${ROOT}/spyglass-collect.sh`, `${ROOT}/settings.hooks.full.json`];

function hooks(over: Partial<HookData> = {}): HookData {
  return {
    path: '/h/.claude/settings.json',
    exists: false,
    parsed: false,
    spyglassDir: null,
    events: [],
    registeredCount: 0,
    expectedCount: 10,
    fileSize: null,
    hookFiles: { source: 'bundled', spyglassDir: '/Applications/Spyglass.app/Contents/Resources/app', script: MISSING[0], profile: MISSING[1], missing: MISSING },
    ...over,
  };
}

const tool = (name: string) => ({ name, available: true, version: '1', raw: null, installHint: '' });

function diag(h: HookData): DiagData {
  return {
    versions: { bun: tool('bun'), claude: tool('claude'), git: tool('git'), curl: tool('curl'), jq: tool('jq') },
    hooks: h,
    server: { port: 1, pid: 1, uptimeSec: 1, bunVersion: '1', spyglassHome: '/h', logsDir: '/h/l', cwd: '/' },
    graph: { configFile: '/c', circuit: { state: 'CLOSED', consecutiveFailures: 0, fallbackRate: 0 }, sync: { running: false, cursor: 0 }, cacheDir: '/g', cacheSizeBytes: 0 },
    ladybug: null,
    proxy: null,
    sqlite: null,
    retention: { days: 30 },
  } as unknown as DiagData;
}

describe('hookFilesMissing', () => {
  it('서버가 알려 준 빠진 파일 목록', () => {
    expect(hookFilesMissing(hooks())).toEqual(MISSING);
  });
  it('옛 서버(hookFiles 없음)·파일 다 있음 → 빈 목록', () => {
    expect(hookFilesMissing(hooks({ hookFiles: undefined }))).toEqual([]);
    expect(hookFilesMissing(hooks({ hookFiles: { ...hooks().hookFiles!, missing: [] } }))).toEqual([]);
  });
});

describe('HooksPanelView — 훅 파일 없음', () => {
  it('상태줄이 "미설치" 대신 "훅 파일을 찾을 수 없음" + 빠진 경로', () => {
    const html = renderToStaticMarkup(<HooksPanelView hooks={hooks()} onInstall={() => {}} />);
    expect(html).toContain('ui:settings-view.hooks.files-missing');
    expect(html).not.toContain('ui:settings-view.hooks.status-off');
    for (const p of MISSING) expect(html).toContain(p);
  });

  it('설치 버튼은 비활성 — 눌러도 서버가 실패한다', () => {
    const html = renderToStaticMarkup(<HooksPanelView hooks={hooks()} onInstall={() => {}} />);
    expect(html).toMatch(/id="hookApplyBtn"[^>]*disabled/);
  });

  it('파일이 다 있으면 기존 표시 그대로', () => {
    const html = renderToStaticMarkup(<HooksPanelView hooks={hooks({ hookFiles: undefined })} onInstall={() => {}} />);
    expect(html).not.toContain('ui:settings-view.hooks.files-missing');
    expect(html).toContain('ui:settings-view.hooks.status-off');
  });
});

describe('DiagPanelView — 훅 행', () => {
  it('파일이 없으면 실패(✕) + "훅 파일을 찾을 수 없음"', () => {
    expect(diagHookRowStatus(hooks())).toBe('fail');
    const html = renderToStaticMarkup(<DiagPanelView data={diag(hooks())} />);
    expect(html).toContain('ui:settings-view.diag.hook-files-missing');
  });

  it('파일이 다 있으면 기존 판정(미존재 → warn)', () => {
    expect(diagHookRowStatus(hooks({ hookFiles: undefined }))).toBe('warn');
  });
});
