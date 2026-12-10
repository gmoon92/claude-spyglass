/**
 * features/session-detail/TurnRows.tsx — 활성 턴 로그 행 빌더 (P3-05)
 *
 * 원본: assets/js/session-detail/turn-rows.js#makeTurnLogRows (turn-rows.js:344).
 *
 * 전략(D형 골든마스터 — makeTurnLogRows 출력 동치):
 *  - prompt 행 + (turn.items[] | 폴백 시간순 머지) 본문 행을 RequestRow(P2-04) 로 1:1 위임.
 *  - 각 본문 행에 data-chip-key 주입 — 키는 **turn-rows.js#chipKeyForRequest SSoT 를 import 재사용**.
 *    chipKey/chipFromRequest/chipKeyForRequest 를 재구현하지 않는다(tasks.json P3-05 "chipKey SSoT 재구현 금지").
 *  - prompt 행은 chip-key 없음(원본 turn-rows.js:355 — prompt 에는 spine 칩이 없다).
 *
 * 폴백 머지(legacyInterleave): turn-rows.js:389 의 private 폴백과 동일한 결정론적 시간순 머지.
 *   이는 칩-키 SSoT 가 아니라 행 정렬 보정이므로(서버 items[] 미제공 구버전 전용) 동일 로직을 둔다.
 *
 * 열 정렬(AS-13): sort 가 켜지면 본문 행을 출력 토큰·응답 시간 순으로 놓고, 값 없는 행(값 없는 본문 행·사용자 입력 행)은
 *   방향과 관계없이 맨 아래에 둔다(5.0.0 S3 — 예전엔 사용자 입력 행이 맨 위에 붙어 오름·내림 모두 '—' 가 맨 위였다).
 *   칩 키는 정렬 전 원래 순서에서 먼저 계산한다(응답 순번 respSeq 가 순서에 달려 있다 — 정렬 뒤 계산하면 칩 점프가 엉뚱한 행으로 간다).
 *   값이 없는(0·없음 — 화면 '—') 행은 방향과 상관없이 아래로, 같은 값은 원래 순서.
 *
 * @module features/session-detail/TurnRows
 */
import { Fragment, useMemo, type ReactElement } from 'react';
import { RequestRow } from '../../components/render';
import type { RequestSort } from '../../components/render/RequestTableHead';
// chipKey SSoT — 원본 turn-rows.js export 를 그대로 재사용(재구현 금지).
import { chipKeyForRequest } from './turn-rows';

interface RowLike {
  id?: string | null;
  type?: string | null;
  // RequestRow(P2-04) 의 RowLike 와 동일하게 string|null — 폴백 머지의 산술 비교는 ts() 캐스트로 처리.
  timestamp?: string | null;
  [k: string]: unknown;
}

interface TurnItemLike {
  kind: 'tool' | 'response';
  request: RowLike;
}

interface TurnLike {
  prompt?: RowLike | null;
  items?: TurnItemLike[] | null;
  tool_calls?: RowLike[] | null;
  responses?: RowLike[] | null;
  [k: string]: unknown;
}

interface TurnRowsProps {
  turn: TurnLike | null | undefined;
  /** Map<requestId, Set<string>> — Spike/loop/slow 뱃지 부여용(원본 opts.anomalyFlags). */
  anomalyFlags?: Map<string, Set<string>> | null;
  /** 활성 턴 좁힘 정책(원본 opts.showSession 기본 false). */
  showSession?: boolean;
  /** 열 정렬 — 없으면 원래 순서(SessionLog 가 상태를 든다). */
  sort?: RequestSort | null;
}

/** 정렬 값 — 출력 토큰·응답 시간. 0·없음은 null(화면 '—', 맨 아래). */
function sortValue(r: RowLike, key: RequestSort['key']): number | null {
  const v = key === 'out' ? r.tokens_output : r.duration_ms;
  return typeof v === 'number' && v > 0 ? v : null;
}

/**
 * 서버 인터리빙(turn.items)을 제공하지 않는 구버전 응답을 위한 폴백.
 * tool_calls/responses 를 timestamp 기준 머지 → `{kind, request}` 시퀀스.
 * 원본 turn-rows.js#legacyInterleave (private) 와 동일.
 */
