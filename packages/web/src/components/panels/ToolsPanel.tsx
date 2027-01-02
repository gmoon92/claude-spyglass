/**
 * components/panels/ToolsPanel.tsx — 도구와 걸린 시간(K17), 도구로 거르기
 *
 * 이 대화가 무엇을 많이 했고 무엇이 오래 걸렸나. 막대는 잰 시간 가운데 그 도구의 몫이다. 누르면 가운데의 그림과 목록에 그 요청만 남는다(talk-sift).
 * 누른 도구가 모든 대화에서 최근 30일에 낸 오류가 있으면 그 밑에 한 줄이 선다. 그 수는 패널을 열 때 모든 도구의 것을 미리 받는다.
 * 스킬, 맡긴 일, 물음은 걸린 시간을 모르므로 막대를 그리지 않는다. 요청이 하나면 거를 것이 없어 누르지 못한다.
 */
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { TalkTool, TalkTools, ToolErrorCounts } from '@spyglass/types';
import { sessionTurnPath } from '../../app/browse-route';
import { useBeforePaint } from '../../hooks/use-before-paint';
import { timeText, type TimeUnit } from '../../lib/duration';
import { PLAIN_FIELD } from '../../lib/plain-field';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { useLiveRead, type LiveRead } from '../../lib/use-live-read';
import { useKept, viewKey } from '../../stores/view-store';
import { Icon } from '../kit/Icon';
import { PanelRead } from './PanelRead';
import { unfoldPanels, useNarrow } from './panels-store';
import { groupName, groupOf, TOOL_GROUPS, toggleSift, toolName, useSift } from './talk-sift';
import { ToolErrorsLine } from './ToolErrorsLine';
import type { PanelPlace } from './types';

/** 처음에 보이는 줄. 나머지는 펼친다. */
const ROWS = 6;

/** 「9분 12초」. 1초가 안 되면 소수 한 자리까지. */
export function tookName(ms: number): string {
  const part = (n: number, unit: TimeUnit, digits = 0): string => timeText(n, unit, 'short', digits);
  const all = Math.round(ms / 1000);
  if (all < 1) return part(ms / 1000, 'second', 1);
  const [big, small] = all < 3600 ? [[Math.floor(all / 60), 'minute'], [all % 60, 'second']] as const : [[Math.floor(all / 3600), 'hour'], [Math.floor((all % 3600) / 60), 'minute']] as const;
  return [big, small].filter(([n]) => n > 0).map(([n, unit]) => part(n, unit)).join(' ');
}

export function ToolsPanel({ place }: { place: PanelPlace }): ReactElement | null {
  const { t } = useTranslation();
  const id = place.talkId;
  const errors = useLiveRead<ToolErrorCounts>(id && place.toolErrors ? '/api/tool-stats/error-counts' : null);
  if (!id) return <p className="panel-say">{t('ui:panels.pick')}</p>;
  return (
    <PanelRead<TalkTools> key={id} path={`/api/talks/tools?id=${encodeURIComponent(id)}`} live={id} empty={t('ui:panels.tool-none')}>
      {(value) => (value.tools.length > 0 ? <Tools value={value} talkId={id} errors={errors} errorsOf={place.toolErrors} /> : null)}
    </PanelRead>
  );
}

