import { describe, expect, test } from 'bun:test';
import { allowed, browserAgent, cpuOf, dragAt, gapsOf, isUsers, keyOf, parseArgs, plain, pointOf, resolveInside, windowOptions } from '../rules.cjs';

describe('바깥 주소 막기', () => {
  test('이 맥의 주소와 화면이 만든 것만 연다', () => {
    for (const url of ['http://127.0.0.1:5173/', 'http://localhost:45399/now', 'ws://localhost:5173/', 'data:text/css,a', 'blob:http://127.0.0.1:1/x']) expect(allowed(url)).toBe(true);
    for (const url of ['https://fonts.googleapis.com/css', 'http://127.0.0.1.example.com/', 'http://192.168.0.2/', 'file:///etc/hosts', 'wss://example.com/']) expect(allowed(url)).toBe(false);
  });
  test('운영 서버는 이 맥에 있어도 열지 않는다', () => {
    expect(allowed('http://127.0.0.1:45277/')).toBe(false);
    expect(allowed('ws://localhost:45277/events')).toBe(false);
  });
});

describe('명령 읽기', () => {
  test('먼저 돌릴 코드의 파일', () => {
    expect(parseArgs(['http://127.0.0.1:5173/', '--before', 'early.js'])).toMatchObject({ command: 'open', before: 'early.js' });
  });
  test('폴더와 선택', () => {
    expect(parseArgs(['mock/v-a', '--name', 'a', '--size', '1440x900', '--light', '--shot', 'x.png'])).toEqual({
      command: 'open', words: ['mock/v-a'], name: 'a', size: [1440, 900], theme: 'light', shot: 'x.png',
    });
  });
  test('선택만 주면 떠 있는 창에 한다', () => {
    expect(parseArgs(['--shot', 'x.png'])).toEqual({ command: 'open', words: [], shot: 'x.png' });
    expect(parseArgs(['--stop']).command).toBe('stop');
    expect(parseArgs(['mock', '--calm']).calm).toBe(true);
    expect(parseArgs(['mock', '--browser']).browser).toBe(true);
  });
  test('누르기와 글 넣기. -- 뒤는 그대로 글이다', () => {
    expect(parseArgs(['click', '자세히', '--name', 'b'])).toEqual({ command: 'click', words: ['자세히'], name: 'b' });
    expect(parseArgs(['--name', 'b', 'click', '자세히'])).toEqual({ command: 'click', words: ['자세히'], name: 'b' });
    expect(parseArgs(['type', 'click'])).toEqual({ command: 'type', words: ['click'] });
    expect(parseArgs(['type', '--', '--stop'])).toEqual({ command: 'type', words: ['--stop'] });
  });
  test('세기. 값 파일은 여럿일 수 있다', () => {
    expect(parseArgs(['check', 'design', '#/talks', '--values', 'base.css', '--values', 'clock.css', '--all'])).toEqual({ command: 'check', words: ['design', '#/talks'], values: ['base.css', 'clock.css'], all: true });
  });
  test('모르는 선택과 이상한 값은 말한다', () => {
    expect(parseArgs(['check', 'a', '--values', 'b', '--click', '설정', '--click', '#more']).clicks).toEqual(['설정', '#more']);
    expect(() => parseArgs(['--sise', '1x1'])).toThrow('--sise');
    expect(() => parseArgs(['--size', '가나'])).toThrow('--size');
    expect(() => parseArgs(['--shot'])).toThrow('--shot');
    expect(() => parseArgs(['a', '--name', '../x'])).toThrow('--name');
  });
});

describe('키', () => {
  test('이름, 글자, 함께 누르기', () => {
    expect(keyOf('Enter')).toMatchObject({ key: 'Enter', windowsVirtualKeyCode: 13, text: '\r', modifiers: 0 });
    expect(keyOf('down')).toMatchObject({ key: 'ArrowDown', windowsVirtualKeyCode: 40 });
    expect(keyOf('cmd+k')).toMatchObject({ key: 'k', code: 'KeyK', modifiers: 4 });
    expect(keyOf('cmd+k').text).toBeUndefined();
    expect(keyOf('shift+Tab')).toMatchObject({ key: 'Tab', modifiers: 8 });
  });
  test('모르는 이름', () => { expect(() => keyOf('엔터키')).toThrow('엔터키'); });
});

