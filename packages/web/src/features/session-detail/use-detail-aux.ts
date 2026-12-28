/**
 * features/session-detail/use-detail-aux.ts — 상세 보조 탭(LLM Input·System 라이브러리) 데이터 오케스트레이션 훅
 *
 * 원본 부수효과:
 *  - turn-views.js#setDetailView('llm')  → showLatestLlmInput()(llm-input-view.js:154):
 *      세션 proxy 목록 fetch → 활성(latest) 선택 → renderLlmInput(messages + system 본문 lazy).
 *  - turn-views.js#setDetailView('syslib') → loadSystemPromptLibrary()(system-prompt-library.js:75):
 *      /api/system-prompts 목록 fetch(1회 캐시, 정렬은 클라이언트).
 *
 * 이식 형태(use-session-detail.ts 패턴 동형):
 *  - LLM Input: 세션 변경 시 proxy 목록 fetch → latest(timestamp 최대) 자동 선택 → 사용자가
 *    셀렉터로 다른 proxy 선택 시 messages/system 재fetch. AbortController 로 세션·요청 전환 시 abort.
 *  - SysLib: 세션과 무관한 카탈로그라 1회 fetch(컴포넌트 마운트 시) — 정렬은 SystemPromptLibrary 가 담당.
 *
 * 비책임(presentation 소유 아님): 본 훅은 fetch·상태만, 렌더는 LLMInput / SystemPromptLibrary 가 담당.
 *
 * @module features/session-detail/use-detail-aux
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useScreen, useWhenHidden } from '../../lib/screen-visible';
import {
  fetchSessionProxyList,
  fetchProxyMessages,
  fetchSystemPrompt,
  fetchSystemPromptLibrary,
  type ProxyMetaRow,
  type SysLibRowRaw,
  type SystemPromptResult,
} from './detail-aux-fetcher';
import { latestRead } from '../../lib/latest-read';
import { useSSEStore } from '../../stores/sse-store';
import { readView, useKept, viewKey } from '../../stores/view-store';

/** 세션의 요청 목록과 전체 건수. */
interface HeldList {
  rows: ProxyMetaRow[];
  total: number;
}
/**
 * 화면에 보이는 요청 원문. 세션마다 하나만 둔다 — 원문 하나가 수 MB 라 요청마다 두면 실시간 추적 중에 계속 쌓인다.
 * 요청을 바꾸면 새 원문이 올 때까지 앞 원문을 그대로 보인다.
 */
interface HeldBody {
  requestId: string;
  messages: unknown[];
  systemHash: string | null;
  systemSize: number | null;
  systemContent: string | null;
  systemMeta: SystemPromptResult['meta'];
  decodeError: string | null;
}
// 받기 전의 빈 값 — 렌더마다 새 배열이면 이것을 보는 파생이 매번 다시 돈다.
const NO_PROXIES: ProxyMetaRow[] = [];
const NO_MESSAGES: unknown[] = [];

/** latest proxy 선택 — timestamp 최대(원본 list[list.length-1] 가정 + 안전 비교). */
function pickLatest(list: ProxyMetaRow[]): ProxyMetaRow | null {
  if (list.length === 0) return null;
  return list.reduce((a, b) => {
    const ta = Number((a as { timestamp?: number }).timestamp ?? 0);
    const tb = Number((b as { timestamp?: number }).timestamp ?? 0);
    return tb >= ta ? b : a;
  });
}

/**
 * 처음(또는 [최신으로]) 고를 요청 — 원본을 읽을 수 있는 가장 최근 요청(5.0.0 S4).
 * 서버 목록이 행마다 payload_readable 을 준다(storage getProxyRequestsBySession — 보관 파일이 사라졌거나 본문이 없으면 false).
 * 마지막 요청 원본이 없으면 첫 화면이 빨간 '요청 원본을 읽지 못했습니다' 였다. 하나도 읽을 수 없으면 가장 최근 요청.
 * payload_readable 을 주지 않는 옛 서버면(undefined) 읽을 수 있는 것으로 본다.
 */
