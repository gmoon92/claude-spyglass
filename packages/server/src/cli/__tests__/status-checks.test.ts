/**
 * status-checks — `spyglass doctor` 가 화면과 같은 판정(status/evaluate.ts)을 출력하는지 (B7).
 *
 * 버그: doctor 는 훅 6개 기준·settings.json 문자열·"최근 5분 활동"(초·밀리초를 섞어 늘 통과)으로 따로 판정해
 *   설정 화면(10개 기준)과 결과가 달랐다.
 *
 * 단정:
 *  - 상태 항목 6개를 순서대로 한 줄씩. level ok→ok, warn→warn, error→fail.
 *  - 판정이 가능한 모든 reason 에 4개 언어 문구가 있다(키가 그대로 새지 않음). 문제·주의 줄에는 힌트가 있다.
 *  - 서버가 응답하면 그 결과(화면과 같은 값)를, 못 하면 같은 함수로 로컬 계산한 결과를 쓴다.
 */

import { afterAll, describe, expect, it } from 'bun:test';
import { statusCheckResults, loadStatusReport } from '../checks/status';
import type { StatusItem, StatusReport } from '../../status/evaluate';
import { i18n, initI18n } from '../../i18n';

initI18n('ko');
afterAll(async () => { await i18n.changeLanguage('ko'); });

/** evaluate.ts 가 낼 수 있는 모든 (id, reason, level). evaluate.test.ts 와 같은 목록. */
const ALL: Array<[StatusItem['id'], string, StatusItem['level']]> = [
  ['version', 'up-to-date', 'ok'], ['version', 'checking', 'ok'], ['version', 'update-available', 'warn'],
  ['version', 'check-failed', 'warn'],
  ['hooks', 'receiving', 'ok'], ['hooks', 'idle', 'ok'], ['hooks', 'profile-incomplete', 'warn'],
  ['hooks', 'not-registered', 'error'], ['hooks', 'settings-broken', 'error'], ['hooks', 'script-missing', 'error'],
  ['hooks', 'not-receiving', 'error'], ['hooks', 'dir-mismatch', 'warn'], ['hooks', 'retired-hooks', 'error'],
  ['proxy', 'receiving', 'ok'], ['proxy', 'idle', 'ok'], ['proxy', 'not-installed', 'warn'], ['proxy', 'bypassed', 'warn'],
  ['proxy', 'corrupted', 'error'],
  ['disk', 'enough', 'ok'], ['disk', 'unknown', 'ok'], ['disk', 'low', 'warn'], ['disk', 'critical', 'error'],
  ['config', 'valid', 'ok'], ['config', 'absent', 'ok'], ['config', 'parse-error', 'warn'],
  ['graph', 'ready', 'ok'], ['graph', 'unreadable', 'warn'],
  ['limits', 'ok', 'ok'], ['limits', 'no-data', 'ok'], ['limits', 'warning', 'warn'], ['limits', 'throttled', 'warn'], ['limits', 'rejected', 'error'],
];

const DETAIL = {
  runningVersion: '4.14.0', latestTag: 'v4.14.1', missingFiles: ['/x/hooks/spyglass-collect.sh'],
  missingProfileEvents: ['PostCompact'], retiredEvents: ['WorktreeCreate'], lastEventAt: Date.now() - 120_000, bypassedSessions: 3,
  freeBytes: 180 * 1024 * 1024, path: '/h/.spyglass/config/application.yml', error: 'bad indentation',
  registeredDir: '/old/claude-spyglass', serverDir: '/opt/spyglass',
};

function report(items: Array<[StatusItem['id'], string, StatusItem['level']]>): StatusReport {
  return {
    overall: 'ok',
    checkedAt: Date.now(),
    recordsUnread: false,
    items: items.map(([id, reason, level]) => ({ id, reason, level, fix: null, detail: DETAIL })),
  };
}

