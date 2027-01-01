/**
 * features/topbar/QuotaChip.tsx — 상단 줄 한도 칸 + 팝오버 (주 화면 v4 T-2 · F04 · F13 팝오버)
 *
 * 입력: 기획자 대장이 컨펌한 시안(review-v4.js quotaChip()·quotaContent()). 시안의 <details> 대신 버튼 + 팝오버로 만들고
 *   바깥 클릭·Esc 로 닫는다(시안에 없음 — 앱에 필요).
 *
 * 책임:
 *  - QuotaChipView(그리기만): 칸(아이콘 · 이름 · 값 · 다시 차는 시각 · 관측 지남)과 팝오버(5시간·주간 줄 + 미터, 5시간 창을 다 쓰는 시각, 관측 시각·출처,
 *    요청 거절 횟수 — 서버 F04 뒤).
 *  - 앵커 limits: 칸을 감싼 요소가 id="limits". 주소 해시가 #limits 면(메뉴 막대 ② 한도 줄) 팝오버를 연다.
 *  - QuotaChip: 서버 한도 판정(/api/status limits, F04)이 있으면 그것, 없으면 useUsageLimits(GET /api/usage/limits, 60초·창 포커스)
 *    → quotaChip. 값이 없으면 칸 없음.
 *    다시 읽다 실패해도(서버 끊김) 마지막 값을 둔다 — 대응표 6-1⑨ "끊김이면 마지막 수신값", 관측 지남 표시가 오래됨을 알린다.
 *
 * 의존성: react-router-dom(useLocation), react-i18next, quota-view, app/shell/ShellIcon.
 * 호출 흐름: AppShell → AppStatusBar actions → <QuotaChip/>
 */
import { useMemo, useRef, useState, type ReactElement } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ShellIcon } from '../../app/shell/ShellIcon';
import { Skeleton } from '../../components/Skeleton';
import { useScreenEffect, useWhenHidden } from '../../lib/screen-visible';
import { HOME_ANCHORS } from '../../app/browse-route';
import { quotaChip, readQuota, readStatusLimits, type QuotaChipView as View, type QuotaInput } from './quota-view';
import type { StatusItem } from '../../lib/status-api';

const LIMITS_INTERVAL_MS = 60_000;

/** GET /api/usage/limits — 실패하면 이전 값을 둔다(끊긴 동안 마지막 수신값). enabled=false 면 읽지 않는다. */
export function useUsageLimits(enabled = true): QuotaInput | null {
  const [q, setQ] = useState<QuotaInput | null>(null);
  useScreenEffect(() => {
    if (!enabled) return;
    let ctrl: AbortController | null = null;
    const load = async (): Promise<void> => {
      ctrl?.abort();
      ctrl = new AbortController();
      try {
        const res = await fetch('/api/usage/limits', { signal: ctrl.signal });
        if (!res.ok) return;
        const body = (await res.json()) as { data?: unknown };
        setQ(readQuota(body.data));
      } catch {
        // 끊김·취소 — 마지막 값 유지
      }
    };
    void load();
    const timer = window.setInterval(() => { void load(); }, LIMITS_INTERVAL_MS);
    const onFocus = (): void => { void load(); };
    window.addEventListener('focus', onFocus);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', onFocus); ctrl?.abort(); };
  }, [enabled]);
  return q;
}

const pad2 = (n: number): string => String(n).padStart(2, '0');
const hhmm = (ms: number): string => { const d = new Date(ms); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };

export interface QuotaChipViewProps {
  view: View;
  observedAt: number | null;
  count429: number | null;
  last429At: number | null;
  /** 처음부터 열기(#limits). */
  initiallyOpen?: boolean;
}