function Tools({ value, talkId, errors, errorsOf }: { value: TalkTools; talkId: string; errors: LiveRead<ToolErrorCounts>; errorsOf: PanelPlace['toolErrors'] }): ReactElement {
  const { t } = useTranslation();
  const { masked } = usePrivacyAlias();
  const narrow = useNarrow();
  const [all, setAll] = useState(false);
  const [seek, setSeek] = useState('');
  // 한글을 치는 중의 글자로는 찾지 않는다(PaneSearch 와 같다).
  const [typing, setTyping] = useState<string | null>(null);
  // 가운데의 목록(TalkBody)과 같은 값을 본다. 따로 쥐면 새 기록이 올 때 두 수가 어긋난다.
  const [kept, put] = useKept<TalkTools>(viewKey('talk-tools', talkId));
  useBeforePaint(() => put(value), [value]);
  const { tools, slowest, of } = kept ?? value;
  // 좁은 창에서는 도구를 누르면 패널이 접히고 다시 펴면 새로 선다. 그때도 누를 때 알던 수가 있어야 오류 줄이 선다.
  const [keptCounts, putCounts] = useKept<ToolErrorCounts>(viewKey('tool-error-counts', talkId));
  useBeforePaint(() => { if (errors.value) putCounts(errors.value); }, [errors.value, putCounts]);
  const counts = errors.value ?? keptCounts;
  const pick = useSift(talkId);

  const word = seek.trim().toLowerCase();
  const picked = pick && 'tool' in pick ? tools.find((tool) => tool.key === pick.tool) : undefined;
  const group = pick && 'group' in pick ? pick.group : picked ? groupOf(picked) : null;
  const fits = tools.filter((tool) => (word ? toolName(t, tool).toLowerCase().includes(word) : group === null || groupOf(tool) === group));
  const shown = all || word || group ? fits : fits.slice(0, ROWS);
  const spent = tools.reduce((sum, tool) => sum + (tool.ms ?? 0), 0);
  const canSift = of > 1;
  const choose = (tool: TalkTool): void => {
    // 좁은 창에서는 패널이 남은 요청을 덮는다.
    if (toggleSift(talkId, { tool: tool.key }) && narrow) unfoldPanels(false);
  };

  const row = (tool: TalkTool): ReactElement => (
    <>
      <span className="panel-pair"><b>{toolName(t, tool)}</b><span>{tool.ms ? tookName(tool.ms) : null}</span></span>
      {tool.ms ? <span className="meter"><b style={{ width: `${(tool.ms / spent) * 100}%` }} /></span> : null}
      <small>{[of > 0 && t('ui:panels.tool-asks', { n: tool.turns.length.toLocaleString(), count: tool.turns.length }), t('ui:panels.times', { n: tool.calls.toLocaleString() }), tool.failed > 0 && t('ui:panels.tool-failed', { n: tool.failed })].filter(Boolean).join(' · ')}</small>
    </>
  );
  return (
    <>
      <p className="tool-say">{t('ui:panels.tool-say')}</p>
      <label className="kit-field">
        <Icon name="find" />
        <input
          type="text" {...PLAIN_FIELD} className="tool-find" value={typing ?? seek} placeholder={t('ui:panels.tool-find')} aria-label={t('ui:panels.tool-find')}
          onChange={(e) => { const composing = (e.nativeEvent as InputEvent).isComposing; setTyping(composing ? e.target.value : null); if (!composing) setSeek(e.target.value); }}
          onCompositionEnd={(e) => { setTyping(null); setSeek(e.currentTarget.value); }}
          onKeyDown={(e) => {
            // 적은 것이 있으면 Esc 는 그것만 지운다. 거른 것까지 함께 풀지 않는다.
            if (e.key !== 'Escape' || !seek || e.nativeEvent.isComposing) return;
            e.stopPropagation();
            setSeek('');
          }}
        />
      </label>
      <div className="tool-groups" role="group" aria-label={t('ui:panels.tool-title')}>
        {TOOL_GROUPS.map((g) => <button key={g} type="button" aria-pressed={g === group} disabled={!canSift || !tools.some((tool) => groupOf(tool) === g)} onClick={() => { setSeek(''); toggleSift(talkId, { group: g }); }}>{groupName(t, g)}</button>)}
      </div>
      <ul className="tool-rows">
        {shown.map((tool) => (
          <li key={tool.key}>
            {canSift && tool.turns.length > 0 ? <button type="button" aria-pressed={tool === picked} onClick={() => choose(tool)}>{row(tool)}</button> : <div>{row(tool)}</div>}
            {tool === picked && errorsOf && <ToolErrorsLine tool={tool.key} count={counts ? counts[tool.key] ?? 0 : errors.failed ? null : 0} onRetry={errors.again} listOf={errorsOf} />}
          </li>
        ))}
      </ul>
      {shown.length === 0 && <p className="panel-say">{t('ui:panels.tool-no-match')}</p>}
      {fits.length > shown.length && <button type="button" className="panel-do" onClick={() => setAll(true)}>{t('ui:panels.more', { n: fits.length - shown.length })}</button>}
      {of === 1 && <p className="panel-say">{t('ui:panels.tool-one')}</p>}
      {slowest && (
        <Link className="tool-slow" to={sessionTurnPath(talkId, slowest.turnId)}>
          <small>{t('ui:panels.tool-slowest')}</small>
          <span className="panel-pair"><span>{masked ? toolName(t, { kind: slowest.kind, name: null }) : slowest.name}</span><b>{tookName(slowest.ms)}</b></span>
        </Link>
      )}
    </>
  );
}
