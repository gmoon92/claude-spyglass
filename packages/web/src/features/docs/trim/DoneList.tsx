/**
 * features/docs/trim/DoneList.tsx — 「다듬은 것」: 언제 무엇을 했고 얼마나 줄었나, 14일 동안 다시 찾았나
 *
 * 앱이 알아챈 것만 있다. 겹친 문장을 줄인 것에는 상태와 되돌리기 요청이 없다: 찾을 이름이 없다.
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { Trim, TrimDone } from '@spyglass/types';
import { usePrivacyAlias } from '../../../lib/privacy-alias';
import { CopyAsk } from './CopyAsk';
import { cutOf, dateOf, howOf, nameOf, restoreOf, stateOf } from './trim-words';
import { useTrimStore } from './use-trim';

export function DoneList({ trim }: { trim: Trim }): ReactElement {
  const { t } = useTranslation();
  const pair = useTrimStore((s) => s.pair);
  if (trim.done.length === 0) return <div className="kit trim-list"><p>{t('ui:trim.done-none')}</p></div>;
  const wanted = (d: TrimDone): number => (d.state === 'wanted' ? 0 : 1);
  return (
    <div className="kit trim-list kit-num">
      {[...trim.done].sort((a, b) => wanted(a) - wanted(b)).map((done) => <Row key={`${done.key} ${done.on}`} done={done} />)}
      {canPair(trim) ? <button type="button" className="kit-btn plain" aria-pressed={pair} onClick={() => useTrimStore.setState({ pair: !pair })}>{t(pair ? 'ui:trim.pair-off' : 'ui:trim.pair')}</button> : null}
    </div>
  );
}

/** 전의 값을 모르면 견주지 않는다. */
export const canPair = ({ done, start }: Trim): boolean => done.length > 0 && start.before_tokens !== null && start.tokens !== null;

function Row({ done }: { done: TrimDone }): ReactElement {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  const picked = useTrimStore((s) => s.pick === done.key);
  const again = done.state === 'wanted' ? done.wanted_again : null;
  const state = stateOf(t, done);
  const restore = restoreOf(t, done);
  const name = nameOf(hide, done);
  return (
    <section className="trim-card trim-done" data-picked={picked || undefined}>
      <p className="trim-pair"><b data-tip={name} data-tip-cut="">{name}</b><b>{cutOf(done)}</b></p>
      <p>{howOf(t, done)}</p>
      {done.state === 'wanted' ? <p className="trim-need"><b>{t('ui:trim.need')}</b>{again ? t('ui:trim.need-when', { date: dateOf(again.on), n: again.talks, count: again.talks }) : null}</p> : null}
      {state === null ? null : <p>{state}</p>}
      {restore === null || hide.masked ? null : <CopyAsk look={done.state === 'wanted' ? 'main' : 'text'} text={restore} name={t('ui:trim.restore')} />}
    </section>
  );
}
