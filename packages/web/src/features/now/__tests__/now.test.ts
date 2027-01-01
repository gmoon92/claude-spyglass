/** now.test.ts — 답이 온 대화의 차례, 볼 기록이 없는 까닭, 「몇 분 전」. 값은 모두 지어낸 것이다. */
import { describe, expect, it } from 'vitest';
import type { NowFinished, NowLeft, NowResponse, NowWaiting } from '@spyglass/types';
import { hasNoRecordsYet, parseStatus } from '../../../lib/status-api';
import { foldRows, needInput } from '../now-rows';
import { whenName } from '../../../components/picture/words';
import { leftSays } from '../now-words';
import { blankOf } from '../use-now-feed';

const NOW = Date.now();
const MINUTE = 60_000;
const place = (id: string, at = 6): Pick<NowWaiting, 'sessionId' | 'project' | 'projectAliasNo' | 'at'> => ({ sessionId: id, project: 'shop', projectAliasNo: 7, at: NOW - at * MINUTE });
const waiting = (id: string, over: Partial<NowWaiting> = {}): NowWaiting => ({
  key: `permission:${id}`, ...place(id), name: `이름 ${id}`, kind: 'permission', turnId: 't1', folder: 'shop-web', ask: '옛 검색은 이제 필요 없어',
  tool: 'Bash', text: 'rm src/old-search.ts', cause: null, tries: [], questions: [], count: 1, ...over,
});
const finished = (id: string, over: Partial<NowFinished> = {}): NowFinished => ({ key: `finished:${id}`, ...place(id, 30), name: `이름 ${id}`, turnId: 't9', answer: '사진 이름을 날짜로 바꿨습니다', files: 2, ...over });
const left = (id: string, over: Partial<NowLeft> = {}): NowLeft => ({ key: `todo:${id}`, ...place(id, 180), name: `이름 ${id}`, kind: 'todo', left: 2, total: 5, items: ['일본어', '중국어'], until: null, ...over });
const answer = (w: NowWaiting[], over: Partial<NowResponse> = {}): NowResponse => ({ asOf: NOW, waiting: w, finished: { rows: [], more: 0, workers: 0 }, running: [], settling: [], ...over });

it('카드는 한 대화에 하나이고, 나를 기다리는 대화는 넣지 않는다', () => {
  const data = answer([waiting('a')], { finished: { rows: [finished('a'), finished('d'), finished('e')], more: 0, workers: 0 } });
  const rows = foldRows(data, [left('e'), left('e', { key: 'question:e', kind: 'question' }), left('f')], {});
  expect(rows.map((r) => `${r.sessionId}:${r.kind}`)).toEqual(['d:finished', 'e:todo', 'f:todo']);
});

it('「입력 필요」의 수에는 오류로 멈춘 대화와 치운 것이 들지 않는다', () => {
  const list = [waiting('a'), waiting('b', { kind: 'question' }), waiting('c', { kind: 'stuck' }), waiting('d')];
  expect(needInput(list, {})).toBe(3);
  expect(needInput(list, { [list[3]!.key]: NOW })).toBe(2);
});

describe('빈 화면', () => {
  const status = (reason: string, level: string, last: number | null): ReturnType<typeof parseStatus> => parseStatus({
    overall: level, checkedAt: NOW, items: [{ id: 'hooks', level, reason, fix: 'settings#hooks', detail: { lastEventAt: last } }, { id: 'proxy', level: 'ok', reason: 'idle', detail: { lastRequestAt: null } }],
  });
  it.each([
    ['not-registered', 'error', null, 'first'], ['idle', 'ok', null, 'ready'], ['script-missing', 'error', NOW, 'cut'], ['not-receiving', 'error', NOW, 'cut'],
    ['retired-hooks', 'error', NOW, null], ['profile-incomplete', 'warn', NOW, null], ['receiving', 'ok', NOW, null],
  ])('훅 상태 %s(%s)', (reason, level, last, blank) => expect(blankOf(status(reason, level, last), false)).toBe(blank));
  it('기록을 못 읽은 것은 기록이 없는 것이 아니다', () => {
    const unread = { ...status('not-registered', 'error', null)!, recordsUnread: true };
    expect(blankOf(unread, false)).toBeNull();
    expect(blankOf(unread, true)).toBe('down');
    expect(hasNoRecordsYet(unread)).toBe(false);
  });
  it('기록을 하나라도 받았으면 처음 깐 날이 아니다', () => {
    expect(blankOf(status('idle', 'ok', null), false, true)).toBeNull();
    expect(blankOf(status('not-registered', 'error', null), false, true)).toBe('cut');
  });
  it('상태를 못 읽었으면 끊겼다고 하지 않는다', () => {
    expect(blankOf(null, false)).toBeNull();
    expect(blankOf(null, true)).toBe('down');
  });
});

describe('몇 분 전', () => {
  it.each([['ko', '6분 전'], ['en', '6 minutes ago'], ['ja', '6分前'], ['zh', '6分钟前']])('%s', (lang, text) => expect(whenName(0, 6 * MINUTE, lang)).toBe(text));
  it('1분이 안 돼도 문장이 된다', () => {
    expect(whenName(0, 5_000, 'ko')).toBe('1분 전');
    expect(whenName(0, 6 * MINUTE, 'en', 'short')).toBe('6 min. ago');
    expect(whenName(new Date(2026, 11, 8, 9).getTime(), new Date(2026, 11, 9, 11).getTime(), 'ko')).toBe('12월 8일');
  });
});

it.each([['ko', '1월 3일'], ['en', 'January 3'], ['ja', '1月3日'], ['zh', '1月3日']])('%s — 기다리는 날', (lang, day) => {
  expect(leftSays((_, vars) => String(vars?.day), lang, { until: new Date(2027, 0, 3, 9).getTime() }).head).toBe(day);
});
