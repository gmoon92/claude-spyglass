// @ts-check
// 순수 포매터 유틸 — DOM 의존 없음, 활성 i18n 언어 기반 locale 적용
// (ko-KR 하드코딩 시 영/일/중 사용자에게도 한국어 숫자·날짜 형식이 노출되어 브랜드 일관성 손상)
//
// getLocale은 i18n-utils의 SSoT를 재사용한다 (chart.js / 정렬 모듈과 통일).

import { getLocale } from './i18n-utils';
import { i18next } from './i18n';
import { clockName, isEnglish } from './when';

export function fmt(n: number | null | undefined) { return (n ?? 0).toLocaleString(getLocale()); }

/** 글의 크기. 「12KB」, 1,000KB 부터 「1.2MB」, 영어는 「12 KB」. 1KB 가 안 돼도 1KB 다. Intl 의 단위는 「kB」라 쓰지 않는다. */
export function textSize(bytes: number): string {
  const kb = Math.max(1, Math.round(bytes / 1000));
  const [n, unit] = kb < 1000 ? [kb, 'KB'] : [bytes / 1e6, 'MB'];
  const lang = getLocale();
  return `${n.toLocaleString(lang, { maximumFractionDigits: 1 })}${isEnglish(lang) ? ' ' : ''}${unit}`;
}

export function formatDuration(ms: number | null | undefined) {
  if (ms === null || ms === undefined || isNaN(ms) || ms < 0) return '—';
  if (ms >= 3_600_000) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function fmtToken(n: number | null | undefined) {
  if (!n) return '—';
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M';
  if (n >= 1_000)     return (n / 1_000).toFixed(1) + 'k';
  return String(n);
}

/**
 * Date 생성자 입력 정규화 — 원본 `ts < 1e12 ? ts * 1000 : ts` 와 출력 동치.
 *  - 초 단위 epoch(<1e12) 는 ms 로 환산, ms epoch 는 그대로.
 *  - ISO 문자열은 Number() 가 NaN → `n < 1e12` false → 원본 문자열을 그대로 new Date 에 전달.
 *  - 숫자 문자열은 원본의 암묵 강제변환(`str < num`, `str * num`)과 동일한 수치로 환산.
 * 호출 측 데이터가 string|number 혼재(스키마 number, RowLike/픽스처 ISO 문자열)이므로
 * strict 하에서 단일 지점으로 좁힌다(런타임 동작 무변경).
 */
function toDateArg(ts: string | number): string | number {
  const n = typeof ts === 'number' ? ts : Number(ts);
  return n < 1e12 ? n * 1000 : ts;
}

export function fmtRelative(ts: string | number | null | undefined) {
  if (!ts) return '';
  const t = (k: string, vars?: Record<string, unknown>) => i18next.t(k, vars);
  const d = new Date(toDateArg(ts));
  const diffMs  = Date.now() - d.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1)  return t('common:formatters.just-now');
  if (diffMin < 60) return t('common:formatters.minutes-ago', { n: diffMin });
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24)   return t('common:formatters.hours-ago', { n: diffH });
  return t('common:formatters.days-ago', { n: Math.floor(diffH / 24) });
}

export function fmtTime(ts: string | number | null | undefined) {
  if (!ts) return '—';
  const d = new Date(toDateArg(ts));
  // hourCycle:'h23' — 24시간제 고정. ko 12시간제의 오전/오후(AM/PM) dayPeriod 표기는 ICU 버전마다
  //   "오전" vs "AM" 으로 갈려(로컬 vs CI ICU78) 골든 스냅샷이 환경별로 깨졌다. 24시간제는 dayPeriod 가
  //   없어 locale·ICU 무관 결정론이며, 옵저버빌리티 로그 시각 표기에도 더 적합하다.
  return d.toLocaleTimeString(getLocale(), { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
}

/**
 * 날짜·시각 — 월·일·시:분(초 없음, 24시간). 예: ko '11월 24일 23:18', ja·zh '11月24日 23:18'.
 * 문서 건강 상세 패널(시안 대조 #15)과 문서 표 최근 적용 칸(5.0.1 대조 #2)이 같이 쓴다.
 */
export function fmtDayTime(ts: number): string {
  return new Intl.DateTimeFormat(getLocale(), { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .format(new Date(ts));
}

export function fmtDate(ts: string | number | null | undefined) {
  if (!ts) return '—';
  const d = new Date(toDateArg(ts));
  const isSameDay = d.toDateString() === new Date().toDateString();
  return isSameDay ? fmtTime(ts)
    : d.toLocaleDateString(getLocale(), { month: '2-digit', day: '2-digit' }) + ' ' + fmtTime(ts);
}

/** 표 시간 열용 시각 — 오늘이면 'HH:mm', 다른 날이면 날짜를 앞에 붙인다(상대 시각 없음). */
export function fmtClock(ts: string | number | null | undefined) {
  if (!ts) return '—';
  const d = new Date(toDateArg(ts));
  const isToday = d.toDateString() === new Date().toDateString();
  const locale = getLocale();
  // 영어만 오전과 오후다(lib/when.ts). 나머지는 24시간제.
  const time  = isEnglish(locale) ? clockName(d.getTime(), locale) : d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const prefix = isToday ? '' : d.toLocaleDateString(locale, { month: '2-digit', day: '2-digit' }) + ' ';
  return `${prefix}${time}`;
}

/** 시각 + 상대 시각('00:12 · 35분 전') — 표에서는 툴팁으로 쓴다. */
export function fmtTimestamp(ts: string | number | null | undefined) {
  if (!ts) return '—';
  const clock = fmtClock(ts);
  const rel   = fmtRelative(ts);
  return rel ? `${clock} · ${rel}` : clock;
}

export function escHtml(s: unknown) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function shortModelName(model: string | null | undefined) {
  return model || null;
}