function pickInitial(list: ProxyMetaRow[]): ProxyMetaRow | null {
  const readable = list.filter((r) => (r as { payload_readable?: unknown }).payload_readable !== false);
  return pickLatest(readable) ?? pickLatest(list);
}

/** useLlmInput 반환 — LLMInput 컴포넌트 props 묶음. */
export interface UseLlmInputResult {
  requestId: string;
  systemHash: string | null;
  systemSize: number | null;
  systemContent: string | null;
  systemMeta: SystemPromptResult['meta'];
  messages: unknown[];
  decodeError: string | null;
  /** 세션 proxy 요청 오름차순 — 상한(500)을 넘는 세션은 가장 최근 것들만. */
  proxyList: ProxyMetaRow[];
  /** 세션 전체 proxy 요청 수(proxyList 가 잘렸으면 그보다 크다) — 칩 번호를 세션 기준으로 맞춘다. */
  proxyTotal: number;
  /** 셀렉터 변경 — 다른 proxy 요청 선택(원본 renderLlmInput 재호출). 수동 선택은 LIVE 추적 해제. */
  selectProxy: (id: string) => void;
  /**
   * 세션 LIVE 추적 중 여부(payload-chat-redesign 2차). true 면 이 세션에 새 proxy 호출이 도착할 때
   * 자동으로 최신 페이로드로 점프한다(녹화 재생 메타포 폐기). selectProxy(수동) 시 false 로 해제.
   */
  isLive: boolean;
  /** 추적 해제 상태에서 아직 보지 않은 신규 proxy 도착 수(LLMInput "새 요청 N ↓" 알림). */
  pendingNewCount: number;
  /** 최신으로 복귀 — LIVE 추적 재개 + 최신 proxy 선택 + pending 리셋. */
  followLatest: () => void;
  /**
   * 대화방 "작성 중" 신호(payload-chat-redesign 3차, A안 — 프론트 hook 휴리스틱).
   * LIVE 추적 중 이 세션에 hook 활동(new_request)이 도착하면 다음 턴 생성 중으로 보고 true.
   * 다음 proxy 완료(새 페이로드 도착) 또는 무활동 타임아웃 시 false. 채팅 타이핑 버블 표시용.
   */
  typing: boolean;
  /** 이 세션의 목록이나 원문을 아직 한 번도 받지 못함 — 빈 대화와 구분한다. */
  loading: boolean;
  /** 목록이나 고른 요청의 원문을 마지막으로 읽다 실패함. 보던 값이 있으면 그대로 두고 함께 알린다. */
  failed: boolean;
  /** 실패한 읽기를 다시 한다 — 고른 요청은 그대로 둔다. */
  retry: () => void;
}

/** proxyFeed 이벤트(느슨)에서 session_id 추출(서버 broadcastNewProxyRequest 가 동봉, 스키마 passthrough). */
function proxySessionId(p: unknown): string | undefined {
  return typeof (p as { session_id?: unknown })?.session_id === 'string'
    ? (p as { session_id: string }).session_id
    : undefined;
}

/** 원문의 화면 저장소 열쇠. */
export const llmBodyView = (sessionId: string | null | undefined): string => viewKey('llm-body', sessionId);

/**
 * useLlmInput — 세션 LLM Input 탭 데이터. enabled(탭 활성) 일 때만 fetch(lazy, 원본 setDetailView 진입 시).
 *  - 세션 변경 시 proxy 목록 fetch → 원본을 읽을 수 있는 가장 최근 요청 자동 선택(pickInitial, 5.0.0 S4).
 *  - 선택 proxy 의 messages + system 본문(hash 있을 때)을 fetch.
 */
