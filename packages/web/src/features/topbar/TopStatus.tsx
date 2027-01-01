/**
 * features/topbar/TopStatus.tsx — 상단 줄의 전체 상태 + 조건 칸 + "외 n건" 목록 (주 화면 v4 T-1·T-5)
 *
 * 입력: 기획자 대장이 컨펌한 시안(prototype.js statusBar()·condButton()) · 대응표 T-1 "조건부 항목은 급한 순 최대 2개 + 외 n건
 *   — 외 n건 을 누르면 목록, 항목을 누르면 설정의 그 줄로 이동·강조" · 6-1 제약 "1280 아래에서 두 번째 조건을 숨김".
 *
 * 책임:
 *  - TopStatusView(그리기만): 전체 상태 한 칸(점 + 굵은 이름 + 회색 보조), 조건 칸(보일 수만큼), "외 n건" 단추와 목록.
 *    숨긴 칸 수는 "외 n건" 숫자에 들어간다(시안은 CSS 로 숨겨 숫자가 안 늘었다 — 고침).
 *  - 목록은 바깥을 누르거나 Esc 로 닫는다(시안에 없음 — 앱에 필요). Esc 는 다른 Esc 동작(상세 닫기)보다 먼저 받아 멈춘다.
 *  - useTopStatus: useStatus(60초) + SSE 연결 상태 → buildTopStatus.
 *
 * 의존성: react-i18next, lib/status-api(useStatus), lib/formatters(fmtRelative), top-status, use-top-data, app/shell/ShellIcon.
 * 호출 흐름: AppShell → useTopStatus(connected) → <TopStatusView view onGo/> (AppStatusBar status 칸) · 레일 설정 점
 */
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useStatus, type StatusItem, type StatusPayload } from '../../lib/status-api';
import { fmtRelative } from '../../lib/formatters';
import { ShellIcon } from '../../app/shell/ShellIcon';
import { buildTopStatus, type Condition, type TopStatusView as View } from './top-status';
import { useMediaQuery } from './use-top-data';

/** 넓은 창에서 보일 조건 칸 수(시안 최대 2) — 1280 아래는 1. */
const MAX_CHIPS = 2;
export const NARROW_QUERY = '(max-width: 1279px)';

/**
 * 상단 줄 상태 + 한도 항목. limits 는 서버 한도 판정(F04) — 상태를 아직 못 받았거나 옛 서버(항목 없음)면 undefined
 * (한도 칸이 /api/usage/limits 로 대신한다).
 */
export function useTopStatus(connected: boolean): { view: View; limits: StatusItem<'limits'> | undefined; pending: boolean; status: StatusPayload | null } {
  const { t } = useTranslation();
  const { data, loading } = useStatus();
  // 마지막으로 받은 기록 시각 — 끊긴 동안(data 가 사라져도) 보조로 쓴다.
  const lastEventRef = useRef<number | null>(null);
  const hooksAt = (data?.items.find((i) => i.id === 'hooks')?.detail as { lastEventAt?: number | null } | undefined)?.lastEventAt;
  if (typeof hooksAt === 'number') lastEventRef.current = hooksAt;
  // "n분 전" 이 멈춰 보이지 않게 1분마다 다시 계산한다(T-5 — 새 요청은 하지 않음).
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setTick((n) => n + 1), 60_000);
    return () => window.clearInterval(id);
  }, []);
  const view = useMemo(() => buildTopStatus({
    status: data, connected, loading,
    t: (k, v) => t(k, v) as unknown as string,
    rel: (ts) => (ts ? fmtRelative(ts) : ''),
    now: Date.now(),
    lastEventAt: lastEventRef.current,
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [data, connected, loading, t, tick]);
  const limits = data?.items.find((i): i is StatusItem<'limits'> => i.id === 'limits');
  return { view, limits, pending: loading && !data, status: data };
}

function Cond({ c, wide, onGo }: { c: Condition; wide?: boolean; onGo: (path: string) => void }): ReactElement {
  return (
    <button type="button" className={`cond ${c.tone}`} data-cond={c.id} data-tip={c.tip} onClick={() => onGo(c.path)}>
      <ShellIcon name={c.tone === 'danger' ? 'error' : 'warn'} />
      <span>{c.label}</span>
      {wide ? <ShellIcon name="chevron-right" /> : null}
    </button>
  );
}

export interface TopStatusViewProps {
  view: View;
  /** 보일 조건 칸 수(폭에 따라 1~2). */
  maxChips?: number;
  onGo: (path: string) => void;
}

export function TopStatusView({ view, maxChips = MAX_CHIPS, onGo }: TopStatusViewProps): ReactElement {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const popRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const shown = view.chips.slice(0, maxChips);
  const rest = view.chips.length - shown.length;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent): void => {
      const target = e.target as Node;
      if (popRef.current?.contains(target) || moreRef.current?.contains(target)) return;
      setOpen(false);
    };
    // capture 단계 — 전역 Esc 체인(상세 닫기 등)보다 먼저 받아 목록만 닫는다.
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      setOpen(false);
      moreRef.current?.focus();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);
  // 조건이 사라지면(해결) 목록도 닫는다.
  useEffect(() => { if (rest <= 0) setOpen(false); }, [rest]);

  const go = (path: string): void => { setOpen(false); onGo(path); };
  const { tone, label, sub, subPath } = view.overall;
  return (
    <>
      <span className={`overall ${tone}`} data-overall={tone}>
        {view.overall.busy
          ? <ShellIcon name="pending" className="top-spin" />
          : <span className={`signal signal--${tone}`} aria-hidden="true" />}
        <b>{label}</b>
        {/* 문제일 때 보조 자리는 가장 급한 이유 — 그 칸은 조건 칸에서 빠지므로 여기서 눌러 설정의 그 줄로 간다. */}
        {sub && subPath ? (
          <button type="button" className="overall-reason" data-overall-reason="" onClick={() => go(subPath)}>{sub}</button>
        ) : sub ? <small>{sub}</small> : null}
      </span>
      <span className="conditions">
        {shown.map((c) => <Cond key={c.id} c={c} onGo={go} />)}
        {rest > 0 ? (
          <button
            ref={moreRef}
            type="button"
            className="cond more"
            data-cond-more=""
            data-count={rest}
            aria-expanded={open}
            aria-haspopup="true"
            onClick={() => setOpen((v) => !v)}
          >
            {t('ui:top.more', { count: rest })}
          </button>
        ) : null}
      </span>
      {open ? (
        <div ref={popRef} className="issues-pop" role="group" aria-label={t('ui:top.issues-aria')}>
          {view.all.map((c) => <Cond key={c.id} c={c} wide onGo={go} />)}
        </div>
      ) : null}
    </>
  );
}

/** 폭에 따라 칸 수를 정하는 컨테이너 — 1280 아래는 1칸. */
export function TopStatus({ view, onGo }: { view: View; onGo: (path: string) => void }): ReactElement {
  const narrow = useMediaQuery(NARROW_QUERY);
  return <TopStatusView view={view} maxChips={narrow ? 1 : MAX_CHIPS} onGo={onGo} />;
}
