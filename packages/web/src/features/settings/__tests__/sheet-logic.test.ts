/**
 * sheet-logic.test.ts — 설정 한 장의 줄 판정 (C1·C4)
 *
 * 지키는 것:
 *   - 문구 키는 reason 에서 나오고, 모르는 reason 은 level 공통 문구로 떨어진다(계약: 모르는 값은 무시).
 *   - 고치기 버튼은 문제 줄 중 화면에서 고칠 수 있는 reason 에만 붙는다. 정상 줄에는 버튼이 없다.
 *   - 서버 줄은 디스크·설정 파일 중 더 나쁜 쪽을 보인다.
 *   - Claude Code·수집 도구·관계 그래프 줄은 문제일 때만 생긴다.
 */
import { describe, it, expect } from 'vitest';
import { findStatusItem as findItem } from '../../../lib/status-api';
import {
  conditionalLines,
  hooksLine,
  proxyLine,
  serverLine,
  versionLine,
  worseLevel, primaryFixLine } from '../sheet-logic';
import type { DiagData, LadybugStatus, VersionInfo } from '../types';
import { STATUS_EXAMPLE, withItem } from './status-fixture';

const rel = (ms: number) => `rel(${ms})`;
const size = (n: number) => `${n}B`;
const K = 'ui:settings-view.sheet';

const tool = (name: string, available = true, installHint = ''): VersionInfo => ({
  name, available, version: available ? '1.0' : null, raw: null, installHint,
});

function diagWith(patch: Partial<DiagData> = {}): DiagData {
  return {
    versions: { bun: tool('bun'), claude: tool('claude'), git: tool('git'), curl: tool('curl'), jq: tool('jq') },
    hooks: { path: '/h/.claude/settings.json', exists: true, parsed: true, spyglassDir: '/s', events: [], registeredCount: 27, expectedCount: 27, fileSize: 1 },
    graph: { configFile: '/cfg', circuit: { state: 'CLOSED', consecutiveFailures: 0, fallbackRate: 0 }, sync: { running: true, cursor: 1 }, cacheDir: '/g', cacheSizeBytes: 10 },
    server: { port: 9999, pid: 1, uptimeSec: 1, bunVersion: '1.2', spyglassHome: '/h', logsDir: '/l', cwd: '/c' },
    ladybug: { installed: true },
    proxy: null,
    sqlite: null,
    retention: { days: 30 },
    ...patch,
  };
}

const ladybugOk: LadybugStatus = { method: 'brew', installed: true, version: '0.16', bunAvailable: true, brewAvailable: true, npmAvailable: true };

describe('공통', () => {
  it('worseLevel', () => {
    expect(worseLevel('ok', 'warn')).toBe('warn');
    expect(worseLevel('error', 'warn')).toBe('error');
  });

});

describe('버전 줄', () => {
  it('업데이트가 있으면 설치 방식과 상관없이 [업데이트] 가 확인 창을 연다(명령·앱 분기는 창이 정한다)', () => {
    for (const updateChannel of ['git', 'brew', 'packaged'] as const) {
      const line = versionLine(findItem(withItem('version', { detail: { updateChannel } }), 'version')!, rel);
      expect(line.action).toEqual({ kind: 'open-update', labelKey: `${K}.action.update` });
      // 값 '업데이트 있음' / 설명 '새 버전 x' — 상단 줄 문구(status.version.update-available)의 가운데점을 설정에서는 칸으로 나눈다.
      expect(line).toMatchObject({ messageKey: `${K}.version.update-available`, hintKey: `${K}.version.update-version` });
    }
  });

  it('확인 실패는 마지막 확인 시각과 다시 확인 버튼', () => {
    const line = versionLine(findItem(withItem('version', { reason: 'check-failed' }), 'version')!, rel);
    expect(line.hintKey).toBe(`${K}.hint.version.check-failed`);
    expect(line.hintVars?.when).toBe('rel(1765262100000)');
    expect(line.action?.kind).toBe('recheck');
  });

  it('최신이면 버튼이 없다', () => {
    const line = versionLine(findItem(withItem('version', { level: 'ok', reason: 'up-to-date' }), 'version')!, rel);
    expect(line.level).toBe('ok');
    expect(line.action).toBeUndefined();
  });

  it('최신이면 업데이트를 확인한 시각을 설명 칸에 보인다("최신 · n분 전 확인", 5.2 R7·R8)', () => {
    const line = versionLine(findItem(withItem('version', { level: 'ok', reason: 'up-to-date' }), 'version')!, rel);
    expect(line.hintKey).toBe(`${K}.hint.version.up-to-date`);
    expect(line.hintVars?.when).toBe('rel(1765262100000)');
  });

  it('확인 시각을 모르면 설명 칸을 비운다(줄표 같은 빈 값을 보이지 않는다)', () => {
    const item = withItem('version', { level: 'ok', reason: 'up-to-date', detail: { lastCheckedAt: null } });
    const line = versionLine(findItem(item, 'version')!, rel);
    expect(line.hintKey).toBeUndefined();
  });
});

