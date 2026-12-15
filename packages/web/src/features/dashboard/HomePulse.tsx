/**
 * features/dashboard/HomePulse.tsx — 홈 1차 자리 "지금 볼 것": 활동 중 · 막힌 곳 · 손볼 문서 n개 (5.0.0 홈 v4 D1·H-1).
 *
 * 시안: 허브 .claude/docs/design/spyglass-layout/prototype.js pulse() — 사용량 카드 옆 세 줄(이름 · 숫자 · 단위).
 * 기준:
 *  - 활동 중 : GET /api/sessions/active 의 세션 수(왼쪽 관측 칸 "활동 중" 과 같은 원천).
 *  - 막힌 곳 : 그 활성 세션 중 같은 도구가 연달아 실패한 세션(GET /api/friction repeated_failures) — 메뉴 막대
 *              손볼 세션(desktop tray-data.js pickAttention)과 같은 기준이라 두 화면 숫자가 어긋나지 않는다.
 *              누르면 가장 오래 막힌(연속 실패가 긴) 세션을 연다.
 *  - 손볼 문서: 레일 문서 건강 칸과 같은 계산(features/topbar useDocsToFix). 누르면 문서 건강(/docs).
 *  모르는 값(옛 서버·요청 실패)은 '—' — 0 으로 보이지 않는다.
 */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useInRouterContext } from 'react-router-dom';
import { ROUTE_PATHS } from '../../app/app-mode-route';
import { ShellIcon, type ShellIconName } from '../../app/shell/ShellIcon';
import { Skeleton } from '../../components/Skeleton';
import { useDocsToFix } from '../topbar/use-top-data';

const K = 'ui:home-pulse';
/** 막힌 곳을 보는 창 — 활성 세션 판정(30분)보다 넉넉한 최근 1시간의 연속 실패. */
export const FRICTION_WINDOW_MS = 60 * 60 * 1000;
const POLL_MS = 60_000;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

export interface PulseCounts {
  /** 첫 응답 전 — 숫자 칸을 스켈레톤으로(H1: '— 세션' 은 값처럼 읽혔다). */
  loading?: boolean;
  active: number | null;
  blocked: number | null;
  /** 막힌 세션 중 연속 실패가 가장 긴 세션(누르면 연다). */
  firstBlocked: string | null;
}

/** 활성 세션 배열 + 마찰 집계 → 세 숫자. 모양이 틀리면 그 값은 null(모름). */
export function pulseCounts(active: unknown, friction: unknown): PulseCounts {
  if (!Array.isArray(active)) return { active: null, blocked: null, firstBlocked: null };
  const ids = new Set(active.filter(isObj).map((s) => s.id).filter((id): id is string => typeof id === 'string'));
  const streakBy = new Map<string, number>();
  const rows = isObj(friction) && Array.isArray(friction.repeated_failures) ? friction.repeated_failures : [];
  for (const r of rows) {
    if (!isObj(r) || typeof r.session_id !== 'string' || !ids.has(r.session_id)) continue;
    const streak = typeof r.streak === 'number' ? r.streak : 0;
    streakBy.set(r.session_id, Math.max(streakBy.get(r.session_id) ?? 0, streak));
  }
  const first = [...streakBy.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  return { active: ids.size, blocked: streakBy.size, firstBlocked: first };
}

async function getData(url: string, signal: AbortSignal): Promise<unknown> {
  try {
    const res = await fetch(url, { signal });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: unknown } | null;
    return json?.data ?? null;
  } catch {
    return null;
  }
}

/**
 * 활동 중·막힌 곳 — 진입·창 포커스·1분마다 다시 읽는다.
 * @param refreshKey 바뀌면 바로 다시 읽는다 — 홈이 SSE 로 세션이 열리고 닫히는 것을 넘겨, '방금' 세션이 생겼는데
 *   활동 중이 1분 동안 0 으로 남지 않게 한다(F07 고친 뒤 확인 F4). 홈은 세션 첫 시드 전에는 undefined 를 넘긴다 —
 *   undefined → 첫 값은 진입 읽기와 같은 상태라 다시 읽지 않고 기준만 잡는다(시드 도착 때 두 번 읽던 문제, 5.2 4a-1).
 */
