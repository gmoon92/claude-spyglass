/** tray-state.test.js — 메뉴 막대 아이콘의 판정: 모양 셋, 옅어짐, 곁의 글자. 값은 모두 지어냈다. */
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { judgeTray, STARTING_MS, trayTooltip } from '../main/tray-state.js';

const NOW = new Date(2027, 0, 1, 12, 0).getTime();
const HOUR = 3_600_000;
const hooks = (reason = 'ok', level = 'ok', lastEventAt = NOW - HOUR) => ({ id: 'hooks', level, reason, detail: { lastEventAt } });
const limits = (five, seven, resets = NOW + HOUR) => ({
  id: 'limits', level: 'ok', reason: 'ok',
  detail: { five_hour: five === null ? null : { used_percentage: five, resets_at: resets }, seven_day: { used_percentage: seven, resets_at: NOW + 50 * HOUR } },
});
const judge = (over = {}) => judgeTray({
  now: NOW, startedAt: NOW - HOUR, updating: false, serverOwner: 'app', serverExited: false, restartFailed: false,
  health: { lastOkAt: NOW - 1000, consecutiveFailures: 0 }, talks: { waiting: [] }, status: { items: [hooks()] }, ...over,
});
const waiting = (...kinds) => ({ waiting: kinds.map((kind) => ({ kind })) });
const nearLimit = { items: [hooks(), limits(20, 86.4)] };

describe('모양', () => {
  it('볼 것이 없으면 보통', () => {
    expect(judge()).toMatchObject({ icon: 'normal', stopped: false, server: 'up', beside: '' });
    expect(judge({ talks: null, status: null }).icon).toBe('normal');
  });
  it('물음이 서면 나를 기다림, 둘부터 수를 적는다. 거듭 막힌 대화는 세지 않는다', () => {
    expect(judge({ talks: waiting('permission') })).toMatchObject({ icon: 'asking', beside: '' });
    expect(judge({ talks: waiting('permission', 'question', 'stuck') })).toMatchObject({ icon: 'asking', beside: '2' });
    expect(judge({ talks: waiting('stuck') }).icon).toBe('normal');
  });
  it('한도가 85%부터 가까움, 더 찬 쪽의 %를 적는다', () => {
    expect(judge({ status: nearLimit })).toMatchObject({ icon: 'limit', beside: '86%' });
    expect(judge({ status: { items: [limits(91, 86)] } }).beside).toBe('91%');
    expect(judge({ status: { items: [limits(null, 84.4)] } })).toMatchObject({ icon: 'normal', beside: '' });
  });
  it('다시 찬 한도는 세지 않는다', () => {
    expect(judge({ status: { items: [limits(99, 10, NOW - 1)] } }).icon).toBe('normal');
  });
  it('둘이 겹치면 나를 기다림이 먼저', () => {
    expect(judge({ talks: waiting('question'), status: nearLimit })).toMatchObject({ icon: 'asking', beside: '' });
  });
});

describe('기록이 멈춤 — 모양은 그대로 두고 옅어진다', () => {
  it('서버가 끝났거나 이어서 답하지 않음', () => {
    expect(judge({ serverExited: true })).toMatchObject({ stopped: true, server: 'stopped', since: NOW - 1000 });
    expect(judge({ serverExited: true, restartFailed: true }).server).toBe('restart-failed');
    expect(judge({ health: { lastOkAt: NOW - HOUR, consecutiveFailures: 2 }, serverOwner: 'external' })).toMatchObject({ stopped: true, server: 'external-down' });
    expect(judge({ health: { lastOkAt: NOW - HOUR, consecutiveFailures: 1 } })).toMatchObject({ stopped: false, server: 'up' });
  });
  it('서버는 답하지만 훅이 끊김 — 모양과 수는 남는다', () => {
    expect(judge({ talks: waiting('question'), status: { items: [hooks('not-receiving', 'error')] } })).toMatchObject({ icon: 'asking', stopped: true, server: 'up' });
    // 은퇴한 훅이 남은 것은 기록과 무관하다.
    expect(judge({ status: { items: [hooks('legacy-hook', 'error')] } }).stopped).toBe(false);
  });
  it('켜는 중과 업데이트 중은 보통', () => {
    const never = { lastOkAt: null, consecutiveFailures: 0 };
    expect(judge({ health: never, startedAt: NOW - 1000 })).toMatchObject({ icon: 'normal', stopped: false, server: 'checking' });
    expect(judge({ health: never, startedAt: NOW - STARTING_MS }).server).toBe('stopped');
    expect(judge({ updating: true, serverExited: true })).toMatchObject({ stopped: false, server: 'updating' });
  });
});

it('마우스를 올리면 지금 모습을 말한다', () => {
  expect(trayTooltip(judge(), 'ko')).toContain('기록 중');
  expect(trayTooltip(judge({ talks: waiting('question') }), 'ko')).toContain('입력이 필요한 대화');
  expect(trayTooltip(judge({ talks: waiting('question'), serverExited: true }), 'en')).toContain('stopped');
});

it('기록을 받은 적이 없으면 멈췄다고 하지 않고 작은 창과 같은 글로 말한다', () => {
  const never = judge({ status: { items: [hooks('not-registered', 'error', null)] } });
  expect(never).toMatchObject({ stopped: true, unconnected: true });
  for (const lang of ['ko', 'en', 'ja', 'zh']) {
    const words = JSON.parse(readFileSync(new URL(`../../../web/locales/${lang}/ui.json`, import.meta.url), 'utf8'));
    expect(trayTooltip(never, lang)).toBe(`spyglass ${words['menubar.not-connected']}`);
  }
  expect(trayTooltip(judge({ status: { items: [hooks('not-receiving', 'error')] } }), 'ko')).toContain('기록이 멈췄습니다');
  expect(trayTooltip(judge({ status: { items: [hooks('not-registered', 'error', null)] }, serverExited: true }), 'ko')).toContain('기록이 멈췄습니다');
});
