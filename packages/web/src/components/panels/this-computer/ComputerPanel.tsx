/**
 * components/panels/this-computer/ComputerPanel.tsx — 「이 컴퓨터」(T23)의 작은 모습
 *
 * 큰 값 하나, 지난 한 시간, 많이 쓰는 대화 셋, 묶음마다의 수. 아래 줄을 누르면 본문에 크게 열린다(ComputerBoard).
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import type { ComputerTalk, ThisComputer } from '@spyglass/types';
import { sessionPath } from '../../../app/browse-route';
import { TODAY_COMPUTER_PATH } from '../../../app/today-route';
import { useLeave } from '../../../app/window/use-return';
import { useLate } from '../../../lib/use-late';
import { Icon } from '../../kit/Icon';
import { LoadFailed } from '../../LoadFailed';
import { contextText } from '../../picture/context-words';
import type { T } from '../../picture/words';
import { turnOnFollow } from '../follow/use-follow';
import { useSized, WAITED } from '../stand-store';
import { counts, GROUP_KEYS, splitByName, sumOf, talksIn } from './computer-rows';
import { HourGraph } from './HourGraph';
import { useTalkWords } from './talk-words';
import { useThisComputer } from './use-this-computer';
import './this-computer.css';

const ROWS = 3;

export function ComputerPanel(): ReactElement {
  const { t } = useTranslation();
  const leave = useLeave();
  const { value, failed, again } = useThisComputer();
  const late = useLate(value || failed ? null : 'this-computer');
  useSized(WAITED.computer, value !== null || failed);
  if (!value && failed) return <div className="panel-say"><LoadFailed onRetry={again} /></div>;
  if (!value) return <p className="panel-say" role="status">{late ? t('ui:panels.reading') : null}</p>;
  const { named, unnamed } = splitByName(talksIn(value.talks, 'working'));
  const groups = counts(value.talks, ['working', 'waiting', 'idle']);
  return (
    <div className="mac-now">
      <MacShare value={value} />
      {value.hour.length > 0 ? <HourGraph value={value} /> : null}
      {named.slice(0, ROWS).map((talk) => <Row key={talk.sessionId} talk={talk} />)}
      {unnamed.length > 0 ? (
        <button type="button" className="mac-row" onClick={() => leave(TODAY_COMPUTER_PATH)}>
          <b>{t('ui:mac.unnamed', { n: unnamed.length, count: unnamed.length })}</b>
          <b>{shareName(sumOf(unnamed, 'cpu'))}</b>
        </button>
      ) : null}
      <button type="button" className="mac-sum" onClick={() => leave(TODAY_COMPUTER_PATH)}>
        {groups.map(({ group, n }) => <span key={group} data-group={group}>{t(GROUP_KEYS[group])} {n}</span>)}
        {groups.length === 0 && value.all !== null ? <span>{t('ui:mac.whole', { pct: Math.round(value.all) })}</span> : null}
        <Icon name="go" />
      </button>
    </div>
  );
}

/** 「Claude 가 이 맥의 26%를 쓰는 중」에서 수만 크게. 말마다 수의 자리가 달라 글을 나눠 놓는다. */
export function MacShare({ value }: { value: ThisComputer }): ReactElement {
  const { t } = useTranslation();
  if (value.claude === null) return <p className="mac-share">{t('ui:mac.unknown')}</p>;
  if (value.talks.length === 0) return <p className="mac-share">{t('ui:mac.none')}</p>;
  const [before, after = ''] = t('ui:mac.share', { pct: '|' }).split('|%');
  return <p className="mac-share" data-tip={t('ui:mac.share-tip')}>{before}<b>{Math.round(value.claude)}%</b>{after}</p>;
}

const shareName = (cpu: number | null): string | null => (cpu === null ? null : `${Math.round(cpu)}%`);

function Row({ talk }: { talk: ComputerTalk }): ReactElement {
  const { t } = useTranslation();
  const go = useNavigate();
  const { name, doing } = useTalkWords()(talk);
  return (
    <button type="button" className="mac-row" onClick={() => { turnOnFollow(); go(sessionPath(talk.sessionId)); }}>
      <b>{name}</b>
      <b>{shareName(talk.cpu)}</b>
      <span>{doing}</span>
      <span>{talk.full === null ? null : contextText(t as T, Math.round(talk.full * 100), talk.basis)}</span>
    </button>
  );
}