export function useLlmInput(
  sessionId: string | null | undefined,
  enabled: boolean,
): UseLlmInputResult {
  // 목록과 원문은 화면 저장소에 둔다 — 탭이나 화면을 옮겼다 돌아와도 지난 대화가 바로 보이고, 새 값이 오면 바뀐다.
  const listView = viewKey('llm-list', sessionId);
  const bodyView = llmBodyView(sessionId);
  const [list, putList] = useKept<HeldList>(listView);
  const [body, putBody] = useKept<HeldBody>(bodyView);
  const proxyList = list?.rows ?? NO_PROXIES;
  const proxyTotal = list?.total ?? 0;
  // SSE effect 가 "이미 목록에 있나" 를 updater 밖에서 보려는 거울(updater 안 setState 는 StrictMode 에서 두 번 돈다).
  const proxyListRef = useRef<ProxyMetaRow[]>(proxyList);
  proxyListRef.current = proxyList;
  const proxyTotalRef = useRef(proxyTotal);
  proxyTotalRef.current = proxyTotal;
  // 고른 요청 — 세션 id 를 함께 두어 다른 세션으로 옮기면 앞 세션의 선택이 남지 않는다. 고르기 전에는 처음 고를 요청.
  const [picked, setPicked] = useState<{ sessionId: typeof sessionId; id: string } | null>(null);
  const requestId = picked && picked.sessionId === sessionId ? picked.id : (pickInitial(proxyList)?.id ?? '');
  const pick = useCallback((id: string) => setPicked({ sessionId, id }), [sessionId]);
  // LIVE 추적: 기본 ON(진입 시 최신 따라감). 수동 selectProxy 시 OFF, followLatest 로 재개.
  const [following, setFollowing] = useState(true);
  const [pendingNewCount, setPendingNewCount] = useState(0);
  // SSE proxyFeed 구독(전역, prepend 최신순). 세션 필터는 effect 에서.
  const proxyFeed = useSSEStore((s) => s.proxyFeed);
  // hook feed 구독(new_request, 최신순) — "작성 중" 신호용(세션 활동 = 다음 턴 생성 중).
  const hookFeed = useSSEStore((s) => s.feed);
  // SSE 재연결 신호 — 끊긴 동안 온 요청은 proxyFeed 로 오지 않으므로 목록을 다시 읽는다(1d).
  const resyncs = useSSEStore((s) => s.resyncs);
  // 화면이 숨은 동안 온 요청도 같은 길로 채운다.
  const missKey = `${resyncs}|${useScreen().visit}`;
  const seenMissRef = useRef(missKey);
  // 이미 반영한 신규 proxy id(중복 처리·pending 이중 증가 방지).
  const lastSeenProxyRef = useRef<string | null>(null);
  // "작성 중" 상태 + 무활동 자동 해제 타이머 + 마지막 반영 hook id(중복 방지).
  const [typing, setTyping] = useState(false);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastHookRef = useRef<string | null>(null);

  // 마지막 읽기가 실패한 세션(목록)과 요청(원문), 그리고 다시 시도한 횟수.
  const [listFailed, setListFailed] = useState<string | null>(null);
  const [bodyFailed, setBodyFailed] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const triedRef = useRef(tries);
  const retry = useCallback(() => setTries((n) => n + 1), []);

  // 1) 세션 변경(+탭 활성) 시 proxy 목록 fetch → latest 선택. 세션 전환 시 LIVE 추적 초기화.
  useEffect(() => {
    if (!enabled || !sessionId) return;
    let here = true;
    const retried = triedRef.current !== tries;
    triedRef.current = tries;
    if (!retried) {
      setFollowing(true);
      setPendingNewCount(0);
      setTyping(false);
      lastSeenProxyRef.current = null;
      lastHookRef.current = null;
    }
    void latestRead('llm-list', sessionId, async (signal) => {
      const answer = await fetchSessionProxyList(sessionId, signal);
      return answer.failed ? null : answer;
    }).then((answer) => {
      if (answer) putList(answer);
      if (!here) return; // 떠난 뒤에 온 답은 다음에 열 때를 위해 두기만 한다
      setListFailed(answer ? null : sessionId);
      if (!answer) { putList(null); return; } // 보던 목록이 있으면 그대로 남는다
      if (retried) return;
      // 처음에는 원본을 읽을 수 있는 가장 최근 요청(S4). 실시간 기준점(lastSeen)은 목록의 진짜 최신으로 둔다.
      const initial = pickInitial(answer.rows);
      if (initial) pick(initial.id);
      const latest = pickLatest(answer.rows);
      if (latest) lastSeenProxyRef.current = latest.id;
    });
    return () => { here = false; };
  }, [sessionId, enabled, tries, putList, pick]);

  // 1b) SSE — 이 세션에 새 proxy 호출이 도착하면 목록 merge + (추적 중이면) 최신 자동 점프.
  useEffect(() => {
    if (!enabled || !sessionId) return;
    const newest = proxyFeed.find((p) => proxySessionId(p) === sessionId);
    if (!newest || newest.id === lastSeenProxyRef.current) return;
    lastSeenProxyRef.current = newest.id;
    // ProxyMetaRow 는 { id } + passthrough — NewProxyRequestEvent 가 그대로 호환(셀렉터 칩 필드 보유).
    const row = newest as unknown as ProxyMetaRow;
    // 목록은 오름차순 — 새 요청은 끝에 붙인다(앞에 붙이면 새 요청이 "1번째"가 되고 번호가 밀린다).
    if (!proxyListRef.current.some((r) => r.id === row.id)) {
      putList({ rows: [...proxyListRef.current, row], total: proxyTotalRef.current + 1 });
    }
    // 새 proxy(완성 턴) 도착 = "작성 중" 종료 — 메시지가 도착했으니 타이핑 버블 해제.
    setTyping(false);
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    if (following) {
      pick(row.id); // 자동 점프(idempotent — 동일 id 면 재fetch effect 무시)
    } else {
      setPendingNewCount((c) => c + 1);
    }
  }, [proxyFeed, enabled, sessionId, following, putList, pick]);

  // 1c) hook 활동 → "작성 중"(A안 휴리스틱). LIVE 추적 중 이 세션의 새 new_request 가 오면 다음 턴 생성
  //     중으로 보고 typing on, 무활동 7s 후 자동 해제(마지막 턴 대비). proxy 완료(1b)가 즉시 해제 우선.
  useEffect(() => {
    if (!enabled || !sessionId || !following) return;
    const newest = hookFeed.find((r) => (r as { session_id?: string }).session_id === sessionId);
    if (!newest) return;
    const key = String((newest as { id?: string }).id ?? '');
    if (!key || key === lastHookRef.current) return;
    lastHookRef.current = key;
    setTyping(true);
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => setTyping(false), 7000);
  }, [hookFeed, enabled, sessionId, following]);

  // 1d) SSE 재연결·다시 보임 — 목록을 다시 읽어 빠진 요청을 채운다. 보고 있던 선택·추적 여부는 두고, 실패(빈 목록)면 그대로 둔다.
  useEffect(() => {
    if (!enabled || !sessionId || seenMissRef.current === missKey) return;
    const controller = new AbortController();
    void fetchSessionProxyList(sessionId, controller.signal).then(({ rows, total }) => {
      if (controller.signal.aborted) return;
      seenMissRef.current = missKey;
      const known = new Set(proxyListRef.current.map((r) => r.id));
      const missed = rows.filter((r) => !known.has(r.id));
      if (missed.length === 0) return;
      const at = (r: ProxyMetaRow) => Number((r as { timestamp?: unknown }).timestamp ?? 0);
      putList({ rows: [...proxyListRef.current, ...missed].sort((a, b) => at(a) - at(b)), total: Math.max(proxyTotalRef.current, total) });
      const latest = pickLatest(rows);
      if (latest) lastSeenProxyRef.current = latest.id;
      const initial = pickInitial(rows);
      if (following) { if (initial) pick(initial.id); }
      else setPendingNewCount((c) => c + missed.length);
    });
    return () => controller.abort();
  }, [missKey, enabled, sessionId, following, putList, pick]);

  // 언마운트 시 타이머 정리.
  useEffect(() => () => {
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
  }, []);

  // 2) 선택 proxy 의 messages + system 본문 fetch(원본 renderLlmInput 2단계).
  //    탭을 떠나도 끝까지 받는다. 목록이 오기 전에 떠났으면 원문도 한 번은 받아 두어 다음에 열 때 바로 보인다.
  const openedRef = useRef<typeof sessionId>(null);
  if (enabled) openedRef.current = sessionId;
  useEffect(() => {
    if (!requestId) return;
    if (!enabled && (openedRef.current !== sessionId || readView(bodyView))) return;
    let here = true;
    void latestRead('llm-body', requestId, async (signal) => {
      const m = await fetchProxyMessages(requestId, signal);
      if (signal.aborted) return null;
      const held = readView(bodyView)?.value as HeldBody | undefined;
      if (m.failed) return null; // 보던 원문이 있으면 그대로 둔다
      // 시스템 프롬프트가 앞 요청과 같으면 본문을 이어 쓴다 — 요청이 바뀔 때마다 비었다가 다시 차지 않게.
      const same = m.systemHash !== null && held?.systemHash === m.systemHash ? held : null;
      const next: HeldBody = {
        requestId,
        messages: m.messages,
        systemHash: m.systemHash,
        systemSize: m.systemSize,
        systemContent: same?.systemContent ?? null,
        systemMeta: same?.systemMeta ?? null,
        decodeError: m.decodeError,
      };
      putBody(next);
      if (!m.systemHash) return true;
      const sys = await fetchSystemPrompt(m.systemHash, signal);
      if (!signal.aborted && (sys.content !== null || sys.meta !== null)) putBody({ ...next, systemContent: sys.content, systemMeta: sys.meta });
      return true;
    }).then((read) => { if (here) setBodyFailed(read ? null : requestId); });
    return () => { here = false; };
  }, [requestId, enabled, sessionId, tries, bodyView, putBody]);

  // 수동 선택 — LIVE 추적 해제(사용자가 과거 proxy 를 보는 중엔 자동 점프 금지).
  const selectProxy = useCallback((id: string) => {
    pick(id);
    setFollowing(false);
  }, [pick]);

  // 최신으로 복귀 — 추적 재개 + pending 리셋 + 최신 proxy 선택.
  const followLatest = useCallback(() => {
    setFollowing(true);
    setPendingNewCount(0);
    const target = pickInitial(proxyListRef.current);
    if (target) pick(target.id);
  }, [pick]);

  // 번호와 글은 늘 같은 요청의 것이다. 새 요청을 따라갈 때는 새 글이 올 때까지 둘 다 앞 요청으로 두고(올 때마다 비지 않게),
  // 직접 고른 요청은 번호를 바로 바꾸고 글이 올 때까지 받는 중으로 보인다.
  const waiting = !!body && body.requestId !== requestId;
  const shown = !requestId || (waiting && !following) ? undefined : body;
  const unread = requestId !== '' && bodyFailed === requestId;
  return {
    requestId: waiting && following ? body.requestId : requestId,
    systemHash: shown?.systemHash ?? null,
    systemSize: shown?.systemSize ?? null,
    systemContent: shown?.systemContent ?? null,
    systemMeta: shown?.systemMeta ?? null,
    messages: shown?.messages ?? NO_MESSAGES,
    decodeError: shown?.decodeError ?? null,
    proxyList,
    proxyTotal,
    selectProxy,
    isLive: following,
    pendingNewCount,
    followLatest,
    typing,
    loading: !!sessionId && (list === undefined || (requestId !== '' && !shown && !unread)),
    failed: unread || (!!sessionId && listFailed === sessionId),
    retry,
  };
}

