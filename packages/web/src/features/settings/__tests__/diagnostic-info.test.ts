/**
 * diagnostic-info.test.ts — "진단 정보" 묶음 (C1·C2)
 *
 * 화면에서 뺀 기술 정보(포트·PID·스키마·CAS·보관 기간·셸 마커·그래프 회로)가 사라지지 않고 진단 정보에 모이는지,
 * 조회 실패한 출처가 있어도 나머지는 복사되는지 지킨다.
 */
import { describe, it, expect } from 'vitest';
import { buildDiagnosticSections, formatDiagnosticText, type DiagnosticSources } from '../diagnostic-info';
import type { DiagData, LadybugStatus, LogsData, ProxyStatus, SqliteInfo } from '../types';
import { STATUS_EXAMPLE } from './status-fixture';

const diag: DiagData = {
  versions: {
    bun: { name: 'bun', available: true, version: '1.2.18', raw: null, installHint: '' },
    claude: { name: 'claude', available: false, version: null, raw: null, installHint: '' },
    git: { name: 'git', available: true, version: '2.4', raw: null, installHint: '' },
    curl: { name: 'curl', available: true, version: '8', raw: null, installHint: '' },
    jq: { name: 'jq', available: true, version: '1.7', raw: null, installHint: '' },
  },
  hooks: {
    path: '/h/.claude/settings.json', exists: true, parsed: true, spyglassDir: '/s', events: [],
    registeredCount: 10, expectedCount: 10, fileSize: 1, totalRegistered: 27, profileEventCount: 27,
    missingProfileEvents: ['Stop'],
    hookFiles: { source: 'bundled', spyglassDir: '/s', script: '/s/hooks/spyglass-collect.sh', profile: '/s/p', missing: [] },
  },
  graph: { configFile: '/cfg', circuit: { state: 'OPEN', consecutiveFailures: 3, fallbackRate: 0.5 }, sync: { running: true, cursor: 42 }, cacheDir: '/g', cacheSizeBytes: 2048 },
  server: { port: 45277, pid: 4321, uptimeSec: 3661, bunVersion: '1.2.18', spyglassHome: '/h/.spyglass', logsDir: '/h/.spyglass/logs', cwd: '/c' },
  ladybug: { installed: true },
  proxy: null,
  sqlite: null,
  retention: { days: 30 },
};
const sqlite: SqliteInfo = {
  dbPath: '/h/.spyglass/spyglass.db', dbSizeBytes: 8192, migration: { version: 75, filename: '075_x.sql' }, cliVersion: null,
  cas: { artifactCount: 3, chunkRefCount: 9, casRowCount: 5, logicalBytes: 4096, uniqueBytes: 1024, storedBytes: 1024, savedBytes: 3072, savedPct: 75 },
};
const ladybug: LadybugStatus = { method: 'brew', installed: true, version: '0.16.1', bunAvailable: true, brewAvailable: true, npmAvailable: true };
const proxy: ProxyStatus = { shell: 'zsh', profilePath: '/h/.zshrc', profileExisted: true, installed: true, corrupted: false, hasMarkerOpen: true, hasMarkerClose: true };
const logs: LogsData = { dir: '/h/.spyglass/logs', files: [{ name: 'server.log', sizeBytes: 100, mtimeMs: 0 }] };

const all: DiagnosticSources = { status: STATUS_EXAMPLE, diag, sqlite, ladybug, proxy, logs };
const text = (src = all) => formatDiagnosticText(buildDiagnosticSections(src), 0, 'UA');

