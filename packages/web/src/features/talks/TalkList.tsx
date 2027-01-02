/**
 * features/talks/TalkList.tsx — 왼쪽 칸의 줄: 대화, 접은 묶음, 찾은 것
 *
 * 보이는 줄만 그리고, 작은 그림도 보이는 줄만 읽는다. 줄의 높이는 talks.css 의 .talks-row 와 같아야 한다.
 * 호출 흐름: TalksScreen → <TalkRows/>(묶음마다) · <FoundKinds/> · <FoundRows/>.
 */
import { useRef, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { FindKind, FindResponse, FindRow, Talk, TalkSort } from '@spyglass/types';
import { Picture } from '../../components/picture/Picture';
import { miniWeight } from '../../components/picture/values';
import { DRAW_ALL, drawnRows, scrollToRow } from '../../components/pane/pane-window';
import { useView } from '../../components/pane/use-view';
import { useBeforePaint } from '../../hooks/use-before-paint';
import { copyTarget } from '../../lib/copy-target';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { useRowsSlide } from '../../hooks/use-settling';
import { whenName } from '../../lib/when';
import { Lit } from './talk-parts';
import { namesOf } from './talks-rows';
import { FIND_KINDS, foundText } from './talks-words';
import { useMinis } from './use-talks';

export const TALK_ROW = 58;
/** 작은 그림은 이만큼씩 끊어 읽는다. 줄 하나를 넘길 때마다 다시 묻지 않는다. */
const MINI_PAGE = 20;

export function TalkRows({ rows, top, selected, byFull = false, order, stood, came, onSelect }: {
  rows: readonly Talk[]; selected: string | null;
  /** 하루에 많이 쓴 다섯. 작은 그림의 색이 이 차례다(use-day useTopToday). */
  top: readonly string[] | undefined;
  /** 컨텍스트가 많이 찬 순으로 섰나. 그러면 때 대신 찬 몫을 적는다. */
  byFull?: boolean;
  /** rows 가 선 차례. 바뀌면 줄이 제자리를 찾아 미끄러진다. */
  order?: TalkSort;
  /** 화면을 열고 줄을 다시 세운 것이 몇 번째 열었을 때인가. */
  stood?: number;
  /** 다른 화면에서 이 대화를 열었으면 그때마다 다른 값. */
  came?: unknown;
  onSelect: (id: string) => void;
}): ReactElement {
  const { t, i18n } = useTranslation();
  const privacy = usePrivacyAlias();
  const box = useRef<HTMLDivElement>(null);
  const at = rows.findIndex((r) => r.sessionId === selected);
  // 부모의 ref 는 처음 그릴 때 이 effect 보다 늦게 채워진다. 스크롤되는 칸을 여기서 찾는다.
  const scroller = useRef<HTMLElement | null>(null);
  useBeforePaint(() => { scroller.current = box.current?.closest<HTMLElement>('.talks-scroll') ?? null; }, []);

  // 고른 줄이 바뀌었을 때, 그 줄이 처음 나타났을 때, 다른 화면에서 그 대화를 다시 열었을 때만 따라간다. 새 줄이 들어와 밀린 것으로는 움직이지 않는다.
  // 화면을 열면 지난번 차례를 먼저 보이고 곧 다시 세운다. 그때 밀린 것은 따라간다. 그새 사람이 움직였으면 둔다.
  const followed = useRef<{ selected: string | null; came: unknown; stood: number | undefined; scrolled: number } | null>(null);
  useBeforePaint(() => {
    const el = scroller.current;
    if (at < 0) { followed.current = null; return; }
    if (!el || !box.current || el.clientHeight === 0) return;
    const was = followed.current;
    if (was?.selected === selected && (came === undefined || was.came === came) && (was.stood === stood || el.scrollTop !== was.scrolled)) {
      was.stood = stood;
      return;
    }
    const next = scrollToRow(box.current.offsetTop + at * TALK_ROW, el.scrollTop, el.clientHeight, TALK_ROW);
    if (next !== el.scrollTop) el.scrollTop = next;
    followed.current = { selected, came, stood, scrolled: el.scrollTop };
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && focused.matches('[data-list-row]') && el.contains(focused)) {
      box.current.querySelector<HTMLElement>('[aria-current="true"]')?.focus({ preventScroll: true });
    }
  }, [selected, at < 0, stood, came]);

  // 굴린 자리를 맞춘 뒤에 견준다.
  useRowsSlide(box, order ?? '');

  const view = useView(box, scroller, rows.length > DRAW_ALL, TALK_ROW);
  const drawn = drawnRows(rows.length, view.scrolled, view.height, at, TALK_ROW);
  const seen = drawn.length === rows.length || at < 0 ? drawn : drawn.filter((i) => i !== at);
  const from = Math.floor((seen[0] ?? 0) / MINI_PAGE) * MINI_PAGE;
  const to = Math.ceil(((seen.at(-1) ?? -1) + 1) / MINI_PAGE) * MINI_PAGE;
  const minis = useMinis(rows.slice(from, to).map((r) => r.sessionId));
  const most = Math.max(0, ...Object.values(minis).map(miniWeight));

  const names = namesOf(rows);
  const now = Date.now();
  return (
    <div ref={box} className="talks-rows" style={{ height: rows.length * TALK_ROW }}>
      {drawn.map((i) => {
        const r = rows[i];
        const mini = minis[r.sessionId];
        // 나를 기다리거나 계속 실패하는 것만 눈에 띄는 색이다. 대화의 머리(TalkBody Top)와 같은 말을 한다.
        const call = r.waiting !== null && r.waiting.kind !== 'stuck' ? t('ui:today.waiting') : r.live && r.state === 'stuck' ? t('ui:now.fail.why') : null;
        return (
          <button
            key={r.sessionId} type="button" className="talks-row" style={{ top: i * TALK_ROW }}
            data-list-row={r.sessionId} data-slides={r.sessionId} {...copyTarget({ id: r.sessionId }, privacy.masked)}
            aria-current={i === at ? 'true' : undefined} tabIndex={i === at || (at < 0 && i === 0) ? 0 : -1}
            onClick={() => onSelect(r.sessionId)}
          >
            <span className="talks-mini">{mini && <Picture kind="talkMini" data={{ id: r.sessionId, mini, most, at: top?.indexOf(r.sessionId), until: r.at }} label="" />}</span>
            <span className="talks-words">
              <b>{privacy.session(r.aliasNo, names.get(r.sessionId))}</b>
              {byFull && r.full !== null
                ? <small>{Math.round(r.full * 100)}% · {call ? <em>{call}</em> : privacy.project(r.projectAliasNo, r.project)}</small>
                : <small className="talks-tail"><span>{privacy.project(r.projectAliasNo, r.project)}</span><span> · {call ? <em>{call}</em> : r.live && r.state !== 'waiting' ? t('ui:talks.running.why') : whenName(r.at, now, i18n.language, 'short')}</span></small>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** 찾은 것의 종류. code 가 null 이면 코드로는 찾지 않았다. */
export function FoundKinds({ found, code, kind, onKind }: { found: FindResponse | null; code: number | null; kind: FindKind | 'code'; onKind: (kind: FindKind | 'code') => void }): ReactElement | null {
  const { t } = useTranslation();
  const none = !code && FIND_KINDS.every((k) => !found?.kinds[k]);
  if (none) return null;
  return (
    <div className="talks-kinds kit-num">
      {code !== null && <button type="button" aria-pressed={kind === 'code'} onClick={() => onKind('code')}>{t('ui:code.kind')} {code.toLocaleString()}</button>}
      {found && FIND_KINDS.map((k) => <button key={k} type="button" aria-pressed={k === kind} onClick={() => onKind(k)}>{t(`ui:talks.found.kind.${k}`)} {found.kinds[k].toLocaleString()}</button>)}
    </div>
  );
}

export function FoundRows({ found, words, selected, onSelect, onProject }: {
  found: FindResponse; words: readonly string[]; selected: string | null;
  onSelect: (row: FindRow) => void; onProject: (name: string) => void;
}): ReactElement {
  const { t, i18n } = useTranslation();
  const now = Date.now();
  return (
    <>
      {found.project !== null && (
        <button type="button" className="talks-found" onClick={() => onProject(found.project!)}>{found.project}<small>{t('ui:talks.project.button')}</small></button>
      )}
      {found.rows.map((r) => (
        <button
          key={r.id} type="button" className="talks-found" data-list-row={r.id} {...copyTarget(r.kind === 'file' ? { path: r.path } : { id: r.sessionId }, false)}
          aria-current={r.id === selected ? 'true' : undefined} onClick={() => onSelect(r)}
        >
          <span><Lit text={foundText(r)} words={words} /></span>
          <small className="talks-tail"><span>{(r.name ?? t('ui:talks.file.no-ask')).replace(/\s+/g, ' ')}</span><span> · {whenName(r.at, now, i18n.language, 'short')}</span></small>
        </button>
      ))}
    </>
  );
}
