/**
 * components/panels/hook-tools/HookToolsPanel.tsx — 훅·도구별 시간과 토큰(L24)의 작은 모습
 *
 * 도구 설명이 요청마다 차지하는 토큰과 그 가운데 사용하지 않은 몫, 훅을 기다린 시간과 시간 초과. 줄을 누르면 크게 열린다(HookToolsBoard).
 */
import { useCallback, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { HookToolsAnswer } from '@spyglass/types';
import { useLeave } from '../../../app/window/use-return';
import { usePrivacyAlias } from '../../../lib/privacy-alias';
import type { T } from '../../picture/words';
import { PanelRead } from '../PanelRead';
import { Filling } from './Filling';
import { daysOf, HOOK_TOOLS_PATH, HOOK_TOOLS_URL, inDays, spentText, tokenName } from './hook-words';
import { ToolsBar } from './ToolsBar';
import './hook-tools.css';

const LATE = 3;

export function HookToolsPanel(): ReactElement {
  const { t } = useTranslation();
  const [moves, setMoves] = useState(0);
  const reread = useCallback(() => setMoves((n) => n + 1), []);
  return (
    <PanelRead<HookToolsAnswer> path={HOOK_TOOLS_URL} moves={moves} empty={t('ui:load.none')}>
      {(value) => {
        const some = value.servers.length > 0 || value.hooks.length > 0;
        if (!some && !value.filling) return null;
        return <>{some && <Small value={value} />}{value.filling && <Filling className="panel-say" says="ui:talks.filling" onTick={reread} />}</>;
      }}
    </PanelRead>
  );
}

function Small({ value }: { value: HookToolsAnswer }): ReactElement {
  const { t: translate } = useTranslation();
  const t = translate as T;
  const hide = usePrivacyAlias();
  const leave = useLeave();
  const open = (): void => leave(HOOK_TOOLS_PATH);
  const late = value.hooks.filter((h) => h.late > 0).sort((a, b) => b.late - a.late).slice(0, LATE);
  // 글에서 수만 크게. 말마다 수의 자리가 달라 나눠 놓는다.
  const big = (key: string, name: string, said: string): ReactElement => {
    const [before, after = ''] = t(key, { [name]: '|' }).split('|');
    return <p className="hook-big">{before}<b>{said}</b>{after}</p>;
  };
  return (
    <div className="hook-small">
      {value.tokens !== null && big('ui:load.desc-total', 'n', tokenName(value.tokens))}
      <ToolsBar value={value} />
      {value.unused > 0 && <button type="button" className="hook-go" onClick={open}><span>{t('ui:load.unused', inDays(daysOf(value.since, value.asOf)))}</span><b>{t('ui:dev.about', { n: tokenName(value.unused) })}</b></button>}
      {value.waited > 0 && big('ui:load.waited-total', 't', spentText(value.waited))}
      {late.map((h) => <button key={h.id} type="button" className="hook-go" onClick={open}><code>{hide.content(h.name)}</code><b>{t('ui:load.timeout', { n: h.late, count: h.late })}</b></button>)}
    </div>
  );
}
