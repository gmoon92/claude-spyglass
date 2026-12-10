/**
 * features/getting-started/GettingStarted.tsx — 시작하기 3단계와 첫 기록 띠 (F07, 5.0.1)
 *
 * 입력: 시안 review-v4.js onboarding()·firstRecord 띠, layout.css .steps · 기획 대장 문구 결정(msg_a42fe374a60a).
 *  1 수집 연결 — 상태 판정 재사용, 문제면 조건 문구 + [연결하기 ›](설정의 그 줄), 정상이면 완료 표시
 *  2 Claude Code 에 한 번 물어보기 — 새 터미널을 열고 아무 요청이나 보내세요
 *  3 첫 기록 기다리는 중 — 기록이 오면 이 화면이 오늘 사용량으로 바뀝니다
 *  아래 '로그인 시 시작' 안내 줄은 넣지 않는다(5.0.0 앱 확인 창이 맡음, 기획 C1).
 *  원문(경로·입력) 칸이 없어 PrivacyGuard 로 감쌀 곳이 없다.
 *
 * 호출 흐름: BrowseLayout → gettingStartedView → <GettingStarted view onGo/> · useFirstRecordNotice(show) → <FirstRecordNotice/>
 */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ShellIcon } from '../../app/shell/ShellIcon';
import type { GettingStartedView } from './getting-started';
import { requestStatusRefresh } from '../../lib/status-api';
import { useFocusOnClose } from '../../lib/use-return-focus';

export function GettingStarted({ view, onGo }: { view: GettingStartedView; onGo: (path: string) => void }): ReactElement {
  const { t } = useTranslation();
  const step1 = view.hooks.done ? 'is-done' : 'is-todo';
  const step2 = view.hooks.done ? 'is-now' : '';
  return (
    <section className="getting-started" aria-labelledby="getting-started-title">
      <h1 id="getting-started-title" className="getting-started-title">{t('ui:getting-started.title')}</h1>
      <ol className="steps">
        <li data-step="1" className={step1}>
          <span aria-hidden="true">{view.hooks.done ? <ShellIcon name="ok" /> : '1'}</span>
          <div>
            <b>{t('ui:getting-started.step1.title')}</b>
            <small>{view.hooks.done ? t('ui:getting-started.step1.done') : view.hooks.label}</small>
          </div>
          {view.hooks.done ? null : (
            <button type="button" className="control primary" onClick={() => onGo(view.hooks.path)}>
              {t('ui:getting-started.step1.go')}
              <ShellIcon name="chevron-right" />
            </button>
          )}
        </li>
        <li data-step="2" className={step2}>
          <span aria-hidden="true">2</span>
          <div>
            <b>{t('ui:getting-started.step2.title')}</b>
            <small>{t('ui:getting-started.step2.sub')}</small>
          </div>
        </li>
        <li data-step="3" className="">
          <span aria-hidden="true">3</span>
          <div>
            <b>{t('ui:getting-started.step3.title')}</b>
            <small>{t('ui:getting-started.step3.sub')}</small>
          </div>
        </li>
      </ol>
    </section>
  );
}

/** 시작하기가 보이다 사라지면(첫 기록 도착) 띠를 한 번 보인다. 처음부터 기록이 있었으면 보이지 않는다. */
export function useFirstRecordNotice(show: boolean): { visible: boolean; dismiss: () => void } {
  const wasShown = useRef(false);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (show) { wasShown.current = true; return; }
    if (wasShown.current) { wasShown.current = false; setVisible(true); requestStatusRefresh(); }
  }, [show]);
  return { visible, dismiss: () => setVisible(false) };
}

/** 닫으면 초점을 홈 첫 카드(사용량·지금 볼 것 자리)로, 없으면 본문으로 — 연 단추가 없는 띠라 대상을 정해 둔다(F5). */
const focusHomeFirstCard = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('[data-home-primary]') ?? document.querySelector<HTMLElement>('[data-testid="browse-main"]');

export function FirstRecordNotice({ onClose }: { onClose: () => void }): ReactElement {
  const { t } = useTranslation();
  useFocusOnClose(focusHomeFirstCard);
  return (
    <div className="notice good" role="status">
      <ShellIcon name="ok" />
      <b>{t('ui:getting-started.first-record')}</b>
      <button type="button" className="notice-close" aria-label={t('ui:getting-started.dismiss')} onClick={onClose}>
        <ShellIcon name="close" />
      </button>
    </div>
  );
}
