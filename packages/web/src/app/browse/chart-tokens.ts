/**
 * app/browse/chart-tokens.ts — 차트 색 토큰 폴백(design-tokens.css 주입 전 SSR·초기 렌더용 안전 기본).
 *
 * 홈(「자세히」 타임라인·도넛)과 세션 상세(컨텍스트 도넛)가 같이 쓴다. BrowseLayout 에서 그대로 옮겼다(5.2 4a-1).
 * 호출 흐름: HomeLayout / SessionsLayout → <TimelineChart tokens={FALLBACK_TOKENS}/>
 */
import type { ChartTokens } from '../../components/Chart';

export const FALLBACK_TOKENS: ChartTokens = {
  modelTokens: { haiku: '#7dd3fc', sonnet: '#d97757', opus: '#a78bfa', fable: '#2dd4bf', mythos: '#a3e635', other: '#94a3b8', external: '#f472b6', synthetic: '#6e7681', unknown: '#6e7681' },
  cacheTokens: { read: '#10B981', creation: '#B794F6', others: '#6E7681' },
  typeColors: { prompt: '#d97757', tool_call: '#4ade80', system: '#f59e0b' },
};