export function usePulseCounts(refreshKey?: string): PulseCounts {
  const [counts, setCounts] = useState<PulseCounts>({ loading: true, active: null, blocked: null, firstBlocked: null });
  const reload = useRef<() => void>(() => {});
  useEffect(() => {
    let ctrl = new AbortController();
    const load = (): void => {
      ctrl.abort();
      ctrl = new AbortController();
      const c = ctrl;
      void Promise.all([
        getData('/api/sessions/active', c.signal),
        getData(`/api/friction?from=${Date.now() - FRICTION_WINDOW_MS}`, c.signal),
      ]).then(([active, friction]) => {
        if (!c.signal.aborted) setCounts({ ...pulseCounts(active, friction), loading: false });
      });
    };
    reload.current = load;
    load();
    const timer = setInterval(load, POLL_MS);
    window.addEventListener('focus', load);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', load);
      ctrl.abort();
    };
  }, []);
  const seenKey = useRef(refreshKey);
  useEffect(() => {
    if (seenKey.current === refreshKey) return; // 첫 렌더는 위 진입 읽기가 맡는다
    const first = seenKey.current === undefined; // 시드 전(undefined) → 첫 값: 기준만 잡는다
    seenKey.current = refreshKey;
    if (!first) reload.current();
  }, [refreshKey]);
  return counts;
}

export interface HomePulseViewProps {
  active: number | null;
  blocked: number | null;
  docsToFix: number | null;
  /** 막힌 곳 줄 — 가장 오래 막힌 세션 열기. 없으면 누를 수 없는 줄. */
  onOpenBlocked?: () => void;
  /** 손볼 문서 줄 — 라우터 안에서만 링크(테스트·라우터 없는 렌더 호환). */
  docsLink?: boolean;
  /** 첫 응답 전 — 숫자 칸은 스켈레톤(없음·모름과 다른 모양). */
  loading?: boolean;
}

/** 순수 뷰 — 한 줄 = 이름 · 숫자 · 단위(가운데점 없이 칸으로 나눈다). */
export function HomePulseView({ active, blocked, docsToFix, onOpenBlocked, docsLink = false, loading = false }: HomePulseViewProps): ReactElement {
  const { t } = useTranslation();
  const value = (n: number | null, warn: boolean) =>
    loading ? (
      <span className="pulse-value pulse-value--loading" aria-busy="true"><Skeleton variant="line" width={18} /></span>
    ) : (
      <b className={`pulse-value data-num${warn && n ? ' pulse-value--warn' : ''}`}>{n == null ? '—' : n}</b>
    );
  // 줄마다 앞 아이콘(H5, 시안 pulse() — live·blocked·doc-health, 16px).
  const body = (icon: ShellIconName, label: string, n: number | null, unit: string, warn: boolean) => (
    <>
      <span className="pulse-label"><ShellIcon name={icon} className="pulse-icon" />{t(label)}</span>
      {value(n, warn)}
      <small className="pulse-unit">{t(unit)}</small>
    </>
  );
  return (
    <section className="home-pulse" aria-label={t(`${K}.aria`)}>
      {/* 머리에 제 기간(「지금」) — 기간 단추를 따르지 않는 카드(B1·D2·H13). */}
      <header className="home-card-head pulse-head">
        <span className="cache-panel-label">{t(`${K}.aria`)}</span>
        <span className="home-card-period">{t(`${K}.period`)}</span>
      </header>
      <div className="pulse-row" data-pulse="active">{body('live', `${K}.active`, active, `${K}.unit-sessions`, false)}</div>
      {onOpenBlocked && blocked ? (
        <button type="button" className="pulse-row" data-pulse="blocked" data-tip={t(`${K}.blocked-tip`)} onClick={onOpenBlocked}>
          {body('blocked', `${K}.blocked`, blocked, `${K}.unit-sessions`, true)}
        </button>
      ) : (
        <div className="pulse-row" data-pulse="blocked" data-tip={t(`${K}.blocked-tip`)}>{body('blocked', `${K}.blocked`, blocked, `${K}.unit-sessions`, true)}</div>
      )}
      {docsLink ? (
        <Link className="pulse-row" data-pulse="docs" to={ROUTE_PATHS.metadocs}>{body('doc-health', `${K}.docs`, docsToFix, `${K}.unit-docs`, true)}</Link>
      ) : (
        <div className="pulse-row" data-pulse="docs">{body('doc-health', `${K}.docs`, docsToFix, `${K}.unit-docs`, true)}</div>
      )}
    </section>
  );
}

/** 컨테이너 — 숫자를 모으고 막힌 세션 열기를 잇는다. */
export function HomePulse({ onOpenSession, refreshKey }: { onOpenSession: (sessionId: string) => void; refreshKey?: string }): ReactElement {
  const counts = usePulseCounts(refreshKey);
  const docsToFix = useDocsToFix();
  const inRouter = useInRouterContext();
  const first = counts.firstBlocked;
  return (
    <HomePulseView
      active={counts.active}
      blocked={counts.blocked}
      docsToFix={docsToFix}
      onOpenBlocked={first ? () => onOpenSession(first) : undefined}
      docsLink={inRouter}
      loading={counts.loading}
    />
  );
}
