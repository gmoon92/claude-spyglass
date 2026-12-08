/**
 * features/dashboard/StatusLine.tsx — 대시보드 맨 위 상태 한 줄 (ux-clarity D1)
 *
 *   `● 정상 · 오늘 세션 6개 · 마지막 활동 방금 · v4.14.0 최신 (5분 전 확인)`
 *
 * 책임:
 *  - 비개발자가 볼 세 가지(수집이 되나 / 업데이트됐나 / 설정이 빠진 게 없나)를 한 줄로.
 *  - 정상 칸은 짧게, 문제(level!=ok) 칸만 reason 문구 + 주황·빨강. 누르면 고치는 곳(fix)으로 이동.
 *  - 캐시·P95·오류율 같은 개발자 지표는 넣지 않는다(기존 카드 몫).
 *
 * 의존성:
 *  - lib/status-api.ts — GET /api/status 타입·useStatus·statusReasonKey·parseFixKey(판정은 서버 몫).
 *  - api/fetchers.fetchDashboard + app/compute-range.rangeToParams — '오늘 세션 수'(상태 API 범위 밖).
 *  - react-router-dom useNavigate — `settings#hooks` → `/settings#hooks`. 설정 화면은 location.hash 로 구역을 찾는다.
 *
 * 호출 흐름: BrowseLayout(라우터 안일 때) → <StatusLine/> → useStatus + useTodaySessions
 *   → buildStatusLine(순수) → <StatusLineView/> → 칸 클릭 → navigate(fixToPath(fix)).
 */
import { memo, useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  findStatusItem,
  parseFixKey,
  statusReasonKey,
  useStatus,
  type StatusItem,
  type StatusItemId,
  type StatusLevel,
  type StatusPayload,
} from '../../lib/status-api';
import { fetchDashboard } from '../../api/fetchers';
import { rangeToParams } from '../../app/compute-range';
import { fmtRelative } from '../../lib/formatters';
import { ROUTE_PATHS } from '../../app/app-mode-route';

// ── 뷰 모델(순수) ─────────────────────────────────────────────────────────────
export interface StatusCell {
  /** 'overall' | 'today' | 상태 항목 id. data-status-cell 값. */
  key: 'overall' | 'today' | StatusItemId;
  tone: StatusLevel;
  text: string;
  /** 고치는 곳 키(`settings#hooks`). null 이면 누를 수 없다. */
  fix: string | null;
}

type TFunc = (key: string, vars?: Record<string, unknown>) => string;
type RelFunc = (ts: number | null | undefined) => string;

const SEVERITY: Record<StatusLevel, number> = { ok: 0, warn: 1, error: 2 };
/** 정상일 때도 보이는 항목(수집 = 마지막 활동, 버전). 나머지는 문제일 때만. */
const ALWAYS_SHOWN: ReadonlyArray<StatusItemId> = ['hooks', 'version'];
const PROBLEM_ONLY: ReadonlyArray<StatusItemId> = ['proxy', 'disk', 'config'];

/** 문제 항목 문구 — reason 문구 키에 detail 값을 그대로 넘긴다(latestTag·bypassedSessions 등). */
function reasonText(item: StatusItem, t: TFunc): string {
  const detail = (item.detail ?? {}) as Record<string, unknown>;
  return Object.keys(detail).length ? t(statusReasonKey(item), detail) : t(statusReasonKey(item));
}

/** 정상 칸 문구 — hooks 는 마지막 활동, version 은 '최신(확인 시각)'. 값이 없으면 reason 문구. */
function okText(item: StatusItem, t: TFunc, rel: RelFunc): string {
  if (item.id === 'hooks') {
    const at = (item as StatusItem<'hooks'>).detail.lastEventAt;
    if (at) return t('ui:status-line.last-activity', { when: rel(at) });
  }
  if (item.id === 'version' && item.reason === 'up-to-date') {
    const d = (item as StatusItem<'version'>).detail;
    if (d.runningVersion) return t('ui:status-line.version-latest', { version: d.runningVersion, when: rel(d.lastCheckedAt) });
  }
  return t(statusReasonKey(item));
}

/**
 * 상태 응답 → 한 줄의 칸 목록. 응답이 없으면 null(줄을 그리지 않음).
 *  순서: 전체 · 오늘 세션 · 수집(마지막 활동) · 버전 · 문제 항목(프록시·디스크·설정).
 *  전체 칸은 가장 나쁜 항목(error → warn, 같은 등급이면 응답 순서)의 고치는 곳으로 간다.
 */
