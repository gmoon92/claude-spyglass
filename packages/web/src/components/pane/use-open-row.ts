/**
 * components/pane/use-open-row.ts — 펼친 줄을 보이게 하고, 줄이 늘어도 읽던 자리를 지킨다
 *
 *  - 처음 펼치면 그 줄을 보이는 자리로 데려온다. 펼친 글이 늦게 오면 그때 한 번 더 내려 글까지 보인다.
 *  - 새 줄이 위에 붙거나 위의 펼친 글이 길어지면 그만큼 스크롤을 옮긴다. 맨 위를 보고 있으면 옮기지 않아 새 줄이 보인다.
 *
 * 자리는 줄의 높이가 같다는 것으로 셈한다. 호출 흐름: PaneRows → useOpenRow(…).
 */
import { useRef, useState, type RefObject } from 'react';
import { useBeforePaint } from '../../hooks/use-before-paint';
import { isReading } from '../../lib/reading-place';
import { LINE_HEIGHT, scrollToRow } from './pane-window';

/** 펼친 줄을 데려올 때 위아래에 남기는 틈. */
const GAP = 24;

interface Row { id: string; open?: boolean; lines?: readonly string[] }
interface Before { first: string | undefined; count: number; openId: string | null; at: number; extra: number }

/** at: 펼친 줄의 차례(없으면 -1). extra: 펼친 줄이 닫힌 줄보다 긴 만큼. */
export function useOpenRow(rows: readonly Row[], box: RefObject<HTMLElement>, scroller: RefObject<HTMLElement>, openRow: RefObject<HTMLElement>): { at: number; extra: number } {
  const [openHeight, setOpenHeight] = useState(LINE_HEIGHT);
  const at = rows.findIndex((x) => x.open);
  const extra = at < 0 ? 0 : openHeight - LINE_HEIGHT;
  const openId = at < 0 ? null : rows[at].id;

  useBeforePaint(() => {
    const tall = openRow.current?.offsetHeight ?? 0;
    if (tall > 0 && tall !== openHeight) setOpenHeight(tall);
  });

  const before = useRef<Before | null>(null);
  useBeforePaint(() => {
    const was = before.current;
    before.current = { first: rows[0]?.id, count: rows.length, openId, at, extra };
    const el = scroller.current;
    if (!was || was.openId !== openId || !el || !box.current || !isReading(el.scrollTop)) return;
    // 위에 붙기만 했을 때만 옮긴다. 차례가 바뀐 목록에서 줄 하나를 따라가면 엉뚱한 곳으로 간다.
    const added = rows.findIndex((x) => x.id === was.first);
    if (added < 0 || rows.length - was.count !== added) return;
    const passedOpen = was.at >= 0 && el.scrollTop - box.current.offsetTop >= (was.at + 1) * LINE_HEIGHT + was.extra;
    const moved = added * LINE_HEIGHT + (passedOpen ? extra - was.extra : 0);
    if (moved !== 0) el.scrollTop += moved;
  });

  const followed = useRef<string | null>(null);
  useBeforePaint(() => {
    if (followed.current === openId) return;
    if (openId === null) { followed.current = null; return; }
    const el = scroller.current;
    if (!el || !box.current || el.clientHeight === 0) return;
    followed.current = openId;
    const top = box.current.offsetTop + at * LINE_HEIGHT;
    // 펼친 줄이 이미 보이면 그대로, 아니면 위쪽에 놓는다. 글은 아래로 펼쳐진다.
    if (scrollToRow(top, el.scrollTop, el.clientHeight, LINE_HEIGHT) !== el.scrollTop) el.scrollTop = Math.max(0, top - GAP);
  }, [openId]);

  const showed = useRef<string | null>(null);
  useBeforePaint(() => {
    if (openId === null) { showed.current = null; return; }
    const el = scroller.current;
    const tall = openRow.current?.offsetHeight ?? 0;
    // 높이를 막 쟀을 때는 목록이 아직 짧아 끝까지 내려가지 못한다. 곧 다시 그려진다.
    if (showed.current === openId || !rows[at].lines?.length || !el || !box.current || tall === 0 || tall !== openHeight) return;
    showed.current = openId;
    const top = box.current.offsetTop + at * LINE_HEIGHT;
    // 기다리는 동안 다른 곳으로 옮겨 갔으면 데려오지 않는다.
    if (scrollToRow(top, el.scrollTop, el.clientHeight, LINE_HEIGHT) !== el.scrollTop) return;
    // 줄의 이름이 위로 밀려나지 않는 만큼만 내린다.
    el.scrollTop = Math.max(el.scrollTop, Math.min(top - GAP, top + tall + GAP - el.clientHeight));
  });

  return { at, extra };
}
