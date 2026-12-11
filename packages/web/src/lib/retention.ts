/**
 * lib/retention.ts — 보관 기간(F12): 원본 기록 days·요약 summaryDays. GET /api/settings/retention(server routes/settings.ts).
 *
 * 날짜 필터 '전체' 의 "보관 기간 전체(30일)" 와 세션 목록 끝 "30일보다 오래된 세션은 요약만 남습니다" 가 쓴다.
 * 설정값이라 서버가 떠 있는 동안 바뀌지 않는다 — 앱이 처음 부를 때 한 번만 읽고 함께 쓴다(화면마다 다시 부르지 않음).
 * 읽지 못하면(옛 서버 404 등) null — 화면은 일수 없는 문구로 둔다(숫자를 지어내지 않는다).
 */
import { useEffect, useState } from 'react';

export interface RetentionInfo {
  days: number;
  summaryDays: number;
}

let cache: RetentionInfo | null = null;
let inflight: Promise<RetentionInfo | null> | null = null;

function parse(json: unknown): RetentionInfo | null {
  const d = (json as { data?: { days?: unknown; summaryDays?: unknown } } | null)?.data;
  return d && typeof d.days === 'number' && typeof d.summaryDays === 'number' ? { days: d.days, summaryDays: d.summaryDays } : null;
}

/** 보관 기간을 한 번 읽는다. 진행 중이면 같은 요청을 함께 쓴다. 실패는 캐시하지 않는다(다음에 다시 시도). */
export function loadRetention(fetchImpl: typeof fetch = fetch): Promise<RetentionInfo | null> {
  if (cache) return Promise.resolve(cache);
  if (!inflight) {
    inflight = fetchImpl('/api/settings/retention')
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => (cache = parse(json)))
      .catch(() => null)
      .finally(() => { inflight = null; });
  }
  return inflight;
}

/** 보관 기간 — 읽기 전·실패면 null. */
export function useRetention(): RetentionInfo | null {
  const [info, setInfo] = useState<RetentionInfo | null>(cache);
  useEffect(() => {
    if (info) return undefined;
    let active = true;
    void loadRetention().then((r) => { if (active && r) setInfo(r); });
    return () => { active = false; };
  }, [info]);
  return info;
}

/** 여러 날짜를 덮는 고정 기간 선택지의 길이(일). 하루 안쪽(1h·today·yesterday)과 'all' 은 해당 없음. */
const PRESET_DAYS: Readonly<Record<string, number>> = { '7d': 7, '30d': 30 };

/**
 * 고정 기간 선택지가 보관 기간을 덮나 — 길이가 보관 일수 이상이면 '보관 기간 전체' 와 같은 범위다(5.1 C5, 검증 판정 F12).
 * 보관 일수를 모르면(읽기 전·옛 서버) false. 기간 메뉴(숨김)와 저장된 선택 맞추기(app-store fitRangeToRetention)가 같이 쓴다.
 */
export function presetCoversRetention(preset: string, retentionDays: number | null | undefined): boolean {
  const d = PRESET_DAYS[preset];
  return retentionDays != null && d !== undefined && d >= retentionDays;
}

/** 테스트 전용 — 모듈 캐시 초기화. */
export function resetRetentionForTests(): void {
  cache = null;
  inflight = null;
}
