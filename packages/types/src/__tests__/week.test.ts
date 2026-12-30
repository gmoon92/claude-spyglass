/** 주간 요약의 「지난주」 — 월요일 자정부터 일요일 끝까지. 서버와 화면이 이 함수 하나로 같은 주를 본다. */
import { describe, expect, it } from 'bun:test';
import { lastWeekOf } from '../week';

const at = (day: number, h = 0, m = 0, s = 0, ms = 0): number => new Date(2026, 11, day, h, m, s, ms).getTime();
const WEEK = { from: at(21), to: at(27, 23, 59, 59, 999), prevFrom: at(14) }; // 2026-12-21 은 월요일

describe('lastWeekOf', () => {
  it.each([
    ['월요일 자정', at(28)],
    ['수요일 낮', at(30, 13, 20)],
    ['일요일 끝', new Date(2027, 0, 3, 23, 59, 59, 999).getTime()],
  ])('%s에 열면 바로 앞의 월요일부터 일요일까지', (_name, now) => {
    expect(lastWeekOf(now)).toEqual(WEEK);
  });

  it('일요일이 끝나기 전에는 아직 그 주가 지난주가 아니다', () => {
    expect(lastWeekOf(at(27, 23, 59, 59, 999)).from).toBe(at(14));
  });
});