test('누를 자리는 가로,세로로도 준다', () => {
  expect(pointOf('320,200')).toEqual({ x: 320, y: 200 });
  expect(pointOf('3,200건')).toBeNull();
});

describe('window.json', () => {
  test('네 가지만 받고 나머지는 말한다', () => {
    const r = windowOptions({ titleBarStyle: 'hiddenInset', vibrancy: 'sidebar', trafficLightPosition: { x: 18, y: 18 }, backgroundColor: '#00000000', alwaysOnTop: true });
    expect(r.options).toEqual({ titleBarStyle: 'hiddenInset', vibrancy: 'sidebar', trafficLightPosition: { x: 18, y: 18 }, backgroundColor: '#00000000' });
    expect(r.ignored).toEqual(['alwaysOnTop']);
  });
  test('값이 틀리면 그것만 뺀다', () => {
    expect(windowOptions({ titleBarStyle: 'none', trafficLightPosition: 3 })).toEqual({ options: {}, ignored: ['titleBarStyle', 'trafficLightPosition'] });
  });
});

test('나눠 주는 폴더 밖은 읽지 않는다', () => {
  expect(resolveInside('/m', '/v-a/index.html')).toBe('/m/v-a/index.html');
  expect(resolveInside('/m', '/%EA%B0%80/b.js?x=1')).toBe('/m/가/b.js');
  expect(resolveInside('/m', '/../etc/hosts')).toBe('/m/etc/hosts');
  expect(resolveInside('/m', '/%2e%2e%2fetc')).toBeNull();
});

test('빈 그림을 가른다. 글 한 줄만 있어도 빈 것이 아니다', () => {
  const dots = new Uint32Array(100_000).fill(0xff101010);
  const bytes = Buffer.from(dots.buffer);
  expect(plain(bytes)).toBe(true);
  dots.fill(0xffffffff, 0, 5);
  expect(plain(bytes)).toBe(true);
  dots.fill(0xffffffff, 0, 50);
  expect(plain(bytes)).toBe(false);
});

describe('CPU 재기', () => {
  const at = (pid: number, type: string, cumulativeCPUUsage: number) => ({ pid, type, cpu: { cumulativeCPUUsage } });
  test('그 사이 쓴 것만, 코어 하나를 100으로 센다', () => {
    const { total, parts } = cpuOf([at(1, 'Browser', 5), at(2, 'Tab', 10), at(3, 'GPU', 1)], [at(1, 'Browser', 5), at(2, 'Tab', 10.6), at(4, 'Utility', .3)], 60_000);
    expect(total).toBeCloseTo(1.5);
    expect(parts.map((p: { type: string; percent: number }) => [p.type, Math.round(p.percent * 100) / 100])).toEqual([['Browser', 0], ['Tab', 1], ['Utility', .5]]);
  });
  test('초와 창의 형편을 읽는다', () => {
    expect(parseArgs(['cpu', '--seconds', '20', '--covered'])).toMatchObject({ command: 'cpu', seconds: 20, mood: 'covered' });
    expect(() => parseArgs(['cpu', '--seconds', '0'])).toThrow('--seconds');
  });
});

describe('창 끌기 재기', () => {
  test('줄였다가 처음 크기로 돌아온다', () => {
    expect([0, .25, .5, 1].map((k) => dragAt([1200, 800], [800, 600], k))).toEqual([[1200, 800], [1000, 700], [800, 600], [1200, 800]]);
  });
  test('느린 5% 와 가장 긴 것을 적는다', () => {
    expect(gapsOf([...Array(19).fill(8), 40])).toBe('가운데 8.0ms, 느린 5% 40.0ms, 가장 긴 것 40.0ms (20장)');
    expect(gapsOf([])).toContain('0장');
  });
});

test('사용자에게 띄운 창은 이름으로 가른다', () => {
  expect(['user-look', 'user-', 'values', 'my-user-look', 'username'].map(isUsers)).toEqual([true, true, false, false, false]);
});

test('브라우저의 User-Agent 에는 앱의 이름과 Electron 이 없다', () => {
  const app = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) app-preview/1.0.0 Chrome/140.0.0.0 Electron/38.0.0 Safari/537.36';
  expect(browserAgent(app)).toBe('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36');
});