/** useSystemPromptLibrary 반환. */
export interface UseSystemPromptLibraryResult {
  /** null = 아직 받지 못함(스켈레톤), 빈 배열 = 없거나 읽지 못함. */
  rows: SysLibRowRaw[] | null;
}

/**
 * useSystemPromptLibrary — System 라이브러리 카탈로그(세션 무관). enabled(탭 활성) 일 때 1회 fetch.
 * 원본 loadSystemPromptLibrary: 서버 정렬 1회 + 클라이언트 재정렬(정렬은 SystemPromptLibrary 소유).
 */
export function useSystemPromptLibrary(enabled: boolean): UseSystemPromptLibraryResult {
  const [kept, putRows] = useKept<SysLibRowRaw[]>(viewKey('syslib'));

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    (async () => {
      const list = await fetchSystemPromptLibrary(controller.signal);
      if (controller.signal.aborted) return;
      putRows(list.length > 0 ? list : null); // 빈 답은 실패일 수도 있다 — 보던 표가 있으면 그대로 둔다
    })();
    return () => controller.abort();
  }, [enabled, putRows]);

  return useMemo(() => ({ rows: kept === undefined ? null : (kept ?? []) }), [kept]);
}

/** 행 클릭으로 연 본문 상세(원본 showDetailModal 의 fetch+표시 상태). */
export interface SysLibDetail {
  hash: string;
  content?: string | null;
  byte_size?: number | null;
  segment_count?: number | null;
  ref_count?: number | null;
}

