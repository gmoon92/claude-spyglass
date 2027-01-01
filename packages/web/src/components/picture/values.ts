/**
 * components/picture/values.ts — 서버가 준 값을 테마가 받는 모양으로 바꾼다.
 *
 * 대화 이름과 표시의 글은 캔버스에 그려지면 CSS 로 가릴 수 없다. 그래서 테마에 주기 전에 여기서 가린다.
 */
import type { AgainPath, DayPicture, PictureMark, PictureScale, TalkMini, TalkShape } from '@spyglass/types';
import type { QuotaInput } from '../../features/topbar/quota-view';
import type { PrivacyAlias } from '../../lib/privacy-alias';
import { wallWords } from '../../lib/wall-words';
import { aliveOf, justOf, withDone } from './alive';
import type { PictureKind, ThemeMark, ThemeMini, ThemeScale, ThemeValues } from '../../themes/types';
import { usedName, type T } from './words';

/** 화면이 주는 값. day 와 talk 는 조회한 그대로다. */
export interface PictureData {
  day: DayPicture;
  talk: TalkShape;
  /** most 는 같은 목록의 대화마다 miniWeight 를 내어 가장 큰 것. at 은 그림의 대화 색에서 몇째인가(0부터). 색이 없으면 -1 이거나 주지 않는다. */
  /** at: 많이 쓴 다섯 가운데 몇째인가(0부터). until: 대화의 마지막 때. 한 칸에 요청이 여럿이면 칸의 시작보다 늦다. */
  talkMini: { id: string; mini: TalkMini; most: number; at?: number; until?: number };
  path: AgainPath;
}

export interface Say {
  now: number;
  /** 가리기가 켜져 있으면 가린 글을 준다. */
  alias: Pick<PrivacyAlias, 'input' | 'session'>;
  /** 사람이 한 말이 없는 대화의 이름. */
  noName: string;
  /** 눈금 하나가 무엇인가. */
  word: { hour: string; day: string; turn: string; turns: string };
  /** 한도. 못 읽었으면 null. */
  quota: QuotaInput | null;
  /** 기록이 끊겼나. 그러면 움직이지 않고 날씨도 없다 — 막힌 것이 없다고 말할 근거가 없다. */
  cut: boolean;
  /** 되감은 시각과 그때까지 쓴 양. 지금이면 null. 값은 이미 그 시각까지로 잘려 온다. */
  rewind: { until: number; used: number } | null;
  t: T;
}

export const miniWeight = ({ cells }: TalkMini): number => cells.reduce((sum, c) => sum + c.weight, 0);

const scaleOf = (scale: PictureScale | null, word?: string): ThemeScale => ({ max: 1, ticks: [], ...scale, word, format: usedName });
const marksOf = (marks: PictureMark[], { alias, t }: Say) => marks.map((m): ThemeMark => (m.kind === 'clear'
  ? { kind: m.kind, id: m.id, at: m.at, name: m.problem === 'said' ? alias.input(m.name ?? '') : wallWords(t, m.explain, m.tool).name }
  : { ...m, text: m.text ? alias.input(m.text) : '' }));

/** 고친 것이 있으면 고침, 명령만 돌렸으면 명령, 그 밖의 도구는 읽음. */
function didOf({ edits, tools }: TalkMini): ThemeMini['did'] {
  if (edits > 0) return 'edit';
  if (tools.Bash > 0) return 'run';
  return Object.keys(tools).length > 0 ? 'read' : 'answer';
}

const hourOf = (at: number): number => { const d = new Date(at); return d.getHours() + d.getMinutes() / 60; };

/** 그릴 것이 없으면 null. */
const VALUES: { [K in PictureKind]: (data: PictureData[K], say: Say) => ThemeValues[K] | null } = {
  day(d, say) {
    const base = {
      now: say.now, typical: d.typical, scale: scaleOf(d.scale, d.range === 'day' ? say.word.hour : say.word.day), marks: marksOf(d.marks, say),
      talks: d.talks.map((id) => ({ id, name: say.alias.session(d.alias_no[id], d.names[id]) || say.noName })),
    };
    if (d.range !== 'day') return { ...base, view: d.range, days: d.days };
    const alive = say.cut ? undefined : d.alive;
    const at = say.rewind?.until ?? Math.max(say.now, d.to); // 그림의 시각은 분마다 바뀌고 값은 그 사이에도 온다
    const moving = { hours: withDone(d.hours, alive, at), ...aliveOf(alive, { at, quota: say.rewind ? null : say.quota, t: say.t }), ...(alive && { just: say.rewind ? [] : justOf(d.hours, d.marks, alive, at) }) };
    // 되감은 동안에는 받은 때에 서 있어 시각 줄이 밀리지 않는다.
    return { ...base, view: 'day', ...moving, ...(say.rewind && { ...say.rewind, now: d.to }) };
  },
  talk: (d, say) => ({ cells: d.cells, one: d.one, ended: !d.live, scale: scaleOf(d.scale, d.cells.some((c) => c.turns > 1) ? say.word.turns : say.word.turn), marks: marksOf(d.marks, say) }),
  talkMini({ id, mini, most, at = -1, until }) {
    const last = mini.cells.at(-1);
    return last ? { id, cells: mini.cells, hour: hourOf(until ?? last.at), size: most > 0 ? miniWeight(mini) / most : 0, did: didOf(mini), ...(at >= 0 && at < 5 && { tint: `t${at + 1}` }) } : null;
  },
  // 「또」의 줄에는 내 말과 오류의 글이 함께 온다. 그림에는 그릴 값만 준다.
  path: ({ id, kind, hits, door, goal, ahead, top, stopped }) => ({ id, kind, hits, door, goal, ahead, top, stopped }),
};

export const themeValues = <K extends PictureKind>(kind: K, data: PictureData[K], say: Say): ThemeValues[K] | null => VALUES[kind](data, say);
