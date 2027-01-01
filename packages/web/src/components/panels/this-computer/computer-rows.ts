/** components/panels/this-computer/computer-rows.ts — 이 컴퓨터의 값을 그릴 모양으로(순수). */
import type { ComputerTalk, ComputerTalkState, ThisComputer } from '@spyglass/types';
import { getLocale } from '../../../lib/i18n-utils';

const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
const LONG_REST_MS = 3 * HOUR_MS;

export type Group = 'waiting' | 'working' | 'idle';
/** 상태를 모르는 대화는 쉬는 것과 함께 둔다. 일하거나 기다린다고 말할 근거가 없다. */
const groupOf = (t: ComputerTalk): Group => t.state ?? 'idle';
export const GROUP_KEYS: Record<Group, string> = { waiting: 'ui:mac.waiting', working: 'ui:mac.working', idle: 'ui:mac.resting' };

export const talksIn = (talks: readonly ComputerTalk[], group: Group): ComputerTalk[] => talks.filter((t) => groupOf(t) === group);

/** 수가 있는 묶음만. */
export function counts(talks: readonly ComputerTalk[], order: readonly Group[]): Array<{ group: Group; n: number }> {
  return order.map((group) => ({ group, n: talksIn(talks, group).length })).filter(({ n }) => n > 0);
}

/** 이름을 모르는 대화는 줄마다 세워도 가릴 수가 없어 한 줄로 모은다. */
export const splitByName = (talks: readonly ComputerTalk[]): { named: ComputerTalk[]; unnamed: ComputerTalk[] } =>
  ({ named: talks.filter((t) => t.name !== null), unnamed: talks.filter((t) => t.name === null) });

/** 잰 것만 더한다. 하나도 못 쟀으면 0 이 아니라 null 이다. */
export function sumOf(talks: readonly ComputerTalk[], of: 'cpu' | 'memory'): number | null {
  const known = talks.flatMap((t) => t[of] ?? []);
  return known.length > 0 ? known.reduce((sum, n) => sum + n, 0) : null;
}

/** 세 시간 넘게 쉬면서 메모리를 쥔 대화. */
export function longResting({ talks, asOf }: ThisComputer): { talks: ComputerTalk[]; memory: number } {
  const held = talks.filter((t) => t.state === 'idle' && t.memory !== null && t.since !== null && asOf - t.since >= LONG_REST_MS);
  return { talks: held, memory: held.reduce((sum, t) => sum + (t.memory ?? 0), 0) };
}

/** 지난 한 시간에서의 자리(0~100). 오른쪽 끝이 지금이다. */
const placeOf = (at: number, asOf: number): number => Math.max(0, Math.min(100, 100 - ((asOf - at) / HOUR_MS) * 100));

export interface Strip { state: ComputerTalkState; from: number; to: number; minutes: number }

/** 1분마다의 상태를 이어진 것끼리 묶는다. 재지 않은 때는 비운다. */
export function stripsOf({ path }: ComputerTalk, { hour, asOf }: ThisComputer): Strip[] {
  const strips: Array<{ state: ComputerTalkState; start: number; end: number }> = [];
  hour.forEach(({ at }, i) => {
    const state = path[i];
    if (!state) return;
    const last = strips.at(-1);
    if (last?.state === state && last.end === at) last.end = at + MINUTE_MS;
    else strips.push({ state, start: at, end: at + MINUTE_MS });
  });
  return strips.map(({ state, start, end }) => ({ state, from: placeOf(start, asOf), to: placeOf(Math.min(end, asOf), asOf), minutes: Math.round((end - start) / MINUTE_MS) }));
}

/** 이보다 적게 쟀으면 오른쪽 끝의 조각이라 그림으로 읽히지 않는다. */
const LEAST_MINUTES = 3;
export const isDrawn = ({ hour }: ThisComputer): boolean => hour.length >= LEAST_MINUTES;

/** 그림이 시작되기 전의 빈 자리(0~100). */
export const blankBefore = (value: ThisComputer): number => (isDrawn(value) ? placeOf(value.hour[0].at, value.asOf) : 100);

export interface HourShape {
  /** 그림 꼭대기의 값. 바쁜 때에도 잘리지 않는다. */
  top: number;
  /** 이어서 잰 구간마다 하나. 좌표는 0~100 이다. */
  runs: Array<{ claude: string | null; edge: string | null; all: string }>;
}

/** @param least 꼭대기의 가장 낮은 값 */
export function hourShape({ hour, asOf }: ThisComputer, least: number): HourShape {
  const top = Math.max(least, ...hour.map((m) => m.all));
  const spans: Array<typeof hour> = [];
  for (const m of hour) {
    const last = spans.at(-1);
    if (last && last.at(-1)!.at + MINUTE_MS === m.at) last.push(m); else spans.push([m]);
  }
  const line = (points: Array<[number, number]>): string => points.map(([x, v], i) => `${i ? 'L' : 'M'}${x.toFixed(2)} ${(100 - (v / top) * 100).toFixed(2)}`).join('');
  const under = (path: string, [from, to]: [number, number]): string => `${path}L${to.toFixed(2)} 100L${from.toFixed(2)} 100Z`;
  return {
    top,
    runs: spans.map((span) => {
      // 1분의 값은 그 1분의 끝까지 이어진다. 막 켠 때에도 한 칸이 보인다.
      const ended = [...span, { ...span.at(-1)!, at: Math.min(span.at(-1)!.at + MINUTE_MS, asOf) }];
      const ends: [number, number] = [placeOf(span[0].at, asOf), placeOf(ended.at(-1)!.at, asOf)];
      const edge = span.every((m) => m.claude !== null) ? line(ended.map((m) => [placeOf(m.at, asOf), m.claude!])) : null;
      return { edge, claude: edge && under(edge, ends), all: under(line(ended.map((m) => [placeOf(m.at, asOf), m.all])), ends) };
    }),
  };
}

/** 지난 한 시간을 다 재지 못했나. 앱을 켠 지 얼마 안 됐거나 패널을 닫아 두었을 때다. */
export const isPartHour = ({ hour, asOf }: ThisComputer): boolean => hour.length === 0 || asOf - hour[0].at < HOUR_MS - 2 * MINUTE_MS;

const unit = (n: number, name: string, digits = 0): string =>
  new Intl.NumberFormat(getLocale(), { style: 'unit', unit: name, unitDisplay: 'short', maximumFractionDigits: digits }).format(n);

export const sizeName = (bytes: number): string => (bytes >= 1e9 ? unit(bytes / 1e9, 'gigabyte', 1) : unit(Math.max(1, Math.round(bytes / 1e6)), 'megabyte'));

/** 「9분」, 「2시간」. 1분이 안 돼도 1분이다. */
export function lastedName(ms: number): string {
  const minutes = Math.max(1, Math.floor(ms / MINUTE_MS));
  const [n, name] = minutes < 60 ? [minutes, 'minute'] : minutes < 1440 ? [Math.floor(minutes / 60), 'hour'] : [Math.floor(minutes / 1440), 'day'];
  return new Intl.NumberFormat(getLocale(), { style: 'unit', unit: name, unitDisplay: 'long' }).format(n);
}
