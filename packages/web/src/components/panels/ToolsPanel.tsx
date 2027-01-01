/**
 * components/panels/ToolsPanel.tsx — 도구와 걸린 시간(K17)
 *
 * 이 대화가 무엇을 많이 했고 무엇이 오래 걸렸나. 막대는 잰 시간 가운데 그 도구의 몫이다.
 * 스킬, 맡긴 일, 물음은 걸린 시간을 모르므로 횟수만 적고 막대를 그리지 않는다.
 */
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { TalkTool, TalkTools } from '@spyglass/types';
import { sessionTurnPath } from '../../app/browse-route';
import { getLocale } from '../../lib/i18n-utils';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { PanelRead } from './PanelRead';
import type { PanelPlace } from './types';

/** 처음에 보이는 줄. 나머지는 펼친다. */
const ROWS = 6;

const KINDS: Record<Exclude<TalkTool['kind'], 'use'>, string> = {
  run: 'ui:panels.tool-run', edit: 'ui:panels.tool-edit', write: 'ui:panels.tool-write', read: 'ui:panels.tool-read', search: 'ui:panels.tool-search',
  skill: 'ui:panels.tool-skill', agent: 'ui:panels.tool-agent', question: 'ui:panels.tool-question',
};

/** 「9분 12초」. 1초가 안 되면 소수 한 자리까지. */
export function tookName(ms: number): string {
  const part = (n: number, unit: string, digits = 0): string =>
    new Intl.NumberFormat(getLocale(), { style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: digits }).format(n);
  const all = Math.round(ms / 1000);
  if (all < 1) return part(ms / 1000, 'second', 1);
  const [big, small] = all < 3600 ? [[Math.floor(all / 60), 'minute'], [all % 60, 'second']] as const : [[Math.floor(all / 3600), 'hour'], [Math.floor((all % 3600) / 60), 'minute']] as const;
  return [big, small].filter(([n]) => n > 0).map(([n, unit]) => part(n, unit)).join(' ');
}

export function ToolsPanel({ place }: { place: PanelPlace }): ReactElement | null {
  const { t } = useTranslation();
  const id = place.talkId;
  if (!id) return <p className="panel-say">{t('ui:panels.pick')}</p>;
  return (
    <PanelRead<TalkTools> key={id} path={`/api/talks/tools?id=${encodeURIComponent(id)}`} live={id} empty={t('ui:panels.tool-none')}>
      {(value) => (value.tools.length > 0 ? <Tools value={value} talkId={id} /> : null)}
    </PanelRead>
  );
}

function Tools({ value: { tools, slowest }, talkId }: { value: TalkTools; talkId: string }): ReactElement {
  const { t } = useTranslation();
  const { masked } = usePrivacyAlias();
  const [all, setAll] = useState(false);
  const spent = tools.reduce((sum, tool) => sum + (tool.ms ?? 0), 0);
  const left = tools.length - ROWS;
  const nameOf = ({ kind, name }: Pick<TalkTool, 'kind' | 'name'>): string => (kind === 'use' ? name ?? '' : t(KINDS[kind]));

  return (
    <>
      <ul className="tool-rows">
        {(all ? tools : tools.slice(0, ROWS)).map((tool) => (
          <li key={`${tool.kind} ${tool.name ?? ''}`}>
            <div className="panel-pair">
              <span>{nameOf(tool)}<small>{t('ui:panels.times', { n: tool.calls.toLocaleString() })}{tool.failed > 0 && ` · ${t('ui:panels.tool-failed', { n: tool.failed })}`}</small></span>
              {tool.ms ? <b>{tookName(tool.ms)}</b> : null}
            </div>
            {tool.ms ? <div className="meter"><b style={{ width: `${(tool.ms / spent) * 100}%` }} /></div> : null}
          </li>
        ))}
      </ul>
      {left > 0 && !all && <button type="button" className="panel-do" onClick={() => setAll(true)}>{t('ui:panels.more', { n: left })}</button>}
      {slowest && (
        <Link className="tool-slow" to={sessionTurnPath(talkId, slowest.turnId)}>
          <small>{t('ui:panels.tool-slowest')}</small>
          <span className="panel-pair"><span>{masked ? nameOf({ kind: slowest.kind, name: null }) : slowest.name}</span><b>{tookName(slowest.ms)}</b></span>
        </Link>
      )}
    </>
  );
}
