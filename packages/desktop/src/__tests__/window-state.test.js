/**
 * window-state.test.js — 창을 닫았다 열면 마지막 크기·자리·전체 화면으로 열린다.
 *
 * 단정: 파일이 없거나 깨졌으면 기본 크기(자리는 정하지 않음 — 가운데). 모니터가 빠졌으면 보이는 화면 안으로.
 *   전체 화면에서 닫으면 전체 화면 전의 크기를 남긴다. main.js 가 창을 만들 때 읽고, 바뀌거나 닫을 때 저장한다.
 */
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DEFAULT_SIZE, captureWindowState, loadWindowState, placeOf, resolveWindowState, saveWindowState } from '../main/window-state.js';

const LAPTOP = { x: 0, y: 25, width: 1512, height: 920 };
const EXTERNAL = { x: 1512, y: 0, width: 2560, height: 1415 };
const saved = (over = {}) => ({ x: 100, y: 80, width: 1100, height: 700, fullScreen: false, ...over });

describe('resolveWindowState', () => {
  it('마지막 크기와 자리를 그대로 쓴다', () => {
    expect(resolveWindowState(saved(), [LAPTOP])).toEqual({ bounds: { x: 100, y: 80, width: 1100, height: 700 }, fullScreen: false });
  });

  it('두 번째 모니터의 자리와 전체 화면도 그대로 쓴다', () => {
    const r = resolveWindowState(saved({ x: 1800, y: 200, fullScreen: true }), [LAPTOP, EXTERNAL]);
    expect(r).toEqual({ bounds: { x: 1800, y: 200, width: 1100, height: 700 }, fullScreen: true });
  });

  it.each([
    ['파일 없음', null],
    ['객체가 아님', 'x'],
    ['칸이 빠짐', { x: 1, y: 2, width: 1100 }],
    ['숫자가 아님', saved({ width: '1100' })],
    ['유한하지 않음', saved({ x: Infinity })],
    ['크기가 0', saved({ width: 0 })],
  ])('%s 이면 기본 크기로 연다', (_name, value) => {
    expect(resolveWindowState(value, [LAPTOP])).toEqual({ bounds: DEFAULT_SIZE, fullScreen: false });
  });

  it('그 자리에 모니터가 없으면 남은 화면 안으로 옮긴다', () => {
    const { bounds } = resolveWindowState(saved({ x: 1800, y: 200 }), [LAPTOP]);
    expect(bounds).toEqual({ x: 412, y: 200, width: 1100, height: 700 });
  });

  it('제목 막대가 화면 위로 넘어가 잡을 수 없으면 안으로 내린다', () => {
    expect(resolveWindowState(saved({ y: -400 }), [LAPTOP]).bounds.y).toBe(25);
  });

  it('옆으로 조금 걸쳐 둔 창은 그대로 둔다', () => {
    expect(resolveWindowState(saved({ x: 900 }), [LAPTOP]).bounds).toEqual({ x: 900, y: 80, width: 1100, height: 700 });
  });

  it('남은 화면보다 크면 화면 크기로 줄인다', () => {
    const r = resolveWindowState(saved({ x: 1600, y: 10, width: 2400, height: 1300 }), [LAPTOP]);
    expect(r.bounds).toEqual(LAPTOP);
  });

  it('화면 정보를 못 읽으면 기본 크기로 연다', () => {
    expect(resolveWindowState(saved(), [])).toEqual({ bounds: DEFAULT_SIZE, fullScreen: false });
  });
});

describe('captureWindowState', () => {
  const win = (over = {}) => ({
    isFullScreen: () => false, isMinimized: () => false,
    getBounds: () => ({ x: 1, y: 2, width: 1512, height: 920 }), getNormalBounds: () => ({ x: 5, y: 6, width: 1100, height: 700 }), ...over,
  });
  it('보통 때는 지금 크기, 전체 화면이면 전체 화면 전의 크기를 남긴다', () => {
    expect(captureWindowState(win())).toEqual({ x: 1, y: 2, width: 1512, height: 920, fullScreen: false });
    expect(captureWindowState(win({ isFullScreen: () => true }))).toEqual({ x: 5, y: 6, width: 1100, height: 700, fullScreen: true });
  });
  it('Dock 으로 내려간 창은 내리기 전의 크기를 남긴다', () => {
    expect(captureWindowState(win({ isMinimized: () => true }))).toEqual({ x: 5, y: 6, width: 1100, height: 700, fullScreen: false });
  });
});

describe('저장과 읽기', () => {
  const memory = (files = {}) => ({
    files,
    mkdirSync: () => {},
    readFileSync: (p) => { if (!(p in files)) throw new Error('ENOENT'); return files[p]; },
    writeFileSync: (p, v) => { files[p] = v; },
  });
  it('저장한 값을 그대로 읽는다', () => {
    const fs = memory();
    saveWindowState(fs, '/u/window-state.json', saved());
    expect(loadWindowState(fs, '/u/window-state.json')).toEqual(saved());
  });
  it('없거나 깨진 파일은 null, 쓰지 못해도 던지지 않는다', () => {
    expect(loadWindowState(memory(), '/u/a.json')).toBeNull();
    expect(loadWindowState(memory({ '/u/a.json': '{"x":' }), '/u/a.json')).toBeNull();
    expect(() => saveWindowState({ ...memory(), writeFileSync: () => { throw new Error('ENOSPC'); } }, '/u/a.json', saved())).not.toThrow();
  });
});

it('보던 화면은 우리 서버 안의 길만 받는다', () => {
  expect(['/', '/sessions/a1?turn=t1', '/settings#link'].map(placeOf)).toEqual(['/', '/sessions/a1?turn=t1', '/settings#link']);
  expect([undefined, null, 3, '', 'docs', '//example.com/a', '/\\\\example.com', 'https://example.com'].map(placeOf)).toEqual(Array(8).fill(null));
});

describe('main.js 연결', () => {
  const main = readFileSync(path.join(import.meta.dir, '../main/main.js'), 'utf8');
  const body = /function createMainWindow\(\) \{([\s\S]*?)\n\}/.exec(main)?.[1] ?? '';
  it('창을 만들 때 읽고, 크기·자리·전체 화면이 바뀌거나 닫을 때 저장한다', () => {
    expect(body).toMatch(/resolveWindowState\(/);
    expect(body).toMatch(/\.\.\.state\.bounds/);
    expect(body).toMatch(/win\.setFullScreen\(true\)/);
    for (const ev of ['resize', 'move', 'enter-full-screen', 'leave-full-screen']) expect(body).toContain(`'${ev}'`);
    expect(body).toMatch(/win\.on\('close', /);
  });
});