describe('이벤트 수집·API 사용량 수집 줄', () => {
  it('정상 수집 중이면 마지막 이벤트 시각만, 버튼 없음', () => {
    const line = hooksLine(findItem(STATUS_EXAMPLE, 'hooks')!, rel);
    expect(line.messageKey).toBe('ui:status.hooks.receiving');
    expect(line.hintKey).toBe(`${K}.hint.hooks.receiving`);
    expect(line.hintVars?.when).toBe('rel(1765262390000)');
    expect(line.action).toBeUndefined();
  });

  it.each(['not-registered', 'script-missing', 'profile-incomplete', 'dir-mismatch'])(
    '훅 %s 는 고치기 버튼(훅 다시 설치)',
    (reason) => {
      const line = hooksLine(findItem(withItem('hooks', { level: 'error', reason }), 'hooks')!, rel);
      expect(line.action?.kind).toBe('install-hooks');
    },
  );

  it('훅 settings-broken 은 고치기 없이 직접 고치라는 안내 (예전: [고치기] 가 {} 로 새로 씀)', () => {
    const line = hooksLine(findItem(withItem('hooks', { level: 'error', reason: 'settings-broken' }), 'hooks')!, rel);
    expect(line.messageKey).toBe('ui:status.hooks.settings-broken');
    expect(line.hintKey).toBe(`${K}.hint.hooks.settings-broken`);
    expect(line.action).toBeUndefined();
  });

  it('훅 not-receiving 은 설치로 고칠 수 없어 버튼 없이 문구로만 안내한다', () => {
    const line = hooksLine(findItem(withItem('hooks', { level: 'error', reason: 'not-receiving' }), 'hooks')!, rel);
    expect(line.messageKey).toBe('ui:status.hooks.not-receiving');
    expect(line.hintKey).toBe(`${K}.hint.hooks.not-receiving`);
    expect(line.action).toBeUndefined();
  });

  it('프록시 bypassed 는 세션 수를 문구에 담고 버튼 없음(Claude Code 를 다시 시작해야 함)', () => {
    const line = proxyLine(findItem(STATUS_EXAMPLE, 'proxy')!, rel);
    expect(line.messageKey).toBe('ui:status.proxy.bypassed');
    expect(line.messageVars?.bypassedSessions).toBe(3);
    expect(line.hintKey).toBe(`${K}.hint.proxy.bypassed`);
    expect(line.action).toBeUndefined();
  });

  it.each(['not-installed', 'corrupted'])('프록시 %s 는 고치기 버튼(프록시 다시 설치)', (reason) => {
    const line = proxyLine(findItem(withItem('proxy', { level: 'warn', reason }), 'proxy')!, rel);
    expect(line.action?.kind).toBe('install-proxy');
  });

  it('모르는 reason 은 level 공통 문구', () => {
    const line = hooksLine(findItem(withItem('hooks', { level: 'warn', reason: 'brand-new' }), 'hooks')!, rel);
    expect(line.messageKey).toBe(`${K}.level.warn`);
  });
});

