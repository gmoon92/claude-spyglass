/** 묶음 크기 — 앞 묶음이 잠금을 쥔 시간에 맞춰 줄고 는다. */
import { expect, test } from 'bun:test';
import { firstStepSize, nextStepSize } from '../runtime/lock-step';

test('오래 걸리면 그만큼 줄인다', () => {
  expect(nextStepSize(500, 300, 500)).toBe(250);
});

test('빠르면 두 배까지만 늘리고 상한을 넘지 않는다', () => {
  expect(nextStepSize(100, 0, 500)).toBe(200);
  expect(nextStepSize(400, 1, 500)).toBe(500);
});

test('아무리 느려도 상한의 1/32 은 한다', () => {
  expect(nextStepSize(500, 60_000, 500)).toBe(16);
  expect(firstStepSize(500)).toBe(125);
});