export function buildStatusLine(
  status: StatusPayload | null,
  todaySessions: number | null,
  t: TFunc,
  rel: RelFunc,
): StatusCell[] | null {
  if (!status) return null;
  const worst = status.items
    .filter((i) => i.level !== 'ok' && i.fix)
    .sort((a, b) => SEVERITY[b.level] - SEVERITY[a.level])[0];
  const cells: StatusCell[] = [
    { key: 'overall', tone: status.overall, text: t(`ui:status-line.overall.${status.overall}`), fix: worst?.fix ?? null },
  ];
  if (todaySessions != null) {
    cells.push({ key: 'today', tone: 'ok', text: t('ui:status-line.today-sessions', { count: todaySessions }), fix: null });
  }
  for (const id of ALWAYS_SHOWN) {
    const item = findStatusItem(status, id);
    if (!item) continue;
    const ok = item.level === 'ok';
    cells.push({ key: id, tone: item.level, text: ok ? okText(item, t, rel) : reasonText(item, t), fix: ok ? null : item.fix });
  }
  for (const id of PROBLEM_ONLY) {
    const item = findStatusItem(status, id);
    if (!item || item.level === 'ok') continue;
    cells.push({ key: id, tone: item.level, text: reasonText(item, t), fix: item.fix });
  }
  return cells;
}

/** 고치는 곳 키 → 앱 경로. 'settings#hooks' → '/settings#hooks'. 모르는 화면·형식 오류는 null. */
export function fixToPath(fix: string | null | undefined): string | null {
  const parsed = parseFixKey(fix);
  if (!parsed) return null;
  const base = (ROUTE_PATHS as Record<string, string>)[parsed.screen];
  return base ? `${base}#${parsed.section}` : null;
}

// ── 뷰 ────────────────────────────────────────────────────────────────────────
export interface StatusLineViewProps {
  cells: StatusCell[];
  onOpenFix: (fix: string) => void;
}

/** 칸 나열 — 고칠 곳이 있는 칸만 버튼. 색은 data-tone(ok/warn/error), 점은 전체 칸에만. */
export const StatusLineView = memo(function StatusLineView({ cells, onOpenFix }: StatusLineViewProps): ReactElement {
  const { t } = useTranslation();
  return (
    <div className="status-line" role="status" aria-label={t('ui:status-line.aria')} data-testid="status-line">
      {cells.map((c) => {
        const inner = (
          <>
            {c.key === 'overall' ? <span className="status-line-dot" aria-hidden="true">●</span> : null}
            <span className="status-line-text">{c.text}</span>
          </>
        );
        return c.fix ? (
          <button
            type="button"
            key={c.key}
            className="status-line-cell is-action"
            data-status-cell={c.key}
            data-tone={c.tone}
            onClick={() => onOpenFix(c.fix as string)}
          >
            {inner}
          </button>
        ) : (
          <span key={c.key} className="status-line-cell" data-status-cell={c.key} data-tone={c.tone}>
            {inner}
          </span>
        );
      })}
    </div>
  );
});

// ── 컨테이너 ──────────────────────────────────────────────────────────────────
const TODAY_INTERVAL_MS = 60_000;

/** 오늘(로컬 자정 이후) 세션 수 — /api/dashboard summary.totalSessions. 실패하면 null. */
function useTodaySessions(): number | null {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    let ctrl: AbortController | null = null;
    const load = (): void => {
      ctrl?.abort();
      const mine = new AbortController();
      ctrl = mine;
      void fetchDashboard(rangeToParams({ type: 'preset', value: 'today' }), mine.signal).then((d) => {
        if (mine.signal.aborted) return;
        const n = d?.summary?.totalSessions;
        setCount(typeof n === 'number' ? n : null);
      });
    };
    load();
    const timer = setInterval(load, TODAY_INTERVAL_MS);
    return () => {
      clearInterval(timer);
      ctrl?.abort();
    };
  }, []);
  return count;
}

/** 대시보드 상태 한 줄 — 라우터 안에서만 렌더(useNavigate). 상태 API 가 없으면 아무것도 그리지 않는다. */
export function StatusLine(): ReactElement | null {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data } = useStatus();
  const today = useTodaySessions();
  const tx: TFunc = (key, vars) => t(key, vars) as unknown as string;
  const cells = buildStatusLine(data, today, tx, (ts) => (ts ? fmtRelative(ts) : ''));
  if (!cells) return null;
  return (
    <StatusLineView
      cells={cells}
      onOpenFix={(fix) => {
        const path = fixToPath(fix);
        if (path) navigate(path);
      }}
    />
  );
}
