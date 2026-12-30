/**
 * features/alerts/AlertsButton.tsx — 레일의 「알림」 단추와 최근 알림 50개
 *
 * - 창은 처음부터 끝 크기로 열고, 읽는 동안은 줄 자리만 보인다. 열 때마다 새로 읽는다(GET /api/alerts).
 * - 줄을 누르면 그 세션·한도·설정으로 간다. 「그만 보기」는 그 종류를 목록에서 빼고 새로 알리지도 않는다. 아래에서 되돌린다.
 * - 가리기가 켜지면 프로젝트 이름 대신 세션 번호를 보인다.
 *
 * 의존성: alert-text, components/ScreenPortal(레일은 스크롤 칸이라 안에 두면 잘린다). 모양은 assets/css/shell.css .alerts-fly.
 * 호출 흐름: AppRail → <AlertsButton onGo/> → AppShell useOpenRoute
 */
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ShellIcon } from '../../app/shell/ShellIcon';
import { LoadFailed } from '../../components/LoadFailed';
import { ScreenPortal } from '../../components/ScreenPortal';
import { Skeleton } from '../../components/Skeleton';
import { fmtClock } from '../../lib/formatters';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { alertText, KIND_KEYS, type AlertItem, type AlertKind } from './alert-text';

interface AlertList { alerts: AlertItem[]; muted: AlertKind[] }

async function request(path: string, init?: RequestInit): Promise<AlertList> {
  const res = await fetch(path, init);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return ((await res.json()) as { data: AlertList }).data;
}

export function AlertsButton({ onGo }: { onGo: (path: string) => void }): ReactElement {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const flyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    flyRef.current?.focus();
    const onDown = (e: PointerEvent): void => {
      const at = e.target as Node;
      if (!flyRef.current?.contains(at) && !btnRef.current?.contains(at)) setOpen(false);
    };
    // capture — 전역 Esc 체인보다 먼저 받아 이 창만 닫는다.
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
    <>
      <button ref={btnRef} type="button" className="rail-alerts" data-alerts-toggle="" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((v) => !v)}>
        <ShellIcon name="bell" />
        <span>{t('ui:alerts.name')}</span>
      </button>
      {open ? (
        <ScreenPortal>
          <div ref={flyRef} className="alerts-fly" role="dialog" aria-label={t('ui:alerts.name')} tabIndex={-1}>
            <AlertsPanel onGo={(path) => { setOpen(false); onGo(path); }} />
          </div>
        </ScreenPortal>
      ) : null}
    </>
  );
}

function AlertsPanel({ onGo }: { onGo: (path: string) => void }): ReactElement {
  const { t, i18n } = useTranslation();
  const privacy = usePrivacyAlias();
  const [list, setList] = useState<AlertList | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback((path: string, init?: RequestInit) => {
    setFailed(false);
    request(path, init).then(setList, () => setFailed(true));
  }, []);
  useEffect(() => load('/api/alerts'), [load]);
  const mute = (kind: AlertKind, muted: boolean): void => load('/api/alerts/mute', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, muted }),
  });
  const text = (a: AlertItem) => alertText(a, { t: t as (k: string, v?: Record<string, unknown>) => string, locale: i18n.language, privacy });

  return (
    <>
      <h2>{t('ui:alerts.name')}</h2>
      <ul className="alerts-list">
        {list?.alerts.map((a) => {
          const { title, detail, path } = text(a);
          return (
            <li key={a.id} data-alert={a.kind}>
              <button type="button" className="alert-go" onClick={() => onGo(path)}>
                <b>{title}</b>
                <small className="data-num">{fmtClock(a.at)}</small>
                <span>{detail}</span>
              </button>
              <button type="button" className="alert-mute" data-tip={t('ui:alerts.mute-tip', { name: t(KIND_KEYS[a.kind]) })} onClick={() => mute(a.kind, true)}>
                {t('ui:alerts.mute')}
              </button>
            </li>
          );
        })}
        {list === null && !failed ? [0, 1, 2, 3].map((i) => <li key={i} className="alert-pending" aria-hidden="true"><Skeleton width={200} /></li>) : null}
        {list?.alerts.length === 0 ? <li className="alerts-empty">{t('ui:alerts.empty')}</li> : null}
      </ul>
      {failed ? <LoadFailed onRetry={() => load('/api/alerts')} /> : null}
      {list && list.muted.length > 0 ? (
        <div className="alerts-muted">
          <span>{t('ui:alerts.muted')}</span>
          {list.muted.map((kind) => (
            <button key={kind} type="button" data-unmute={kind} data-tip={t('ui:alerts.unmute-tip')} onClick={() => mute(kind, false)}>{t(KIND_KEYS[kind])}</button>
          ))}
        </div>
      ) : null}
    </>
  );
}