describe('statusCheckResults', () => {
  it('level → doctor 상태(ok·warn·fail), 항목 순서 유지', () => {
    const r = statusCheckResults(report([['version', 'up-to-date', 'ok'], ['hooks', 'profile-incomplete', 'warn'], ['disk', 'critical', 'error']]));
    expect(r.map((x) => x.status)).toEqual(['ok', 'warn', 'fail']);
  });

  for (const lang of ['ko', 'en', 'ja', 'zh'] as const) {
    it(`${lang}: 모든 reason 에 문구가 있고 문제·주의 줄에는 힌트가 있다`, async () => {
      await i18n.changeLanguage(lang);
      const results = statusCheckResults(report(ALL));
      results.forEach((res, i) => {
        const [id, reason, level] = ALL[i];
        expect(res.message.startsWith('checks.')).toBe(false);
        expect(res.message).not.toContain('{');
        if (level !== 'ok') {
          expect(res.hint).toBeDefined();
          expect(res.hint!.startsWith('checks.')).toBe(false);
        }
        if (id === 'hooks' && reason === 'script-missing') expect(res.message).toContain('/x/hooks/spyglass-collect.sh');
        if (id === 'proxy' && reason === 'bypassed') expect(res.message).toContain('3');
        if (id === 'hooks' && reason === 'retired-hooks') expect(res.message).toContain('WorktreeCreate');
        if (id === 'hooks' && reason === 'dir-mismatch') {
          expect(res.message).toContain('/old/claude-spyglass');
          expect(res.message).toContain('/opt/spyglass');
        }
      });
    });
  }
});

describe('statusCheckResults — 설정 파일의 쓰이지 않는 키 (1a82009 뒤 점검)', () => {
  const withIgnored = (keys: string[]): StatusReport => ({
    overall: 'ok',
    checkedAt: Date.now(),
    recordsUnread: false,
    items: [{ id: 'config', level: 'ok', reason: 'valid', fix: null, detail: { path: '/h/a.yml', error: null, ignoredKeys: keys } }],
  });

  for (const lang of ['ko', 'en', 'ja', 'zh'] as const) {
    it(`${lang}: 설정 파일 줄 다음에 주의 한 줄 — 키 이름과 고치는 법`, async () => {
      await i18n.changeLanguage(lang);
      const r = statusCheckResults(withIgnored(['spyglass.graph.install-timeout-seconds', 'spyglass.server.prot']));
      expect(r.map((x) => x.status)).toEqual(['ok', 'warn']);
      expect(r[1].message).toContain('spyglass.graph.install-timeout-seconds, spyglass.server.prot');
      expect(r[1].message.startsWith('checks.')).toBe(false);
      expect(r[1].message).not.toContain('{');
      expect(r[1].hint && !r[1].hint.startsWith('checks.')).toBe(true);
    });
  }

  it('없으면 줄을 더하지 않는다(예전 서버 응답처럼 필드가 없어도)', () => {
    expect(statusCheckResults(withIgnored([])).length).toBe(1);
    const old = withIgnored([]);
    delete (old.items[0].detail as Record<string, unknown>).ignoredKeys;
    expect(statusCheckResults(old).length).toBe(1);
  });
});

describe('loadStatusReport', () => {
  const remote: StatusReport = { overall: 'warn', checkedAt: 1, recordsUnread: false, items: [] };

  it('서버가 응답하면 그 결과를 쓴다(화면과 같은 값)', async () => {
    let calledUrl = '';
    const r = await loadStatusReport({
      origin: 'http://127.0.0.1:45277',
      fetchImpl: async (url: string | URL | Request) => { calledUrl = String(url); return new Response(JSON.stringify({ success: true, data: remote })); },
      local: async () => { throw new Error('local 은 부르지 않는다'); },
    });
    expect(calledUrl).toBe('http://127.0.0.1:45277/api/status');
    expect(r).toEqual(remote);
  });

  it('서버가 없거나 옛 서버(404)면 같은 함수로 로컬 계산', async () => {
    const local: StatusReport = { overall: 'ok', checkedAt: 2, recordsUnread: false, items: [] };
    expect(await loadStatusReport({ origin: 'http://127.0.0.1:1', fetchImpl: async () => { throw new Error('ECONNREFUSED'); }, local: async () => local })).toEqual(local);
    expect(await loadStatusReport({ origin: 'http://127.0.0.1:1', fetchImpl: async () => new Response('{}', { status: 404 }), local: async () => local })).toEqual(local);
  });
});
