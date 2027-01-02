/**
 * features/talks/SiftedTurns.tsx — 도구로 거르고 남은 요청의 목록
 *
 * 한 줄이 그림의 밝은 칸 하나다. 몇 번째 요청인지가 적혀 있어 그 사이에 몇 개가 접혔는지 보인다.
 * 큰 대화는 그림이 요청을 묶어 그리므로 줄도 묶음이고, 묶음을 열면 그 안에서 남은 요청만 선다(SiftedCell).
 * 글과 파일 이름은 늦게 와도 줄의 높이가 그대로다.
 * 호출 흐름: TalkBody → <SiftedTurns/> · <SiftedCell/>.
 */
import { useRef, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { TalkAsk, TalkCell, TalkToolTurn } from '@spyglass/types';
import type { Sift } from '../../components/panels/talk-sift';
import { clockName, dayName, usedName } from '../../components/picture/words';
import { useRowsSlide } from '../../hooks/use-settling';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { viewKey } from '../../stores/view-store';
import { readAsks, readToolTurns } from './talks-api';
import { daysAgo } from './talks-words';
import { stepName } from './TalkTurnView';
import { useRead } from './use-talks';

const BLANK = '\u00a0';

/** 칸마다 남은 요청의 수. 그림보다 새로 온 요청은 마지막 칸의 것이다. */
export function countIn(turns: readonly number[], starts: readonly number[]): number[] {
  const out = starts.map(() => 0);
  let i = 0;
  for (const place of turns) {
    while (i + 1 < starts.length && starts[i + 1] <= place) i++;
    out[i]++;
  }
  return out;
}

/** 그 사이의 요청 가운데 남은 것. sift 가 null 이면 읽지 않는다. */
export const useToolTurns = (id: string, sift: Sift | null, from: number, to: number, again: string): readonly TalkToolTurn[] | undefined => {
  const keys = sift?.tools.map((tool) => tool.key) ?? [];
  return useRead(sift && viewKey('talk-tool-turns', id, keys.join('\n'), from, to), readToolTurns(id, keys, from, to), again)?.rows;
};

/** 줄에 적을 내 글. 아직 못 읽었으면 빈칸이고, 내가 보낸 것이 아니면 그렇게 적는다. */
function useAskText(id: string, again: string): { asks: readonly TalkAsk[] | undefined; textOf: (turnId: string) => string } {
  const { t } = useTranslation();
  const privacy = usePrivacyAlias();
  const asks = useRead(viewKey('talk-asks', id), readAsks(id), again)?.rows;
  const byTurn = new Map(asks?.map((a) => [a.turnId, a.text]));
  return { asks, textOf: (turnId) => (asks === undefined ? BLANK : byTurn.has(turnId) ? privacy.input(byTurn.get(turnId)!) : t('ui:talks.turn.auto')) };
}

function Row({ turnId, when, name, below, end, onPick }: { turnId: string; when: string; name: string; below: string; end?: string; onPick: () => void }): ReactElement {
  return (
    <button type="button" data-slides={turnId} onClick={onPick}>
      <small className="kit-sub kit-num">{when}</small>
      <span><span>{name}</span><small className="kit-sub">{below || BLANK}</small></span>
      {end !== undefined && <small className="kit-sub kit-num">{end}</small>}
    </button>
  );
}

export function SiftedTurns({ id, sift, cells, starts, again, openCell, onAll }: {
  id: string; sift: Sift; cells: readonly TalkCell[]; starts: readonly number[]; again: string; openCell: (i: number) => void; onAll: () => void;
}): ReactElement {
  const { t } = useTranslation();
  const privacy = usePrivacyAlias();
  const list = useRef<HTMLDivElement>(null);
  useRowsSlide(list, sift.tools.map((tool) => tool.key).join('\n'));
  const grouped = cells.some((c) => c.turns > 1);
  const { asks, textOf } = useAskText(id, again);
  const rows = new Map(useToolTurns(id, grouped ? null : sift, 1, sift.of, again)?.map((r) => [r.place, r]));
  const count = countIn(sift.turns, starts);
  const left = cells.flatMap((_, i) => (count[i] > 0 ? [i] : []));
  // 하루를 넘긴 대화는 시각만으로 어느 날인지 모른다.
  const acrossDays = grouped && daysAgo(cells[0].at, cells.at(-1)!.at) !== 0;
  const firstAsk = (i: number): string => {
    const own = asks?.findLast((a) => a.at >= cells[i].at && a.at < (cells[i + 1]?.at ?? Infinity));
    return own ? privacy.input(own.text) : '';
  };
  return (
    <>
      <div className="talks-nav">
        <h2 className="kit-num">{t('ui:talks.sift.title', { tool: sift.name, of: sift.of.toLocaleString(), n: sift.turns.length.toLocaleString() })}</h2>
        <span><button type="button" className="kit-btn text" onClick={onAll}>{t('ui:talks.sift.all')}</button></span>
      </div>
      {grouped && <p className="talks-why kit-sub kit-small kit-num">{t('ui:talks.sift.groups', { of: cells.length, n: left.length })}</p>}
      <div className="talks-asks talks-sifted" ref={list} data-days={acrossDays || undefined}>
        {left.map((i) => {
          const { at, turnId, turns, weight } = cells[i];
          const nth = t('ui:talks.nth', { n: starts[i] });
          const [name, below] = turns > 1 ? [t('ui:talks.sift.title', { tool: sift.name, of: turns, n: count[i] }), firstAsk(i)]
            : [textOf(turnId), grouped ? nth : rows.get(starts[i])?.did.map((d) => stepName(privacy, d)).join(', ') ?? ''];
          return <Row key={turnId} turnId={turnId} when={acrossDays ? `${dayName(at)} ${clockName(at)}` : grouped ? clockName(at) : nth} name={name} below={below} end={usedName(weight)} onPick={() => openCell(i)} />;
        })}
      </div>
    </>
  );
}

/** 묶음 하나에서 남은 요청. */
export function SiftedCell({ id, rows, again, onPick }: { id: string; rows: readonly TalkToolTurn[] | undefined; again: string; onPick: (turn: string) => void }): ReactElement {
  const { t } = useTranslation();
  const privacy = usePrivacyAlias();
  const { textOf } = useAskText(id, again);
  return (
    <div className="talks-asks talks-sifted">
      {rows?.map((r) => <Row key={r.turnId} turnId={r.turnId} when={t('ui:talks.nth', { n: r.place })} name={textOf(r.turnId)} below={r.did.map((d) => stepName(privacy, d)).join(', ')} end={clockName(r.at)} onPick={() => onPick(r.turnId)} />)}
    </div>
  );
}
