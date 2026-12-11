/**
 * cli/checks/status.ts — `spyglass doctor` 의 상태 줄 7개(버전·훅·프록시·디스크·설정 파일·관계 그래프·구독 한도). 화면과 같은 판정(B7).
 *
 * 책임:
 *   - loadStatusReport: 떠 있는 서버의 GET /api/status 를 먼저 쓴다(화면과 똑같은 값 — 버전 확인 결과 포함).
 *     서버가 없거나 옛 서버면 같은 함수(collectStatusInputs → evaluateStatus)로 로컬 계산한다.
 *   - statusCheckResults: 판정 결과를 doctor 출력 줄(CheckResult)로 바꾼다. 판정은 하지 않는다.
 *   문구는 locales 의 checks.status.<id>.<reason>, 힌트는 checks.status.<id>.<reason>-hint.
 *
 * 의존성: ../../status/{collect,evaluate}, @spyglass/storage(getDatabase), ../../runtime/config(PORT·HOST), ../../i18n
 *
 * 호출 흐름: cli/doctor.ts → loadStatusReport → statusCheckResults → log
 */

import { closeDatabase, getDatabase } from '@spyglass/storage';
import type { CheckResult } from '../output';
import { t } from '../../i18n';
import { collectStatusInputs } from '../../status/collect';
import { evaluateStatus, type StatusLevel, type StatusReport } from '../../status/evaluate';
import { HOST, PORT } from '../../runtime/config';

/** 서버 응답 대기 — doctor 를 붙잡지 않게 짧게. */
const SERVER_TIMEOUT_MS = 1000;

const LEVEL_TO_CHECK: Record<StatusLevel, CheckResult['status']> = { ok: 'ok', warn: 'warn', error: 'fail' };

interface LoadOptions {
  origin?: string;
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  /** 서버를 못 쓸 때의 로컬 계산. 테스트가 바꿔 끼운다. */
  local?: () => Promise<StatusReport>;
}

/** 서버 결과 우선, 없으면 로컬 계산. */
export async function loadStatusReport(opts: LoadOptions = {}): Promise<StatusReport> {
  const origin = opts.origin ?? `http://${HOST}:${PORT}`;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SERVER_TIMEOUT_MS);
  try {
    const res = await fetchImpl(`${origin}/api/status`, { signal: controller.signal });
    if (res.ok) {
      const body = (await res.json()) as { success?: boolean; data?: StatusReport };
      if (body.success === true && body.data && Array.isArray(body.data.items)) return body.data;
    }
  } catch { /* 서버 없음 — 로컬 계산 */ } finally {
    clearTimeout(timer);
  }
  return (opts.local ?? computeLocally)();
}

async function computeLocally(): Promise<StatusReport> {
  const db = getDatabase();
  try {
    return evaluateStatus(await collectStatusInputs(db.instance));
  } finally {
    closeDatabase();
  }
}

/**
 * 판정 결과 → doctor 줄. 항목 순서 그대로.
 * 설정 파일에 쓰이지 않는 키(detail.ignoredKeys)가 있으면 설정 파일 줄 다음에 주의 한 줄을 더한다 — 지운 키·오타는
 * 조용히 무시되어 사용자가 적용됐다고 믿기 쉽다. 예전 서버 응답에는 이 필드가 없다(그때는 줄을 더하지 않는다).
 */
export function statusCheckResults(report: StatusReport): CheckResult[] {
  return report.items.flatMap((item) => {
    const vars = messageVars(item.detail);
    const key = `checks.status.${item.id}.${item.reason}`;
    const result: CheckResult = { status: LEVEL_TO_CHECK[item.level], message: t(key, vars) };
    if (item.level !== 'ok') result.hint = t(`${key}-hint`, vars);
    const ignored = item.id === 'config' && Array.isArray(item.detail.ignoredKeys) ? item.detail.ignoredKeys.map(String) : [];
    if (ignored.length === 0) return [result];
    return [result, {
      status: 'warn' as const,
      message: t('checks.status.config.ignored-keys', { count: ignored.length, keys: ignored.join(', ') }),
      hint: t('checks.status.config.ignored-keys-hint'),
    }];
  });
}

/** 문구에 넣을 값 — 판정 detail 에서 사람이 읽을 형태로. */
function messageVars(d: Record<string, unknown>): Record<string, string | number> {
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
  const lastEventAt = typeof d.lastEventAt === 'number' ? d.lastEventAt : null;
  return {
    version: str(d.runningVersion),
    // 업데이트하면 실행될 버전(update 묶음) — 다시 시작만 남은 경우 최신 태그와 다를 수 있다. 옛 서버 응답이면 최신 태그.
    latest: (str(d.updateVersion) || str(d.latestTag)).replace(/^[vV]/, ''),
    path: list(d.missingFiles)[0] ?? str(d.path),
    count: typeof d.count_429_1h === 'number' ? d.count_429_1h
      : typeof d.bypassedSessions === 'number' ? d.bypassedSessions : list(d.missingProfileEvents).length,
    events: list(d.missingProfileEvents).join(', '),
    retired: list(d.retiredEvents).join(', '),
    minutes: lastEventAt === null ? 0 : Math.max(0, Math.round((Date.now() - lastEventAt) / 60_000)),
    free: typeof d.freeBytes === 'number' ? Math.round(d.freeBytes / (1024 * 1024)) : 0,
    error: str(d.error),
    dir: str(d.registeredDir),
    serverDir: str(d.serverDir),
  };
}
