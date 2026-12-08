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

  it('상태 항목은 id·level·reason 과 detail 을 그대로 담는다', () => {
    expect(text()).toContain('proxy: warn (bypassed) {"lastRequestAt":1765262380000,"bypassedSessions":3');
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
