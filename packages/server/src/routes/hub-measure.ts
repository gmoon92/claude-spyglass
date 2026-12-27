/**
 * /api/measure 라우트 — 허브가 지침·도구 비용을 실측할 때 쓰는 집계. 원문 없이 이름과 숫자만 준다.
 *
 * @description
 *   변경 이유: "실측 집계를 어떤 단위·조건으로 줄지" 정책 변경. 집계는 storage queries/hub-measure.ts, 계산 상태는 hub-measure/service.ts.
 *
 *   - GET /api/measure/tool-results       도구별·Bash 명령별 호출 수와 결과 바이트, 호출이 하나뿐인 응답의 토큰 합
 *   - GET /api/measure/instruction-loads  지침 파일 × hub_role × cwd 별 주입 횟수와 바이트, 도구로 읽은 문서(doc_reads),
 *       문서마다 실린 판(versions — 파일 전체 sha256)과 판을 모르는 수(unhashed, 까닭별)
 *       doc_reads 의 loads·sessions 는 읽은 것이 확인된 것만 센다. Bash 명령에 적혔을 뿐인 것은 unconfirmed 다
 *       file_path=<절대 경로>·session_id=<id> : 그 문서·그 세션만. 하나라도 주면 한 건씩 적은 events 도 준다(최대 5,000건)
 *       기록이 없다고 실리지 않은 것이 아니다 — recorded_since 전의 것과 not_observed 의 길은 기록하지 못한다
 *   - GET /api/measure/human-prompts      프롬프트 하나씩 — 시각·세션·턴·역할·글자 수와 종류(사람이 침·붙여 넣음·예약·다른 세션 등)
 *       kind=<종류> : 목록에 실을 종류만. 여러 번 쓸 수 있다. 종류별 합은 늘 전체를 센다(종류 이름은 hub-measure/human-prompts.ts)
 *   - GET /api/measure/hook-blocks        PreToolUse 훅이 막은 호출 하나씩 — 시각·세션·역할·훅 이름·도구
 *     두 목록은 오래된 순으로 최대 5,000행이다. 넘으면 truncated: true — 기간을 나눠 부른다
 *
 *   공통 매개변수:
 *     from·to        : ms epoch(둘 다 포함). 없으면 최근 7일. 한 번에 최대 31일
 *     cwd_prefix     : 이 폴더와 그 아래만(폴더 경계로 비교)
 *     exclude_prefix : 뺄 폴더. 여러 번 쓸 수 있다
 *     cwd_by         : session_start(기본 — 세션이 시작한 폴더) | event(이벤트가 난 폴더)
 *
 *   응답(계산은 Worker 에서 한다 — 처음에는 202 를 받고 다시 부른다):
 *     200 { success, status:'ready', data, meta:{ computed_ms } } — 같은 매개변수는 5분 캐시
 *     202 { success, status:'computing', retry_after_ms }
 *     400 잘못된 매개변수 · 500 계산 실패 · 503 Worker 를 쓸 수 없음(메인 스레드에서는 계산하지 않는다)
 */
import type { MeasureQuery } from '@spyglass/storage';
import { PROMPT_KINDS } from '../hub-measure/human-prompts';
import { getMeasureState, type MeasureOp } from '../hub-measure/service';
import { jsonResponse, type RouteHandler } from './_shared';

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_WINDOW_MS = 7 * DAY_MS;
const MAX_WINDOW_MS = 31 * DAY_MS;
const RETRY_AFTER_MS = 1_000;

const OPS: Record<string, MeasureOp> = {
  '/api/measure/tool-results': 'tool-results',
  '/api/measure/instruction-loads': 'instruction-loads',
  '/api/measure/human-prompts': 'human-prompts',
  '/api/measure/hook-blocks': 'hook-blocks',
};

/** 매개변수 해석. 잘못된 값은 조용히 넘기지 않고 이유를 돌려준다 — 실측이 다른 조건으로 계산되면 안 된다. */
function parseQuery(op: MeasureOp, params: URLSearchParams, now: number): MeasureQuery | string {
  const ms = (key: string, fallback: number): number => {
    const raw = params.get(key);
    return raw === null || raw === '' ? fallback : Number(raw);
  };
  const to = ms('to', now);
  const from = ms('from', to - DEFAULT_WINDOW_MS);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 'from and to must be epoch milliseconds';
  if (from > to) return 'from must not be after to';
  if (to - from > MAX_WINDOW_MS) return 'window must be 31 days or less';
  const cwdBy = params.get('cwd_by') || 'session_start';
  if (cwdBy !== 'session_start' && cwdBy !== 'event') return 'cwd_by must be session_start or event';
  const folders = [params.get('cwd_prefix') ?? '', ...params.getAll('exclude_prefix')].filter((p) => p !== '');
  if (folders.some((p) => !p.startsWith('/'))) return 'cwd_prefix and exclude_prefix must be absolute paths';
  const kinds = params.getAll('kind');
  if (kinds.length > 0 && op !== 'human-prompts') return 'kind is only for human-prompts';
  if (kinds.some((k) => !(PROMPT_KINDS as readonly string[]).includes(k))) return `kind must be one of ${PROMPT_KINDS.join(', ')}`;
  const filePath = params.get('file_path') || undefined;
  const sessionId = params.get('session_id') || undefined;
  if ((filePath || sessionId) && op !== 'instruction-loads') return 'file_path and session_id are only for instruction-loads';
  if (filePath && !filePath.startsWith('/')) return 'file_path must be an absolute path';
  return { from, to, cwdPrefix: params.get('cwd_prefix') || undefined, excludePrefixes: params.getAll('exclude_prefix').filter(Boolean), cwdBy, kinds: kinds.length > 0 ? kinds : undefined, filePath, sessionId };
}

export const hubMeasureRouter: RouteHandler = (_req, _db, url, path, method) => {
  const op = OPS[path];
  if (!op || method !== 'GET') return null;

  const query = parseQuery(op, url.searchParams, Date.now());
  if (typeof query === 'string') return jsonResponse({ success: false, error: query }, 400);

  // 기간을 주지 않은 요청은 지금 시각이 매번 달라, 해석한 값이 아니라 받은 매개변수를 키로 쓴다.
  const p = url.searchParams;
  const cacheKey = JSON.stringify([p.get('from'), p.get('to'), query.cwdPrefix, query.excludePrefixes, query.cwdBy, query.kinds, query.filePath, query.sessionId]);
  const state = getMeasureState(op, cacheKey, query);
  switch (state.status) {
    case 'computing':
      return jsonResponse({ success: true, status: 'computing', retry_after_ms: RETRY_AFTER_MS }, 202);
    case 'failed':
      return jsonResponse({ success: false, error: state.error }, 500);
    case 'unavailable':
      return jsonResponse({ success: false, error: 'compute worker is not available' }, 503);
    default:
      return jsonResponse({ success: true, status: 'ready', data: state.value, meta: { computed_ms: state.computedMs } });
  }
};
