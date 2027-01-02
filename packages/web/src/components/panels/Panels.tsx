/**
 * components/panels/Panels.tsx — 오른쪽의 패널 자리
 *
 * 켠 것만 그린다. 그리지 않은 패널은 읽지 않는다. 좁은 창에서는 접어 두고, 펴면 본문을 밀지 않고 위에 뜬다.
 */
import { Component, Suspense, useEffect, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useLeave } from '../../app/window/use-return';
import { usePanelSlide } from '../../hooks/use-settling';
import { useWhenHidden } from '../../lib/screen-visible';
import { useLate } from '../../lib/use-late';
import { useTheme } from '../../themes/theme-store';
import { useRewindStore } from '../frame/rewind';
import { OnePiece, usePhase, useTurn } from '../one-piece';
import { buttonId } from './PanelButton';
import { PanelMenu } from './PanelMenu';
import { movePanel, onPanels, togglePanel, unfoldPanels, useNarrow, usePanelsStore, useTight } from './panels-store';
import { useStandWait } from './stand-store';
import type { Panel, PanelPlace, PanelScene } from './types';
import './panels.css';

const focusButton = (scene: PanelScene): void => document.getElementById(buttonId(scene))?.querySelector('button')?.focus();

export function Panels({ scene, place }: { scene: PanelScene; place: PanelPlace }): ReactElement | null {
  const { t } = useTranslation();
  const { attributes } = useTheme();
  const narrow = useNarrow();
  const past = useRewindStore((s) => s.until !== null);
  useTight();
  const state = usePanelsStore();
  const box = useRef<HTMLElement>(null);
  const on = onPanels(state, scene);
  const over = narrow && state.unfolded;
  const hidden = narrow && !over;
  const waiting = useStandWait(scene === 'today' && !narrow);
  const late = useLate(waiting ? scene : null);
  usePanelSlide(scene, hidden ? [] : on.map((p) => p.id));
  useWhenHidden(() => unfoldPanels(false));
  // 넓어졌다 다시 좁아지면 접힌 데서 시작한다.
  useEffect(() => { if (!narrow) unfoldPanels(false); }, [narrow]);
  useEffect(() => {
    if (!over) return undefined;
    const away = (e: Event): void => {
      if (!(e.target as Element).closest('.panels, .panel-menu, .panels-button')) unfoldPanels(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [over]);

  if (on.length === 0 || hidden) return null;

  const onKeyDown = (e: KeyboardEvent): void => {
    if (!over || e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    unfoldPanels(false);
    focusButton(scene);
  };
  // 닫은 패널의 단추에 있던 초점은 다음 패널로, 없으면 창 머리의 단추로 간다.
  const close = (panel: Panel): void => {
    const at = on.indexOf(panel);
    const next = on[at + 1] ?? on[at - 1];
    togglePanel(scene, panel.id);
    const close = next && box.current?.querySelector<HTMLElement>(`[data-panel="${next.id}"] .panel-close`);
    close?.focus();
    // 알려 줄 것이 없어 가려진 패널은 초점을 받지 못한다.
    if (!close || document.activeElement !== close) focusButton(scene);
  };

  return (
    <aside ref={box} className="panels" aria-label={t('ui:panels.title')} data-over={over || undefined} data-past={past || undefined} data-waiting={waiting || undefined} onKeyDown={onKeyDown} {...attributes}>
      {late && <p className="panels-wait" role="status">{t('ui:panels.reading')}</p>}
      {on.map((panel, i) => (
        <PanelBox key={panel.id} panel={panel} place={place} onClose={() => close(panel)} onUp={i > 0 ? () => movePanel(scene, panel.id, -1) : undefined} onDown={i < on.length - 1 ? () => movePanel(scene, panel.id, 1) : undefined} />
      ))}
    </aside>
  );
}

function PanelBox({ panel, place, onClose, onUp, onDown }: { panel: Panel; place: PanelPlace; onClose: () => void; onUp?: () => void; onDown?: () => void }): ReactElement {
  const { t } = useTranslation();
  const leave = useLeave();
  const name = t(panel.titleKey);
  const menu = useRef<HTMLButtonElement>(null);
  const why = panel.blocked?.(place);
  const past = useRewindStore((s) => s.until !== null);
  const box = useRef<HTMLElement>(null);
  const late = useTurn((s) => s.late) && Boolean(place.talkId);
  // 다 읽지 못한 채 다른 대화로 바뀌면, 읽을 때까지 앞의 높이를 지킨다.
  const tall = useRef<number>();
  if (!late) tall.current = undefined;
  else tall.current ??= box.current?.offsetHeight;
  // 자리를 옮기면 DOM 이 떼였다 붙어 초점을 잃는다.
  const move = (run: () => void) => () => { run(); requestAnimationFrame(() => menu.current?.focus()); };
  const moves = [
    ...(onUp ? [{ key: 'up', name: t('ui:panels.up'), pick: move(onUp) }] : []),
    ...(onDown ? [{ key: 'down', name: t('ui:panels.down'), pick: move(onDown) }] : []),
  ];
  const inside = why ? <p className="panel-say">{t(why)}</p> : <Held say={t('ui:panels.broken')} again={t('ui:load-failed.retry')}><Suspense fallback={null}><Body panel={panel} place={place} go={leave} /></Suspense></Held>;
  return (
    <section ref={box} className="panel" data-panel={panel.id} aria-label={name} style={tall.current === undefined ? undefined : { boxSizing: 'border-box', minHeight: tall.current }}>
      <header>
        <h2 data-tip={t(panel.whatKey)}>{panel.open ? <button type="button" onClick={() => { unfoldPanels(false); panel.open?.(place, leave); }}>{name}<GoIcon /></button> : name}</h2>
        {past && <span className="panel-now">{t('ui:rewind.panel-now')}</span>}
        {moves.length > 0 ? <PanelMenu button={menu} label={t('ui:panels.move', { name })} icon={<DotsIcon />} items={moves} className="panel-move" /> : null}
        <button type="button" className="panel-close" aria-label={t('ui:panels.close-name', { name })} data-tip={t('ui:panels.close')} onClick={onClose}><CloseIcon /></button>
      </header>
      {place.talkId ? <OnePiece of={place.talkId}><Part>{inside}</Part></OnePiece> : inside}
    </section>
  );
}

/** 대화 하나의 속. 앞 대화의 것과 새 대화의 것이 잠깐 함께 있다. */
function Part({ children }: { children: ReactNode }): ReactElement {
  const phase = usePhase();
  const el = useRef<HTMLDivElement>(null);
  const [came, setCame] = useState(phase === 'coming');
  useEffect(() => {
    if (!came || phase !== 'shown') return;
    // 함께 온 것이 한 번 선 뒤에 지운다. 그 뒤에 늦게 온 것은 옅은 데서 나타난다.
    void el.current?.offsetHeight;
    setCame(false);
  }, [came, phase]);
  return <div ref={el} className="panel-part" data-phase={phase === 'shown' ? undefined : phase} data-came={came || undefined} {...(phase === 'shown' ? {} : { inert: '' })}>{children}</div>;
}

/** render 안의 오류도 Held 가 받게 한 겹 안에서 부른다. */
const Body = ({ panel, place, go }: { panel: Panel; place: PanelPlace; go: (path: string) => void }): ReactNode => panel.render(place, go);

/** 패널 하나의 오류를 그 칸에 가둔다. */
class Held extends Component<{ say: string; again: string; children: ReactNode }, { broken: boolean }> {
  state = { broken: false };

  static getDerivedStateFromError(): { broken: boolean } { return { broken: true }; }

  render(): ReactNode {
    const { say, again, children } = this.props;
    return this.state.broken
      ? <div className="panel-say" role="status">{say} <button type="button" onClick={() => this.setState({ broken: false })}>{again}</button></div>
      : children;
  }
}

const GoIcon = (): ReactElement => <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 10h9" /><path className="fill" d="M11 5.2l6 4.8-6 4.8z" /></svg>;
const DotsIcon = (): ReactElement => <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 10h.01M10 10h.01M15 10h.01" /></svg>;
const CloseIcon = (): ReactElement => <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5.5 5.5l9 9M14.5 5.5l-9 9" /></svg>;