/** useSysLibDetail 반환 — SystemPromptDetailModal props 묶음. */
export interface UseSysLibDetailResult {
  /** 열린 hash(null = 모달 닫힘). */
  openHash: string | null;
  loading: boolean;
  detail: SysLibDetail | null;
  error: string | null;
  /** 행 클릭(원본 .syslib-row 클릭 → showDetailModal(hash)). */
  open: (hash: string) => void;
  /** ×/backdrop/ESC 닫기(원본 close()). */
  close: () => void;
}

/**
 * useSysLibDetail — System 라이브러리 행 클릭 시 본문 lazy-fetch(원본 showDetailModal).
 *  - open(hash) → /api/system-prompts/:hash 로 content+meta fetch → 모달 본문.
 *  - 새 hash 로 다시 열면 이전 fetch 는 AbortController 로 취소(잔여 응답 혼입 방지).
 *  - 실패는 error 로, 응답 없음은 detail=null(원본 not-found 분기).
 */
export function useSysLibDetail(): UseSysLibDetailResult {
  const [openHash, setOpenHash] = useState<string | null>(null);
  useWhenHidden(() => setOpenHash(null));
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<SysLibDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!openHash) {
      setLoading(false);
      setDetail(null);
      setError(null);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setDetail(null);
    setError(null);
    (async () => {
      try {
        const res = await fetchSystemPrompt(openHash, controller.signal);
        if (controller.signal.aborted) return;
        if (!res.meta && res.content == null) {
          setDetail(null); // 원본 not-found
        } else {
          const m = (res.meta ?? {}) as {
            byte_size?: number | null;
            segment_count?: number | null;
            ref_count?: number | null;
          };
          setDetail({
            hash: openHash,
            content: res.content,
            byte_size: m.byte_size ?? null,
            segment_count: m.segment_count ?? null,
            ref_count: m.ref_count ?? null,
          });
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(String((err as { message?: string })?.message ?? err));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [openHash]);

  const open = useCallback((hash: string) => setOpenHash(hash), []);
  const close = useCallback(() => setOpenHash(null), []);

  return { openHash, loading, detail, error, open, close };
}