describe('서버 줄(디스크 + 설정 파일)', () => {
  const disk = (d = STATUS_EXAMPLE) => findItem(d, 'disk');
  const config = (d = STATUS_EXAMPLE) => findItem(d, 'config');

  it('둘 다 정상이면 값 "실행 중" + 설명 "저장 공간 전체"(가운데점으로 잇지 않는다 — 5.0.0 설정 최소안 ①, 용량은 이 한 값 — 5.2 R8)', () => {
    const line = serverLine(disk(), config(), size, 160);
    expect(line).toMatchObject({ id: 'config', level: 'ok', messageKey: `${K}.server.running`, hintKey: `${K}.server.storage-size`, hintVars: { size: '160B' } });
  });

  it('저장 공간 전체를 아직 모르면 실행 중만', () => {
    expect(serverLine(disk(), config(), size, null).messageKey).toBe(`${K}.server.running`);
  });

  it('디스크 부족이면 남은 공간', () => {
    const d = withItem('disk', { level: 'error', reason: 'critical', detail: { freeBytes: 180 } });
    const line = serverLine(disk(d), config(d), size, 160);
    expect(line).toMatchObject({ level: 'error', messageKey: 'ui:status.disk.critical', hintVars: expect.objectContaining({ free: '180B' }) });
  });

  it('설정 파일 오류면 원인 한 줄과 경로', () => {
    const d = withItem('config', { level: 'warn', reason: 'parse-error', detail: { error: 'bad indent at line 3' } });
    const line = serverLine(disk(d), config(d), size, 160);
    expect(line).toMatchObject({
      level: 'warn',
      messageKey: 'ui:status.config.parse-error',
      hintKey: `${K}.hint.config.parse-error`,
      hintVars: expect.objectContaining({ error: 'bad indent at line 3', path: '~/.spyglass/config/application.yml' }),
    });
  });

  it('둘 다 문제면 더 나쁜 쪽', () => {
    const d = withItem('disk', { level: 'warn', reason: 'low' }, withItem('config', { level: 'warn', reason: 'parse-error' }));
    expect(serverLine(disk(d), config(d), size, 1).messageKey).toBe('ui:status.disk.low');
    const e = withItem('disk', { level: 'warn', reason: 'low' }, withItem('config', { level: 'error', reason: 'future' }));
    expect(serverLine(disk(e), config(e), size, 1).messageKey).toBe(`${K}.level.error`);
  });
});

