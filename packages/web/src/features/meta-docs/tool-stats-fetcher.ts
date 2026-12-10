/**
 * features/meta-docs/tool-stats-fetcher.ts — 프로젝트 도구 통계 colocated fetcher (vanilla→React 배선)
 *
 * 원본: assets/js/tool-stats.js loadProjectToolStats(:66-106).
 *   GET /api/tool-stats?project&from&to → { success, data: ToolStatRow[] }. project 가 없으면(전체) 모든 프로젝트 합산(P3).
 *   원본은 fetch 직후 #metaToolStatsBody 에 renderMatrix 사이드이펙트를 냈으나,
 *   본 모듈은 **fetch → Zod 파싱 → raw rows 반환** 만 한다(사이드이펙트 0 — DOM/render/throw 없음).
 *
 * api/fetchers.ts 와 동형 계약:
 *   - ApiListEnvelopeSchema(P1-07) passthrough 로 후방호환(any 금지, z.infer 로 구체화).
 *   - 실패(HTTP/스키마/abort) → [] 안전 폴백(원본 catch 블록 동치).
 *   - range from/to 는 인자 주입(store/모듈 역참조 없음 — 데이터 역전 핵심).
 *   - fetchers.ts 수정 금지 규칙으로 meta-docs 폴더에 colocated(절대 규칙).
 *
 * @module features/meta-docs/tool-stats-fetcher
 */
import { z } from 'zod';
import { ApiListEnvelopeSchema, parseApiEnvelope } from '../../schema/api-schema';
import type { ToolStatRow } from '../dashboard/tool-stats-sort';

const API = '';
const DEFAULT_TIMEOUT_MS = 8000;

/** 도구 통계 행(getProjectToolStats 결과). 정렬/렌더에 쓰는 최소 필드, 나머지 passthrough. */
const ToolStatRowSchema = z.object({ tool_name: z.string() }).passthrough();
const ToolStatsEnvelope = ApiListEnvelopeSchema(ToolStatRowSchema);

/** 전체 보기 sentinel(Sidebar GLOBAL_PROJECT_KEY) — 프로젝트를 고르지 않은 것과 같다. */
const GLOBAL_PROJECT_KEY = '__global__';

/** fetchProjectToolStats 파라미터. */
export interface FetchProjectToolStatsParams {
  /** 좌측 선택 프로젝트명. null·빈 문자열·전체 sentinel 이면 전체(CON-022 — 프로젝트를 고르지 않은 상태가 빈 표가 되지 않는다). */
  project: string | null;
  /** 날짜 range — 원본 from/to 키로 직렬화(tool-stats.js:88-90). */
  from?: number;
  to?: number;
  signal?: AbortSignal;
}

/** URLSearchParams 직렬화 — 무상태 순수 헬퍼(fetchers.withQuery 동형). */
function withQuery(base: string, params: Record<string, string | number | undefined>): string {
  const usp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v == null || v === '') continue;
    usp.set(k, String(v));
  }
  const qs = usp.toString();
  return qs ? `${base}?${qs}` : base;
}

/**
 * GET /api/tool-stats — 도구 통계 raw rows 반환(행마다 서버가 붙인 source 포함).
 *  원본 loadProjectToolStats 의 skeleton/renderMatrix/retry DOM 사이드이펙트는 제거 —
 *  정렬/empty/error 표현은 호출처(ToolStatsMatrix)가 책임.
 *  예전엔 project 가 없으면 요청을 건너뛰어 도구 탭이 '전체' 에서 늘 빈 표였다(P3).
 */
/** 성공하면 행(0건이면 []), 읽지 못하면 null — 0건과 읽지 못함을 화면이 나눠 보인다(CON-019). */
export async function fetchProjectToolStats(params: FetchProjectToolStatsParams): Promise<ToolStatRow[] | null> {
  const project = params.project && params.project !== GLOBAL_PROJECT_KEY ? params.project : undefined;
  const url = withQuery(`${API}/api/tool-stats`, {
    project,
    from: params.from,
    to: params.to,
  });
  try {
    const res = await fetch(url, { signal: params.signal ?? AbortSignal.timeout(DEFAULT_TIMEOUT_MS) });
    if (!res.ok) return null;
    const json: unknown = await res.json();
    const parsed = parseApiEnvelope<{ data: ToolStatRow[] }>(
      ToolStatsEnvelope as z.ZodType<{ data: ToolStatRow[] }>,
      json,
    );
    return parsed.ok && parsed.data ? parsed.data.data : null;
  } catch {
    return null;
  }
}
