/** low-power.test.js — 저전력 모드를 읽고, 바뀔 때만 화면에 알린다. */
import { describe, expect, it } from 'bun:test';
import { EventEmitter } from 'node:events';
import { createLowPower, isLowPower } from '../main/low-power.js';

const text = (name, value) => `System-wide power settings:\nCurrently in use:\n standby              1\n ${name}         ${value}\n sleep                1\n`;

describe('isLowPower', () => {
  it.each([['lowpowermode', 1, true], ['powermode', 1, true], ['powermode', 0, false], ['powermode', 2, false], ['lowpowermode', 0, false], ['standbydelay', 1, false]])(
    '%s 가 %d 이면 %p', (name, value, want) => expect(isLowPower(text(name, value))).toBe(want));
});

it('맥의 알림과 전원이 바뀔 때 다시 읽고, 달라졌을 때만 알린다', async () => {
  let value = 0;
  const told = [];
  const notices = {};
  const powerMonitor = new EventEmitter();
  const low = createLowPower({
    run: async () => text('lowpowermode', value), tell: (on) => told.push(on), powerMonitor,
    systemPreferences: { subscribeLocalNotification: (name, run) => { notices[name] = run; } },
  });
  expect(await low.read()).toBe(false);
  expect(told).toEqual([]);
  value = 1;
  await notices.NSProcessInfoPowerStateDidChangeNotification();
  powerMonitor.emit('on-battery');
  await low.read();
  expect(told).toEqual([true]);
});