describe('문제일 때만 보이는 줄(관계 그래프는 늘)', () => {
  it('모두 정상이면 관계 그래프 정상 줄 하나뿐(단추 없음, 5.0.1 대조 ST2)', () => {
    expect(conditionalLines(diagWith(), ladybugOk)).toEqual([
      { id: 'graph', level: 'ok', labelKey: `${K}.graph.label`, messageKey: `${K}.graph.ok`, hintKey: `${K}.graph.ok-hint` },
    ]);
    expect(conditionalLines(null, null)).toEqual([]);
  });

  it('Claude Code 가 없으면 설치 명령 복사', () => {
    const d = diagWith();
    d.versions.claude = tool('claude', false, 'curl x | bash');
    const [line] = conditionalLines(d, ladybugOk);
    expect(line).toMatchObject({ id: 'claude', level: 'error', action: { kind: 'copy', text: 'curl x | bash' } });
  });

  it('curl 이 없으면 설치 안내 줄, 주석형 안내(# …)는 복사하지 않는다', () => {
    const d = diagWith();
    d.versions.curl = tool('curl', false, 'brew install curl');
    const [line] = conditionalLines(d, ladybugOk);
    expect(line).toMatchObject({ id: 'tools', messageVars: { tools: 'curl' }, action: { text: 'brew install curl' } });
    d.versions.curl = tool('curl', false, '# preinstalled');
    expect(conditionalLines(d, ladybugOk)[0].action).toBeUndefined();
  });

  it('jq 는 훅 스크립트가 쓰지 않으므로 없어도 줄을 만들지 않는다', () => {
    const d = diagWith();
    d.versions.jq = tool('jq', false, '# brew install jq');
    expect(conditionalLines(d, ladybugOk).map((l) => l.id)).toEqual(['graph']);
  });

  it('훅 이벤트를 받은 적이 있으면 Claude Code·curl 없음 줄을 만들지 않는다 — 서버 PATH(brew·앱)와 사용자 셸이 달라 생기는 오경보', () => {
    const d = diagWith();
    d.versions.claude = tool('claude', false, 'curl x | bash');
    d.versions.curl = tool('curl', false, 'brew install curl');
    expect(conditionalLines(d, ladybugOk, true).map((l) => l.id)).toEqual(['graph']);
    expect(conditionalLines(d, ladybugOk, false).map((l) => l.id)).toEqual(['claude', 'tools', 'graph']);
  });

  it('관계 그래프 엔진이 없으면 설치 버튼, 설치 도구도 없으면 버튼 없이 안내', () => {
    const missing: LadybugStatus = { ...ladybugOk, installed: false, version: null };
    expect(conditionalLines(diagWith(), missing)[0]).toMatchObject({ id: 'graph', action: { kind: 'install-graph' } });
    const noTool = { ...missing, brewAvailable: false, npmAvailable: false };
    const line = conditionalLines(diagWith(), noTool)[0];
    expect(line.messageKey).toBe(`${K}.graph.missing-no-installer`);
    expect(line.action).toBeUndefined();
  });

  it('그래프를 쓰지 않는 서버면 엔진이 없어도 줄과 단추가 없다', () => {
    const off = diagWith({ graph: { ...diagWith().graph, sync: { running: false, cursor: 0 }, client: { state: 'off', error: null } } });
    expect(conditionalLines(off, { ...ladybugOk, installed: false, version: null })).toEqual([]);
  });

  it('관계 그래프가 멈췄으면(회로 차단·동기화 멈춤) [다시 시작]', () => {
    const open = diagWith({ graph: { ...diagWith().graph, circuit: { state: 'OPEN', consecutiveFailures: 3, fallbackRate: 1 } } });
    expect(conditionalLines(open, ladybugOk)[0]).toMatchObject({ id: 'graph', messageKey: `${K}.graph.stopped`, action: { kind: 'restart-graph', labelKey: `${K}.action.restart` } });
    const stopped = diagWith({ graph: { ...diagWith().graph, sync: { running: false, cursor: 1 } } });
    expect(conditionalLines(stopped, ladybugOk)).toHaveLength(1);
  });

  it('P2: 회로·동기화가 정상이어도 클라이언트를 열지 못했으면 멈춤 + [다시 시작] — 예전엔 줄이 숨었다', () => {
    const failed = diagWith({ graph: { ...diagWith().graph, client: { state: 'failed', error: 'Database path cannot be a directory' } } });
    expect(conditionalLines(failed, ladybugOk)[0]).toMatchObject({ id: 'graph', messageKey: `${K}.graph.stopped`, action: { kind: 'restart-graph' } });
    // 옮겨 두고 다시 만드는 중 — 저절로 끝나므로 단추 없이 진행률만. 다시 만들다 멈췄으면 「멈춤」 이 먼저다.
    const sync = { running: true, cursor: 1, rebuild: { percent: 42 } };
    const [rebuilding] = conditionalLines(diagWith({ graph: { ...diagWith().graph, sync } }), ladybugOk);
    expect(rebuilding).toEqual({ id: 'graph', level: 'ok', labelKey: `${K}.graph.label`, messageKey: `${K}.graph.rebuilding`, messageVars: { percent: 42 }, hintKey: `${K}.graph.rebuilding-hint` });
    expect(conditionalLines(diagWith({ graph: { ...failed.graph, sync } }), ladybugOk)[0]).toMatchObject({ messageKey: `${K}.graph.stopped` });
    const ready = diagWith({ graph: { ...diagWith().graph, client: { state: 'ready', error: null } } });
    expect(conditionalLines(ready, ladybugOk).map((l) => [l.id, l.level])).toEqual([['graph', 'ok']]);
  });
});

describe('primaryFixLine — 화면당 대표 색 단추 하나(주 화면 v4 S8)', () => {
  const line = (id: string, level: 'ok' | 'warn' | 'error', kind?: string) => ({ id, level, labelKey: 'l', messageKey: 'm', ...(kind ? { action: { kind, labelKey: 'a' } } : {}) }) as Parameters<typeof primaryFixLine>[0][number];
  it('오류 줄의 고치기가 먼저, 없으면 주의 줄의 고치기', () => {
    expect(primaryFixLine([line('version', 'warn', 'open-update'), line('hooks', 'error', 'install-hooks'), line('proxy', 'warn', 'install-proxy')])).toBe('hooks');
    expect(primaryFixLine([line('proxy', 'warn', 'install-proxy'), line('graph', 'warn', 'restart-graph')])).toBe('proxy');
  });
  it('업데이트·다시 확인·복사는 대표 색이 아니다, 고칠 것이 없으면 null', () => {
    expect(primaryFixLine([line('version', 'warn', 'open-update'), line('x', 'error', 'copy'), line('y', 'warn', 'recheck')])).toBeNull();
    expect(primaryFixLine([line('hooks', 'ok')])).toBeNull();
  });
});
