/**
 * lib/retention.ts — 보관 기간(F12): 원본 기록 days·요약 summaryDays. GET /api/settings/retention(server routes/settings.ts).
 *
 * 날짜 필터 '전체' 의 "보관 기간 전체(30일)" 와 세션 목록 끝 "30일보다 오래된 세션은 요약만 남습니다" 가 쓴다.
 * 설정값이라 서버가 떠 있는 동안 바뀌지 않는다 — 앱이 처음 부를 때 한 번만 읽고 함께 쓴다(화면마다 다시 부르지 않음).
 * 지난번에 받은 값을 브라우저에 기억해 처음부터 그 값으로 그리고, 새 값이 오면 바꾼다. 보관 일수에 따라 있고 없는 기간 단추가
 *   응답 뒤에 사라지며 단추 줄을 움직였다.
 * 기억한 값도 없고 읽지도 못하면(옛 서버 404 등) null — 화면은 일수 없는 문구로 둔다(숫자를 지어내지 않는다).
 */
import { useEffect, useState } from 'react';

export interface RetentionInfo {
  days: number;
  summaryDays: number;
}

const STORE_KEY = 'spyglass:retention';
let cache: RetentionInfo | null = null;
/** 한 번이라도 답(실패 포함)을 받았나. */
let answered = false;
let inflight: Promise<RetentionInfo | null> | null = null;

function parse(json: unknown): RetentionInfo | null {
  const d = (json as { data?: { days?: unknown; summaryDays?: unknown } } | null)?.data;
  return d && typeof d.days === 'number' && typeof d.summaryDays === 'number' ? { days: d.days, summaryDays: d.summaryDays } : null;
}

function remembered(): RetentionInfo | null {
  try {
    return parse({ data: JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null') as unknown });
  } catch {
    return null;
  }
}

function remember(info: RetentionInfo | null): RetentionInfo | null {
  if (info) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(info)); } catch { /* 저장할 수 없으면 다음에도 응답을 기다린다 */ }
  }
  return info;
}

/** 보관 기간을 한 번 읽는다. 진행 중이면 같은 요청을 함께 쓴다. 실패는 캐시하지 않는다(다음에 다시 시도). */
export function loadRetention(fetchImpl: typeof fetch = fetch): Promise<RetentionInfo | null> {
  if (cache) return Promise.resolve(cache);
  if (!inflight) {
    inflight = fetchImpl('/api/settings/retention')
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => (cache = remember(parse(json))))
      .catch(() => null)
      .finally(() => { inflight = null; answered = true; });
  }
  return inflight;
}

/** 보관 기간과, 기억한 값도 없이 첫 답을 기다리는 중인지. */
export function useRetentionState(): { info: RetentionInfo | null; pending: boolean } {
  const [state, setState] = useState(() => {
    const info = cache ?? remembered();
    return { info, pending: info === null && !answered };
  });
  useEffect(() => {
    if (cache !== null && cache === state.info) return undefined;
    let active = true;
    void loadRetention().then((r) => {
      if (!active) return;
      setState((prev) => (r === null && !prev.pending ? prev : { info: r ?? prev.info, pending: false }));
    });
    return () => { active = false; };
    // 화면마다 한 번만 읽는다 — 받은 값으로 다시 부르지 않는다.
  }, []);
  return state;
}

/** 보관 기간 — 모르면 null. */
export function useRetention(): RetentionInfo | null {
  return useRetentionState().info;
}

/** 여러 날짜를 덮는 고정 기간 선택지의 길이(일). 하루 안쪽(1h·today·yesterday)과 'all' 은 해당 없음. */
const PRESET_DAYS: Readonly<Record<string, number>> = { '7d': 7, '30d': 30 };

/**
 * 고정 기간 선택지가 보관 기간을 덮나 — 길이가 보관 일수 이상이면 '보관 기간 전체' 와 같은 범위다(5.1 C5, 검증 판정 F12).
 * 보관 일수를 모르면(읽기 전·옛 서버) false. 기간 메뉴(숨김)와 홈 밖 화면의 읽기(app-store useFittedRange)가 같이 쓴다.
 */
export function presetCoversRetention(preset: string, retentionDays: number | null | undefined): boolean {
  const d = PRESET_DAYS[preset];
  return retentionDays != null && d !== undefined && d >= retentionDays;
}

/**
 * 고정 기간 선택지가 보관 기간보다 긴가 — 홈 단추(숨김)와 저장된 선택 맞추기(app-store fitRangeToRetention)가 쓴다.
 * 홈의 모델별 사용량·비싼 세션은 지난 합계까지 세므로 보관 일수와 같은 선택지('최근 30일')는 '전체' 와 다르다.
 */
export function presetExceedsRetention(preset: string, retentionDays: number | null | undefined): boolean {
  const d = PRESET_DAYS[preset];
  return retentionDays != null && d !== undefined && d > retentionDays;
}

/** 테스트 전용 — 모듈 캐시 초기화. */
export function resetRetentionForTests(): void {
  cache = null;
  inflight = null;
  answered = false;
  try { localStorage.removeItem(STORE_KEY); } catch { /* 없음 */ }
}
