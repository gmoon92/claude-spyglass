/**
 * dock-sync.test.js — Dock 아이콘은 창이 있을 때만(기획 menubar-plan.md 결정 3).
 *
 * 위험(기획 1단계 표): Electron 의 Dock 숨기기·보이기를 1초 안에 연달아 부르면 동작하지 않는다 → 마지막 상태만 반영하도록 묶는다.
 * 단정: 처음 요청은 바로 반영, 1초 안의 뒤 요청들은 1초가 지난 뒤 마지막 상태 하나만. 이미 그 상태면 부르지 않는다.
 */

import { describe, expect, it } from 'bun:test';
import { createDockSync } from '../main/dock-sync.js';
import { createFakeClock } from './fake-clock.js';

function setup(initial = true) {
  const clock = createFakeClock(0);
  const applied = [];
  const dock = createDockSync({
    initial, show: () => applied.push(['show', clock.now()]), hide: () => applied.push(['hide', clock.now()]),
    setTimer: clock.setTimer, clearTimer: clock.clearTimer, now: clock.now,
  });
  return { clock, applied, dock };
}

describe('createDockSync — 1초 안의 연달은 요청은 마지막 상태만', () => {
  it('처음 요청은 바로 반영', () => {
    const { applied, dock } = setup(true);
    dock.set(false);
    expect(applied).toEqual([['hide', 0]]);
  });

  it('1초 안에 보이기 → 숨기기 → 보이기면 마지막(보이기)만 1초 뒤에 — 이미 같은 상태면 부르지 않는다', async () => {
    const { clock, applied, dock } = setup(true);
    dock.set(false);            // 0ms 숨김(바로)
    await clock.advance(200);
    dock.set(true);
    await clock.advance(200);
    dock.set(false);
    await clock.advance(200);
    dock.set(true);             // 마지막 = 보이기
    await clock.advance(1000);
    expect(applied).toEqual([['hide', 0], ['show', 1000]]);
  });

  it('묶는 동안 마지막 상태가 이미 반영된 상태와 같으면 아무것도 하지 않는다', async () => {
    const { clock, applied, dock } = setup(true);
    dock.set(false);
    await clock.advance(100);
    dock.set(true);
    await clock.advance(100);
    dock.set(false);
    await clock.advance(1000);
    expect(applied).toEqual([['hide', 0]]);
  });

  it('같은 상태 요청은 부르지 않는다', () => {
    const { applied, dock } = setup(true);
    dock.set(true);
    expect(applied).toEqual([]);
  });
});
