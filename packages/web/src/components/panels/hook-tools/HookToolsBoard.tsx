/**
 * components/panels/hook-tools/HookToolsBoard.tsx — 훅·도구별 시간과 토큰을 본문에 크게 연 판(/docs?hooks=1, L24)
 *
 * 판정하지 않고 잰 값을 그대로 보인다. 도구와 MCP 가 먼저, 훅이 다음이다. 훅을 끄라고 권하지 않는다.
 * 정상으로 조용히 끝난 훅은 기록에 없다. 그래서 횟수와 그림은 실행이 빠짐없이 기록된 훅에만 있고, 나머지는 시간 초과만 적는다.
 * 줄을 누르면 그 밑이 펴지고, 거기서 요청으로 간다. 이름을 가리는 동안에는 복사와 내보내기를 두지 않는다.
 * 호출 흐름: DocsScreen → <HookToolsBoard/>.
 */
import { useCallback, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { HookRow, HookTimes, HookToolsAnswer, HookToolsAt, ToolServer } from '@spyglass/types';
import { sessionPath } from '../../../app/browse-route';
import { useLeave } from '../../../app/window/use-return';
import { historyPath } from '../../../features/talk-history/paths';
import { CopyButton } from '../../../features/talks/talk-parts';
import { exportJson } from '../../../lib/export-json';
import { usePrivacyAlias } from '../../../lib/privacy-alias';
import { useLate } from '../../../lib/use-late';
import { useLiveRead } from '../../../lib/use-live-read';
import { LoadFailed } from '../../LoadFailed';
import { momentName, type T } from '../../picture/words';
import { Filling } from './Filling';
import { daysOf, eventName, eventShort, HOOK_TOOLS_URL, hookToolsText, inDays, scaleOf, serverSize, spentText, tokenName, TOOLS_SHOWN, toolSize, type Scale } from './hook-words';
import { ToolsBar } from './ToolsBar';
import './hook-tools.css';

export function HookToolsBoard({ onClose }: { onClose: () => void }): ReactElement {
  const { t: translate } = useTranslation();
  const t = translate as T;
  const { masked } = usePrivacyAlias();
  const [moves, setMoves] = useState(0);
  const reread = useCallback(() => setMoves((n) => n + 1), []);
  const { value, waiting, failed, again } = useLiveRead<HookToolsAnswer>(HOOK_TOOLS_URL, undefined, moves);
  const late = useLate(waiting ? HOOK_TOOLS_URL : null);
  const some = value !== null && (value.servers.length > 0 || value.hooks.length > 0);
  const sized = value !== null && value.tokens !== null;
  const unused = value !== null && value.unused > 0 ? t('ui:load.unused-size', { n: tokenName(value.unused), ...inDays(daysOf(value.since, value.asOf)) }) : null;
  return (
    <section className="hook-board" aria-label={t('ui:load.title')}>
      <header>
        <div>
          <h1>{sized ? t('ui:load.desc-total', { n: tokenName(value.tokens!) }) : t('ui:load.title')}</h1>
          <p className="kit-sub kit-num">{[sized ? t('ui:load.title') : t('ui:load.what'), unused].filter(Boolean).join(' · ')}</p>
        </div>
        <div className="hook-acts">
          {some && !masked && (
            <>
              <CopyButton text={hookToolsText(t, value)} label={t('ui:main.expand.copy')} tone="plain" />
              <button type="button" className="kit-btn plain" data-tip={t('ui:dev.masked')} onClick={() => exportJson('hooks-and-tools', value)}>{t('ui:dev.export')}</button>
            </>
          )}
          <button type="button" className="kit-btn text" onClick={onClose}>{t('ui:now.close')}</button>
        </div>
      </header>
      {waiting && <p role="status">{late ? t('ui:panels.reading') : null}</p>}
      {failed && <LoadFailed onRetry={again} />}
      {value?.filling && <Filling className="kit-sub" says="ui:again.filling" onTick={reread} />}
      {value && value.servers.length > 0 && <Servers value={value} />}
      {value && (value.hooks.length > 0 || !value.filling) && <Hooks value={value} />}
    </section>
  );
}

/** 누르면 그 밑이 펴지는 줄. */
function Fold({ className, line, children }: { className: string; line: ReactNode; children: ReactNode }): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <button type="button" className={`hook-row ${className}`} aria-expanded={open} onClick={() => setOpen(!open)}>{line}</button>
      {open && <div className="hook-in">{children}</div>}
    </li>
  );
}

/** 그 요청으로 가는 줄. 어느 요청인지 모르면 그 대화로 간다. */
function Turn({ to, children }: { to: HookToolsAt; children?: ReactNode }): ReactElement {
  const leave = useLeave();
  return <button type="button" className="hook-turn" onClick={() => leave(to.turnId === null ? sessionPath(to.sessionId) : historyPath(to.sessionId, to.turnId))}><span>{momentName(to.at)}</span>{children}</button>;
}

function Servers({ value }: { value: HookToolsAnswer }): ReactElement {
  const { t } = useTranslation();
  return (
    <section>
      <ToolsBar value={value} names />
      <div className="hook-row tools head"><h2 data-tip={t('ui:load.mcp-tip')}>{t('ui:load.tools')}</h2><span>{t('ui:load.tool-count')}</span><span>{t('ui:load.desc')}</span><span>{t('ui:load.uses')}</span></div>
      <ul>{value.servers.map((s) => <Server key={s.name ?? ''} server={s} value={value} />)}</ul>
    </section>
  );
}