function legacyInterleave(toolCalls: RowLike[], responses: RowLike[]): TurnItemLike[] {
  // 원본 turn-rows.js:390-401 의 비교식 `(x.timestamp || 0)` 을 그대로 보존한다.
  //   ISO 문자열 timestamp 는 산술이 NaN 이 되어 정렬은 no-op, `<=` 는 사전식 비교가 되는데
  //   서버 SSoT(items[]) 가 있는 경로에선 이 폴백을 타지 않으므로 구버전 동작을 1:1 미러한다.
  const ts = (x: RowLike) => (x.timestamp || 0) as number | string;
  const tools = toolCalls.slice().sort((a, b) => (ts(a) as number) - (ts(b) as number));
  const resps = responses.slice().sort((a, b) => (ts(a) as number) - (ts(b) as number));
  const out: TurnItemLike[] = [];
  let i = 0;
  for (const r of resps) {
    while (i < tools.length && ts(tools[i]) <= ts(r)) {
      out.push({ kind: 'tool', request: tools[i++] });
    }
    out.push({ kind: 'response', request: r });
  }
  while (i < tools.length) out.push({ kind: 'tool', request: tools[i++] });
  return out;
}

/**
 * 활성 턴의 prompt + 본문 행을 RequestRow 시퀀스로 렌더한다.
 * makeTurnLogRows(turn, {anomalyFlags, showSession}) 의 React 대응물.
 */
export function TurnRows({ turn, anomalyFlags = null, showSession = false, sort = null }: TurnRowsProps): ReactElement | null {
  // makeTurnLogRows 출력(ReactElement 배열)을 입력 불변 시 메모이즈한다(meta-docs-perf 2026-06-07).
  //   과거엔 매 렌더마다 행별 opts={{...}} 새 객체 + r={...request} 새 객체를 만들어 RequestRow(memo)의
  //   shallow 비교를 전부 깨뜨렸다 — anomaly/SSE 갱신 한 번에 활성 턴 전체(수백 행)가 재렌더되고 각 행이
  //   payload 를 재파싱. turn/anomalyFlags/showSession 이 같으면 동일 element 배열을 재사용해 React 가
  //   하위 행 재조정을 통째로 건너뛴다(피드 feedRowOpts 안정화 패턴과 동일 취지, BrowseLayout 선례).
  const rows = useMemo<ReactElement[] | null>(() => {
    if (!turn) return null;

    // 세션 상세 뷰는 9컬럼(showSession=false) 또는 10컬럼(showSession=true).
    // 기본값 FEED_EXPAND_COLS=10 이 9컬럼 테이블에 걸리면 레이아웃이 깨지므로 명시 주입.
    const expandCols = showSession ? 10 : 9;

    const rowOpts = (r: RowLike) => ({
      showSession,
      anomalyFlags: anomalyFlags?.get(String(r.id)) ?? null,
      expandCols,
    });

    const out: ReactElement[] = [];

    // 1) prompt 행 — chip-key 없음(원본 turn-rows.js:356-359). 정렬 중에는 값이 없는 행이라 맨 아래로(아래 3).
    const promptRow = turn.prompt
      ? (() => {
        const promptReq: RowLike = { ...turn.prompt, type: 'prompt' };
        return <RequestRow key="prompt" r={promptReq} opts={rowOpts(promptReq)} />;
      })()
      : null;
    if (promptRow && !sort) out.push(promptRow);

    // 2) 본문 행 — 서버 items[] 우선, 미제공 시 시간순 머지 폴백(원본 turn-rows.js:362-378).
    let respSeq = 0;
    const walkItems = turn.items?.length
      ? turn.items
      : legacyInterleave(turn.tool_calls ?? [], turn.responses ?? []);

    // 칩 키는 원래 순서에서 먼저 — 정렬은 그 뒤에 행만 옮긴다.
    const body: Array<{ idx: number; req: RowLike; chipKey: string }> = [];
    walkItems.forEach((it, idx) => {
      if (it.kind === 'response') {
        respSeq += 1;
        const req: RowLike = { ...it.request, type: 'response' };
        body.push({ idx, req, chipKey: chipKeyForRequest(req, respSeq) });
      } else if (it.kind === 'tool') {
        const req: RowLike = { ...it.request, type: 'tool_call' };
        body.push({ idx, req, chipKey: chipKeyForRequest(req, respSeq) });
      }
    });

    if (sort) {
      const sign = sort.dir === 'desc' ? -1 : 1;
      body.sort((a, b) => {
        const x = sortValue(a.req, sort.key);
        const y = sortValue(b.req, sort.key);
        if (x === null || y === null) return x === y ? a.idx - b.idx : x === null ? 1 : -1;
        return x === y ? a.idx - b.idx : sign * (x - y);
      });
    }

    for (const { idx, req, chipKey } of body) {
      out.push(<RequestRow key={`body-${idx}`} r={req} opts={{ ...rowOpts(req), chipKey }} />);
    }
    // 3) 정렬 중 — 사용자 입력 행은 출력·응답 시간 값이 없어('—') 방향과 관계없이 맨 아래(5.0.0 S3, 값 없는 본문 행과 같은 규칙).
    if (promptRow && sort) out.push(promptRow);

    return out;
  }, [turn, anomalyFlags, showSession, sort]);

  if (!rows) return null;
  return <Fragment>{rows}</Fragment>;
}