describe('진단 정보', () => {
  it('화면에서 뺀 기술 정보가 모두 들어 있다', () => {
    const out = text();
    for (const needle of [
      'spyglass: 4.14.0', 'Claude Code: missing', 'port: 45277', 'pid: 4321', 'uptime: 1h 1m',
      'registered: 27 (profile 27)', 'missing events: Stop', 'spyglass-collect.sh',
      'shell: zsh', 'markers open / close: yes / yes',
      'schema: v75 075_x.sql', 'cas: 75.0% saved', 'retention: 30d',
      'engine: Ladybug 0.16.1 (brew)', 'circuit: OPEN · failures 3', 'sync: running · cursor 42',
      'server.log',
    ]) expect(out).toContain(needle);
  });

  it('그래프를 쓰지 않는 서버면 그래프 칸이 없다', () => {
    const off = { ...diag, graph: { ...diag.graph, client: { state: 'off' as const, error: null } } };
    expect(text({ ...all, diag: off, ladybug: { ...ladybug, installed: false } })).not.toMatch(/engine:|circuit:|sync:/);
  });

  it('상태 항목은 id·level·reason 과 detail 을 그대로 담는다', () => {
    expect(text()).toContain('proxy: warn (bypassed) {"lastRequestAt":1765262380000,"bypassedSessions":3');
  });

  it('설정 파일에 쓰이지 않는 키가 있으면 따로 한 줄 — 없으면 줄이 없다', () => {
    const withIgnored = {
      ...STATUS_EXAMPLE,
      items: STATUS_EXAMPLE.items.map((it) => (it.id === 'config' ? { ...it, detail: { ...it.detail, ignoredKeys: ['spyglass.graph.install-timeout-seconds'] } } : it)),
    };
    expect(text({ ...all, status: withIgnored })).toContain('config ignored keys: spyglass.graph.install-timeout-seconds');
    expect(text()).not.toContain('config ignored keys');
  });

  it('조회에 실패한 출처는 빠지고 나머지는 남는다', () => {
    const out = text({ status: null, diag, sqlite: null, ladybug: null, proxy: null, logs: null });
    expect(out).not.toContain('## Status');
    expect(out).not.toContain('## Proxy');
    expect(out).toContain('## Server');
    expect(out).toContain('retention: 30d');
  });

  it('첫 줄에 만든 시각과 브라우저', () => {
    expect(text().split('\n').slice(0, 3)).toEqual(['# spyglass diagnostic info', 'generated: 1970-01-01T00:00:00.000Z', 'browser: UA']);
  });
});

describe('진단 정보 — 홈 경로는 ~ 로 (settings.md #23)', () => {
  const HOME = '/Users/alex';
  const homeDiag: DiagData = {
    ...diag,
    hooks: { ...diag.hooks, path: `${HOME}/.claude/settings.json`, spyglassDir: `${HOME}/.spyglass/app`, hookFiles: { ...diag.hooks.hookFiles!, script: `${HOME}/.spyglass/app/hooks/spyglass-collect.sh` } },
    server: { ...diag.server, spyglassHome: `${HOME}/.spyglass`, logsDir: `${HOME}/.spyglass/logs`, cwd: `${HOME}/work/hub` },
    graph: { ...diag.graph, cacheDir: '/Users/alexander/cache' },
  };
  const src: DiagnosticSources = {
    status: { ...STATUS_EXAMPLE, items: STATUS_EXAMPLE.items.map((it) => (it.id === 'hooks' ? { ...it, detail: { ...it.detail, scriptPath: `${HOME}/x.sh` } } : it)) },
    diag: homeDiag,
    sqlite: { ...sqlite, dbPath: `${HOME}/.spyglass/spyglass.db` },
    ladybug,
    proxy: { ...proxy, profilePath: `${HOME}/.zshrc` },
    logs: { ...logs, dir: `${HOME}/.spyglass/logs` },
  };

  it('복사 텍스트에 홈 경로가 남지 않고 ~ 로 바뀐다 — 상태 detail JSON 안도', () => {
    const out = text(src);
    expect(out).not.toContain(`${HOME}/`);
    for (const needle of [
      'settings.json: ~/.claude/settings.json', 'home: ~/.spyglass', 'cwd: ~/work/hub', 'logsDir: ~/.spyglass/logs',
      'profile: ~/.zshrc', 'db: ~/.spyglass/spyglass.db', 'dir: ~/.spyglass/logs', '"scriptPath":"~/x.sh"',
    ]) expect(out).toContain(needle);
  });

  it('이름이 홈으로 시작할 뿐인 다른 폴더는 그대로 둔다', () => {
    expect(text(src)).toContain('/Users/alexander/cache');
  });

  it('settings.json 경로가 없으면 셸 설정 파일 위치로 홈을 안다', () => {
    const out = text({ ...src, diag: null });
    expect(out).toContain('profile: ~/.zshrc');
    expect(out).toContain('db: ~/.spyglass/spyglass.db');
  });

  it('홈을 알 수 없으면 경로를 그대로 둔다', () => {
    const out = text({ status: null, diag: null, sqlite: src.sqlite, ladybug: null, proxy: null, logs: null });
    expect(out).toContain(`db: ${HOME}/.spyglass/spyglass.db`);
  });
});
