/**
 * components/panels/this-computer/ComputerBoard.tsx — 「이 컴퓨터」를 본문에 크게 연 판(/today?computer=1)
 *
 * 도는 대화가 모두 세 묶음으로 선다. 세 시간 넘게 쉬면서 메모리를 쥔 대화가 있으면 먼저 말하고, 누르면 그것만 남는다.
 * 이름을 모르는 대화는 묶음마다 한 줄로 모은다. 오래 쉬는 것만 볼 때는 이어 여는 명령이 저마다 달라 모으지 않는다.
 * 앱이 대신 끄지 않는다. 그 대화가 도는 창을 여는 것과 나중에 이어 여는 명령만 준다.
 */
import { useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import type { ComputerProgram, ComputerTalk, ThisComputer } from '@spyglass/types';
import { ROUTE_PATHS } from '../../../app/app-mode-route';
import { sessionPath } from '../../../app/browse-route';
import { useLeave, useReturn } from '../../../app/window/use-return';
import { lastedText } from '../../../lib/duration';
import { useTalkApp } from '../../../lib/talk-app';
import { useTheme } from '../../../themes/theme-store';
import { GROUP_KEYS, isPartHour, longResting, sizeName, splitByName, stripsOf, sumOf, talksIn, type Group } from './computer-rows';
import { LoadFailed } from '../../LoadFailed';
import { turnOnFollow } from '../follow/use-follow';
import { MacShare } from './ComputerPanel';
import { HourGraph } from './HourGraph';
import { useTalkWords } from './talk-words';
import { useThisComputer } from './use-this-computer';
import './this-computer.css';

const ORDER: readonly Group[] = ['waiting', 'working', 'idle'];
const PROGRAMS = 3;
const COPIED_MS = 2_200;

export function ComputerBoard(): ReactElement {
  const { t } = useTranslation();
  const { attributes } = useTheme();
  const navigate = useNavigate();
  const from = useReturn();
  const { value, failed, again } = useThisComputer();
  return (
    <section className="mac-board" aria-label={t('ui:mac.title')} {...attributes}>
      <header>
        <h1>{t('ui:mac.title')}</h1>
        <button type="button" onClick={() => (from ? from.back() : navigate(ROUTE_PATHS.browse))}>{t('ui:now.close')}</button>
      </header>
      {value ? <Board value={value} /> : failed ? <p><LoadFailed onRetry={again} /></p> : <p role="status">{t('ui:panels.reading')}</p>}
    </section>
  );
}

function Board({ value }: { value: ThisComputer }): ReactElement {
  const { t } = useTranslation();
  const [only, setOnly] = useState(false);
  const held = longResting(value);
  const memory = value.talks.reduce((sum, talk) => sum + (talk.memory ?? 0), 0);
  const few = only && held.talks.length > 0;
  return (
    <>
      <MacShare value={value} />
      <p className="mac-whole">
        {value.all === null ? null : <span>{t('ui:mac.whole', { pct: Math.round(value.all) })}</span>}
        {memory > 0 ? <span data-tip={t('ui:mac.memory-tip')}>{t('ui:mac.memory', { size: sizeName(memory) })}</span> : null}
      </p>
      <HourGraph value={value} tall />
      <p className="mac-axis"><span>{t(isPartHour(value) ? 'ui:mac.hour-since' : 'ui:mac.hour')}</span><span><i className="claude" />{t('ui:mac.claude')} <i className="other" />{t('ui:mac.others')}</span><b>{t('ui:picture.now')}</b></p>
      {held.talks.length > 0 ? (
        <button type="button" className="mac-held" aria-pressed={few} onClick={() => setOnly(!few)}>
          <b>{t('ui:mac.idle', { n: held.talks.length, count: held.talks.length, size: sizeName(held.memory) })}</b>
          <span>{t('ui:mac.idle-note')}</span>
        </button>
      ) : null}
      {few ? <p className="mac-whole">{t('ui:mac.resume-note')}</p> : null}
      {ORDER.map((group) => {
        const rows = few ? (group === 'idle' ? held.talks : []) : talksIn(value.talks, group);
        const { named, unnamed } = few ? { named: rows, unnamed: [] } : splitByName(rows);
        return rows.length === 0 ? null : (
          <section key={group} data-group={group}>
            <h2>{t(GROUP_KEYS[group])} <span>{rows.length}</span></h2>
            <ul>
              {named.map((talk) => <Line key={talk.sessionId} talk={talk} value={value} closing={few} />)}
              {unnamed.length > 0 ? <Unnamed talks={unnamed} /> : null}
            </ul>
          </section>
        );
      })}
    </>
  );
}

function Line({ talk, value, closing }: { talk: ComputerTalk; value: ThisComputer; closing: boolean }): ReactElement {
  const { t } = useTranslation();
  const leave = useLeave();
  const { name, doing } = useTalkWords()(talk);
  const strips = stripsOf(talk, value);
  return (
    <li className="mac-line" data-closing={closing || undefined}>
      <button type="button" className="who" onClick={() => { if (talk.state === 'working') turnOnFollow(); leave(sessionPath(talk.sessionId)); }}><b>{name}</b><span>{doing}</span></button>
      {closing ? <Reopen talk={talk} /> : (
        <span className="mac-strip" role="img" aria-label={strips.map((s) => `${t(GROUP_KEYS[s.state])} ${lastedText(s.minutes * 60_000)}`).join(', ')}>
          {strips.map((s) => <i key={s.from} data-state={s.state} style={{ left: `${s.from}%`, width: `${s.to - s.from}%` }} />)}
        </span>
      )}
      {closing ? null : <Started programs={talk.programs} />}
      <Held memory={talk.memory} cpu={talk.cpu} />
      <span className="num">{talk.since === null ? null : t('ui:menubar.waited', { time: lastedText(value.asOf - talk.since) })}</span>
    </li>
  );
}

function Unnamed({ talks }: { talks: readonly ComputerTalk[] }): ReactElement {
  const { t } = useTranslation();
  return (
    <li className="mac-line" data-unnamed>
      <span className="who"><b>{t('ui:mac.unnamed', { n: talks.length, count: talks.length })}</b></span>
      <Started programs={talks.flatMap((talk) => talk.programs)} />
      <Held memory={sumOf(talks, 'memory')} cpu={sumOf(talks, 'cpu')} />
      <span />
    </li>
  );
}

/** 대화가 켠 프로그램. Claude 자신은 뺀다. */
function Started({ programs }: { programs: readonly ComputerProgram[] }): ReactElement {
  const { t } = useTranslation();
  const started = programs.filter((p) => p.name !== 'claude');
  const n = started.reduce((sum, p) => sum + p.count, 0);
  const names = [...new Set(started.map((p) => p.name))].slice(0, PROGRAMS);
  return <span className="apps">{n > 0 ? <><b>{t('ui:mac.programs', { n, count: n })}</b> {names.join(', ')}</> : null}</span>;
}

function Held({ memory, cpu }: { memory: number | null; cpu: number | null }): ReactElement {
  const { t } = useTranslation();
  return (
    <>
      <span className="num" data-tip={t('ui:mac.memory-tip')}>{memory === null ? t('ui:mac.unknown') : t('ui:mac.memory', { size: sizeName(memory) })}</span>
      <span className="num">{cpu === null ? null : t('ui:mac.row-share', { pct: Math.round(cpu) })}</span>
    </>
  );
}

/** 닫으러 그 창으로 가거나, 닫은 뒤 다시 열 명령을 가져간다. */
function Reopen({ talk: { sessionId, since } }: { talk: ComputerTalk }): ReactElement {
  const { t } = useTranslation();
  const app = useTalkApp({ key: `mac ${sessionId}`, at: since ?? 0, sessionId, folder: null });
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => {
    if (!said) return undefined;
    const id = setTimeout(() => setSaid(null), COPIED_MS);
    return () => clearTimeout(id);
  }, [said]);
  const copy = (): void => {
    navigator.clipboard.writeText(`claude --resume ${sessionId}`).then(() => setSaid('ui:now.copied'), () => setSaid('ui:now.copy-failed'));
  };
  return (
    <span>
      {app.name === null ? null : <button type="button" className="mac-do" onClick={app.open}>{t('ui:menubar.open-app', { app: app.name })}</button>}
      <button type="button" className="mac-do" aria-live="polite" onClick={copy}>{t(said ?? 'ui:now.copy-open')}</button>
    </span>
  );
}