function Server({ server, value: { since, asOf } }: { server: ToolServer; value: HookToolsAnswer }): ReactElement {
  const { t: translate } = useTranslation();
  const t = translate as T;
  const hide = usePrivacyAlias();
  const usesOf = (uses: number, from: number | null): ReactElement => {
    const days = daysOf(from, asOf);
    return uses > 0 ? <span data-tip={t('ui:load.used', { n: uses.toLocaleString(), count: uses, days })}>{uses.toLocaleString()}</span> : <b data-tip={t('ui:load.unused', inDays(days))}>{t('ui:load.never')}</b>;
  };
  return (
    <Fold className="tools" line={<>{server.name === null ? <span>{t('ui:load.builtin')}</span> : <code>{hide.content(server.name)}</code>}<span>{server.tools.length}</span><span>{serverSize(t, server)}</span>{usesOf(server.uses, server.since ?? since)}</>}>
      <div className="hook-tool head"><span /><span /><span>{t('ui:load.desc-size')}</span><span>{t('ui:load.uses')}</span></div>
      {server.tools.map((tool, i) => (
        <div key={tool.name} className="hook-tool">
          <code>{hide.masked ? `${hide.content(tool.name)} ${i + 1}` : tool.name}</code>{tool.last ? <Turn to={tool.last} /> : <span />}<span>{toolSize(t, tool)}</span>{usesOf(tool.uses, server.since ?? since)}
        </div>
      ))}
    </Fold>
  );
}

function Hooks({ value: { hooks, waited, top } }: { value: HookToolsAnswer }): ReactElement {
  const { t: translate } = useTranslation();
  const t = translate as T;
  const whole = hooks.filter((h) => h.times !== null);
  const rest = hooks.filter((h) => h.times === null);
  const scale = scaleOf(top);
  return (
    <section>
      <header>
        <h2 data-tip={t('ui:load.hooks-tip')}>{t('ui:load.hooks')}</h2>
        {waited > 0 && <p className="kit-num">{t('ui:load.waited-total', { t: spentText(waited) })}</p>}
      </header>
      {hooks.length === 0 && <p className="kit-sub">{t('ui:load.none')}</p>}
      {whole.length > 0 && (
        <>
          <div className="hook-row times head">
            <span /><span className="when">{t('ui:load.when')}</span><span>{t('ui:load.count')}</span>
            <span className="axis" aria-hidden="true">{scale.ticks.map((ms) => <u key={ms} style={{ left: `${scale.at(ms)}%` }}>{spentText(ms)}</u>)}</span>
            <span>{t('ui:load.median')}</span><span>{t('ui:load.slow')}</span><span>{t('ui:load.total')}</span>
          </div>
          <ul>{whole.map((h) => <Hook key={h.id} hook={h} times={h.times!} scale={scale} />)}</ul>
        </>
      )}
      {rest.length > 0 && (
        <>
          <p className="kit-sub kit-small">{t('ui:load.silent')}</p>
          <ul>{rest.map((h) => <Hook key={h.id} hook={h} times={null} scale={scale} />)}</ul>
        </>
      )}
      {waited > 0 && <p className="kit-sub kit-small">{t('ui:load.waited-tip')}</p>}
    </section>
  );
}

function Hook({ hook, times, scale }: { hook: HookRow; times: HookTimes | null; scale: Scale }): ReactElement {
  const { t: translate } = useTranslation();
  const t = translate as T;
  const hide = usePrivacyAlias();
  const lateName = t('ui:load.timeout', { n: hook.late, count: hook.late });
  // 도구 이름에도 서버의 이름이 들어 있다(mcp__서버__도구).
  const tools = hide.masked ? hook.tools.filter((name) => !name.startsWith('mcp__')) : hook.tools;
  const head = <><code>{hide.content(hook.name)}</code><span className="when" data-tip={tools.length > TOOLS_SHOWN ? eventName(t, { event: hook.event, tools }) : undefined}>{eventShort(t, { event: hook.event, tools })}</span></>;
  return (
    <Fold className={times ? 'times' : 'late'} line={times === null ? <>{head}<b>{lateName}</b></> : (
      <>
        {head}<span>{times.runs.toLocaleString()}</span><Spread times={times} scale={scale} />
        <b>{spentText(times.median)}</b><span>{spentText(times.p95)}</span><span>{spentText(times.total)}</span>
      </>
    )}>
      {!hide.masked && <code className="whole">{hook.command}</code>}
      {times && hook.late > 0 && <p>{lateName}</p>}
      {times && times.without > 0 && <p>{t('ui:load.without', { time: spentText(times.without) })}</p>}
      {hook.slow.length > 0 && <h3>{t('ui:load.slowest')}</h3>}
      {hook.slow.map((s, i) => <Turn key={`${s.at} ${i}`} to={s}><b>{spentText(s.ms)}</b></Turn>)}
    </Fold>
  );
}

/** 실행마다의 점과, 중앙값에서 느린 5% 까지의 선. */
function Spread({ times: { dots, median, p95 }, scale: { at, ticks } }: { times: HookTimes; scale: Scale }): ReactElement {
  const { t } = useTranslation();
  return (
    <span className="axis" role="img" aria-label={`${t('ui:load.median')} ${spentText(median)}, ${t('ui:load.slow')} ${spentText(p95)}`}>
      {ticks.map((ms) => <s key={ms} style={{ left: `${at(ms)}%` }} />)}
      {dots.map((ms, i) => <i key={i} style={{ left: `${at(ms)}%` }} />)}
      <b style={{ left: `${at(median)}%`, width: `${at(p95) - at(median)}%` }} />
    </span>
  );
}
