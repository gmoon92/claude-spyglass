/**
 * features/today/AskLead.tsx — 나를 기다리는 일. 가장 오래된 것이 크게, 나머지는 한 줄씩
 *
 * 여기서 답하거나 허락하지 않는다. 기다리는 대화는 제 창에서 살아 있어 이어 여는 명령도 권하지 않는다 —
 * 다시 열면 같은 대화가 둘이 되고 물음에는 답이 가지 않는다.
 */
import { useEffect, type ReactElement, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { NowWaiting } from '@spyglass/types';
import { Icon } from '../../components/kit/Icon';
import { useNow } from '../../components/picture/surroundings';
import { clockName, dayName } from '../../components/picture/words';
import { getLocale } from '../../lib/i18n-utils';
import { usePrivacyAlias, type PrivacyAlias } from '../../lib/privacy-alias';
import { useTalkApp } from '../../lib/talk-app';
import { useMedia } from '../../lib/use-media';
import { putAway } from '../now/now-api';
import { useNowStore } from '../now/now-store';
import { stuckHead } from '../now/stuck-head';
import { RestList, RestRow } from './detail/RestList';

const FILE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
/** 모두 다섯을 넘으면 오래된 셋만 보이고 나머지는 수로 적는다. */
const ALL_MAX = 5;
const SHOWN = 3;
/** 이보다 낮은 창에서는 하나만 보이고 나머지는 수로 적는다. 글이 길면 그림의 산이 납작해진다. */
const LOW = '(max-height: 679px)';

type T = (key: string, vars?: Record<string, unknown>) => string;

/** 물은 말과, 그 밑에 그대로 보일 명령이나 오류. */
function askWords(t: T, { masked, content }: PrivacyAlias, w: NowWaiting): { head: string; code: string | null } {
  const code = w.text === null ? null : content(w.text);
  if (w.kind === 'question') return { head: masked || !w.text ? t('ui:now.pick.head') : w.text, code: null };
  if (w.kind === 'permission') {
    return { head: t(w.tool === 'Bash' ? 'ui:now.ask.head-command' : w.tool && FILE_TOOLS.has(w.tool) ? 'ui:now.ask.head-file' : 'ui:now.ask.head-other'), code };
  }
  return { head: t(stuckHead(w)), code };
}

/** 「9분」, 「2시간」. 1분이 안 돼도 1분이다. */
function lasted(ms: number): string {
  const minutes = Math.max(1, Math.floor(ms / 60_000));
  const [n, unit] = minutes < 60 ? [minutes, 'minute'] : minutes < 1440 ? [Math.floor(minutes / 60), 'hour'] : [Math.floor(minutes / 1440), 'day'];
  return new Intl.NumberFormat(getLocale(), { style: 'unit', unit, unitDisplay: 'long' }).format(n);
}

/** 한 줄씩 보일 것과 수로만 적을 나머지. 크게 서는 첫째는 뺀다. */
function useParts([, ...others]: NowWaiting[]): { lines: NowWaiting[]; rest: NowWaiting[] } {
  const low = useMedia(LOW);
  const lines = low ? [] : others.length >= ALL_MAX ? others.slice(0, SHOWN - 1) : others;
  return { lines, rest: others.slice(lines.length) };
}

/** 「입력 필요 n개 더」. 오류로 멈춘 것이 섞였으면 「n개 더」. */
const moreName = (t: T, rest: NowWaiting[]): string =>
  t(rest.some((w) => w.kind === 'stuck') ? 'ui:menubar.more' : 'ui:today.more-waiting', { n: rest.length, count: rest.length });

interface AskLeadProps {
  asks: NowWaiting[];
  /** 서버가 멈췄으면 그때. 그 뒤로는 답이 왔는지 알 수 없어 기다린 시간을 더 세지 않는다. */
  stopped?: number | null;
  onRead: (ask: NowWaiting) => void;
  /** 수로만 적은 나머지를 연다. */
  onMore: () => void;
}

export function AskLead({ asks, stopped = null, onRead, onMore }: AskLeadProps): ReactElement {
  const { t } = useTranslation();
  const alias = usePrivacyAlias();
  const ticking = useNow(true);
  const now = stopped ?? ticking;
  const [ask] = asks;
  const { lines, rest } = useParts(asks);
  const app = useTalkApp(ask);
  const { head, code } = askWords(t, alias, ask);
  const folder = alias.masked ? null : ask.folder ?? ask.project;
  const nameOf = (w: NowWaiting): string => alias.input(w.name ?? t('ui:talks.file.no-ask'));
  const waited = (w: NowWaiting): string => t('ui:today.waited', { time: lasted(now - w.at) });
  return (
    <>
      <p className="today-who"><em><Icon name="wait" />{t(ask.kind === 'stuck' ? 'ui:now.fail.why' : 'ui:today.waiting')}</em><span>{nameOf(ask)}</span><b>{waited(ask)}</b></p>
      <h1>{head}</h1>
      {code && <code>{code}</code>}
      <div className="today-go">
        {app.name
          ? <button type="button" className="today-main" onClick={app.open}><Icon name="shell" />{t('ui:menubar.open-app', { app: app.name })}</button>
          : <button type="button" className="today-main" onClick={() => onRead(ask)}>{t('ui:menubar.open-talk')}</button>}
        <small>{ask.kind === 'stuck' ? t('ui:now.fail.todo') : folder ? t('ui:menubar.where', { folder }) : t('ui:menubar.where-hidden')}</small>
        {ask.kind === 'stuck' && <button type="button" className="today-quiet" onClick={() => dismiss(ask)}>{t('ui:now.away')}</button>}
      </div>
      {asks.length > 1 && (
        <ul className="today-asks">
          {lines.map((w) => (
            <li key={w.key}><button type="button" onClick={() => onRead(w)}><span>{askWords(t, alias, w).head}</span><small><span>{nameOf(w)}</span><b>{` · ${waited(w)}`}</b></small></button></li>
          ))}
          {rest.length > 0 && <li><button type="button" onClick={onMore}><small>{moreName(t, rest)}</small></button></li>}
        </ul>
      )}
    </>
  );
}

/** 수로만 적은 나머지의 목록(/today?asks=1). 「기타」의 상세와 같은 자리, 같은 모양이다. */
export function AskRest({ asks, stopped, onShut, onGone, onRead }: Omit<CutLeadProps, 'place' | 'onFix' | 'asking' | 'onMore'> & { onShut: () => void; onGone: () => void }): ReactElement | null {
  const { t } = useTranslation();
  const alias = usePrivacyAlias();
  const ticking = useNow(true);
  const { rest } = useParts(asks);
  // 모두 답했거나 창이 커져 그림 위에 다 섰으면 남은 것이 없다.
  const gone = useNowStore((s) => s.data !== null) && rest.length === 0;
  useEffect(() => { if (gone) onGone(); }, [gone]); // eslint-disable-line react-hooks/exhaustive-deps
  if (rest.length === 0) return null;
  return (
    <RestList title={moreName(t, rest)} onShut={onShut}>
      <div className="detail-asks">
        {rest.map((w) => {
          const { head, code } = askWords(t, alias, w);
          return (
            <RestRow
              key={w.key} tint="var(--call)" name={alias.input(w.name ?? t('ui:talks.file.no-ask'))} under={code ? `${head} · ${code}` : head}
              end={t('ui:today.waited', { time: lasted((stopped ?? ticking) - w.at) })} onOpen={() => onRead(w)}
            />
          );
        })}
      </div>
    </RestList>
  );
}

/** 오늘이면 시각만, 아니면 날까지. */
const momentOf = (at: number): string => (new Date(at).toDateString() === new Date().toDateString() ? clockName(at) : `${dayName(at)} ${clockName(at)}`);

interface CutLeadProps {
  place: RefObject<HTMLDivElement>;
  asks: NowWaiting[];
  /** 서버가 멈췄으면 그때. 서버는 도는데 기록만 들어오지 않으면 null. */
  stopped: number | null;
  onFix: () => void;
  /** 눌러서 서버의 답을 기다리는 중인가. */
  asking: boolean;
  onRead: (ask: NowWaiting) => void;
  onMore: () => void;
}

/** 기록이 끊겼거나 서버가 멈췄을 때의 큰 자리. 기다리던 물음은 그 밑에 그대로 선다. 오늘의 양은 멈춘 때까지의 것이라 적지 않는다. */
export function CutLead({ place, asks, stopped, onFix, asking, onRead, onMore }: CutLeadProps): ReactElement {
  const { t } = useTranslation();
  const head = stopped === null ? t('ui:now.cut.head') : t('ui:menubar.stopped', { at: momentOf(stopped) });
  if (asks.length === 0) {
    return (
      <div className="today-lead" ref={place}>
        <h1>{head}</h1>
        <div className="today-go"><button type="button" className="today-main" disabled={asking} onClick={onFix}>{t('ui:now.cut.button')}</button></div>
      </div>
    );
  }
  return (
    <div className="today-lead" data-ask ref={place}>
      <p className="today-cut">{head}<button type="button" disabled={asking} onClick={onFix}>{t('ui:now.cut.button')}</button></p>
      <AskLead asks={asks} stopped={stopped} onRead={onRead} onMore={onMore} />
    </div>
  );
}

/** 막힌 것은 답할 창이 없어, 두기로 하면 치울 수 있어야 큰 자리가 돌아온다. 새 기록이 생기면 다시 나온다. */
function dismiss({ kind, key, at }: NowWaiting): void {
  const { away, refresh } = useNowStore.getState();
  useNowStore.setState({ away: { ...away, [key]: at } });
  void putAway(kind, key, at).then((done) => {
    if (!done) useNowStore.setState((s) => ({ away: Object.fromEntries(Object.entries(s.away).filter(([k]) => k !== key)) }));
    refresh();
  });
}