export function QuotaChipView({ view, observedAt, count429, last429At, initiallyOpen = false }: QuotaChipViewProps): ReactElement {
  const { t } = useTranslation();
  const [open, setOpen] = useState(initiallyOpen);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  // 같은 주소로 다시 들어와도 연다. 숨은 동안 열려 있으면 다른 화면의 Esc 를 빼앗는다.
  useScreenEffect(() => { if (initiallyOpen) setOpen(true); }, [initiallyOpen]);
  useWhenHidden(() => setOpen(false));
  useScreenEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent): void => { if (!wrapRef.current?.contains(e.target as Node)) setOpen(false); };
    // capture — 전역 Esc 체인보다 먼저 받아 팝오버만 닫는다.
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.stopPropagation(); e.preventDefault();
      setOpen(false);
      btnRef.current?.focus();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey, true); };
  }, [open]);

  return (
    <span className="quota-pop" id={HOME_ANCHORS.limits} ref={wrapRef}>
      <button
        ref={btnRef}
        type="button"
        className={`quota-chip ${view.tone}`}
        data-quota={view.tone}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={t('ui:quota.aria')}
        // 열린 동안은 툴팁을 숨긴다 — 팝오버 첫 줄을 가린다(디자이너 4 #6). 두 창 다 다시 찬 칸이면 팝오버 줄과 같은 두 줄.
        data-tip-title={open || view.reset !== null ? undefined
          : view.refilledAt ? t('ui:quota.refilled-at', { at: view.refilledAt }) : t('ui:quota.refilled-done')}
        data-tip={open ? undefined : [view.reset !== null ? t('ui:quota.reset-tip', { at: view.reset }) : t('ui:quota.refilled-next'), ...view.differ].join('\n')}
        onClick={() => setOpen((v) => !v)}
      >
        <ShellIcon name={view.icon} />
        <span className="q-name">{view.name}</span>
        {view.value ? <b className="data-num">{view.value}</b> : null}
        {view.reset !== null ? <small className="data-num">{view.reset}</small> : null}
        {view.stale ? <small className="q-stale" data-tip={t('ui:quota.stale-tip')}>{view.stale}</small> : null}
      </button>
      {open ? (
        <div className="quota-fly" role="dialog" aria-label={t('ui:quota.aria')}>
          <div className="quota-grid">
            {view.rows.map((r) => (r.pct === null ? (
              r.empty === 'refilled' ? (
                // #7 리셋 시각이 지나 값을 뺀 창 — 고장이 아니라 다시 찬 상태. 새 값은 다음 응답 때 들어온다.
                <span key={r.name} className="quota-row" data-quota-row="refilled">
                  <span className="q-label">{r.name}</span>
                  <span
                    className="q-val faint"
                    data-tip-title={r.refilledAt ? t('ui:quota.refilled-at', { at: r.refilledAt }) : t('ui:quota.refilled-done')}
                    data-tip={t('ui:quota.refilled-next')}
                  >{t('ui:quota.refilled')}</span>
                  <span /><span />
                </span>
              ) : (
                <span key={r.name} className="quota-row" data-quota-row="empty">
                  <span className="q-label">{r.name}</span>
                  <span className="q-val faint" data-tip={t('ui:quota.empty-tip')}>{t('ui:quota.no-value')}</span>
                  <span /><span />
                </span>
              )
            ) : (
              <span key={r.name} className="quota-row" data-quota-row={r.tone}>
                <span className="q-label">{r.name}</span>
                <b className={`data-num q-val ${r.tone}`}>{r.value}</b>
                <span className="q-bar">
                  <svg className="meter-bar" viewBox="0 0 100 6" preserveAspectRatio="none" role="img" aria-label={`${r.name} ${r.value}`}>
                    <rect className="meter-track" width="100" height="6" />
                    <rect className={`meter-fill ${r.tone}`} width={Math.max(1, Math.min(100, r.pct))} height="6" />
                  </svg>
                </span>
                <small className="data-num" data-tip={t('ui:quota.reset-col-tip')}>{r.reset}</small>
              </span>
            )))}
          </div>
          {view.forecast ? <p className="quota-forecast" data-quota-forecast data-tip={t('ui:quota.forecast-tip')}>{view.forecast}</p> : null}
          {count429 !== null ? (
            <dl className="kv">
              <dt data-tip={t('ui:help.glossary.request-error.desc')}>{t('ui:quota.throttled')}</dt>
              {/* 0번은 색 없음 — 색은 할 일에만(C6 대조 Q3). */}
              <dd className={`kv-val data-num${count429 > 0 ? ' warning' : ''}`}>{t('ui:quota.throttled-count', { count: count429 })}</dd>
              <dd className="kv-sub">{t('ui:quota.throttled-window')}</dd>
              {last429At !== null ? (<><dt>{t('ui:quota.last')}</dt><dd className="kv-val data-num">{hhmm(last429At)}</dd><dd className="kv-sub" /></>) : null}
            </dl>
          ) : null}
          {/* "5시간 창이 언제 시작되는지…" 는 5시간 줄이 있을 때만(C6 대조 Q2 — 그 한도가 없는 계정엔 맞지 않는다). */}
          <p className="quota-meta" data-tip={view.fiveListed ? t('ui:quota.source-tip') : undefined}>
            {observedAt !== null ? <span className="data-num">{view.stale ?? t('ui:quota.observed', { at: hhmm(observedAt) })}</span> : null}
            <span>{t(view.source === 'statusline' ? 'ui:quota.source-statusline' : 'ui:quota.source')}</span>
          </p>
          {view.differ.map((line) => <p key={line} className="quota-meta" data-quota-differ>{line}</p>)}
        </div>
      ) : null}
    </span>
  );
}

/**
 * @param limits 서버 한도 판정(F04 — /api/status limits 항목). 있으면 그것을 쓰고(요청 거절 횟수 포함) /api/usage/limits 를
 *   따로 읽지 않는다. pending 이면(첫 상태를 받기 전) 같은 높이의 스켈레톤으로 자리를 잡는다. undefined(상태를 아직 못 받음·옛 서버)면 /api/usage/limits 로 대신한다.
 */
export function QuotaChip({ limits, pending = false }: { limits?: StatusItem<'limits'>; pending?: boolean }): ReactElement | null {
  const { i18n, t } = useTranslation();
  const location = useLocation();
  const fallback = useUsageLimits(limits === undefined);
  const q = useMemo(() => (limits ? readStatusLimits(limits) : fallback), [limits, fallback]);
  // 그릴 때마다 지금 시각으로(다시 차는 시각·관측 지남이 시간이 지나며 바뀐다). 값은 60초마다 다시 읽힌다.
  const view = useMemo(
    () => (q ? quotaChip(q, Date.now(), i18n.language, (k, v) => t(k, v) as unknown as string) : null),
    [q, i18n.language, t],
  );
  if (!q || !view) return pending ? <span className="quota-chip" aria-hidden="true"><Skeleton width={150} /></span> : null;
  return (
    <QuotaChipView
      view={view}
      observedAt={q.observedAt}
      count429={q.count429}
      last429At={q.last429At}
      initiallyOpen={location.hash === `#${HOME_ANCHORS.limits}`}
    />
  );
}
