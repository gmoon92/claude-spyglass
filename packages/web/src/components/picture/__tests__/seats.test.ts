import { describe, expect, it } from 'vitest';
import { seatLabels, type Box, type Label } from '../seats';

const AREA: Box = { left: 0, top: 0, right: 200, bottom: 100 };
/** 글자 하나의 너비가 10 인 글꼴. 글의 높이는 12 다. */
const seat = (labels: Partial<Label>[], held: Box[] = []) =>
  seatLabels(AREA, held, labels.map((label) => ({ rank: 2, text: '눈금', size: 10, weight: 500, spots: [{ x: 100, y: 50 }], ...label })), (text) => Array.from(text).length * 10);

describe('그림 안의 글자 자리', () => {
  it('차례가 앞선 글이 먼저 앉는다. 뒤의 글은 다른 자리로 간다', () => {
    const spots = [{ x: 100, y: 50 }, { x: 40, y: 50 }];
    expect(seat([{ rank: 6, spots }, { rank: 2, spots }])).toMatchObject([{ left: 30 }, { left: 90 }]);
  });
  it('좌우 8, 위아래 4 를 떼어 놓는다', () => {
    const beside = (x: number) => seat([{}, { rank: 3, spots: [{ x, y: 50, align: 'left' }] }])[1];
    expect([beside(117), beside(118)]).toEqual([null, expect.objectContaining({ left: 118 })]);
    const under = (y: number) => seat([{}, { rank: 3, spots: [{ x: 100, y }] }])[1];
    expect([under(65), under(66)]).toEqual([null, expect.objectContaining({ top: 60 })]);
  });
  it('모든 자리를 본 뒤에 짧은 말로 바꾸고, 그래도 없으면 빠진다', () => {
    const text = ['하루 사용량 500만', '500만'];
    const left = { left: 0, top: 40, right: 60, bottom: 60 };
    expect(seat([{ text }], [left])[0]!.text).toBe('500만');
    expect(seat([{ text, spots: [{ x: 100, y: 50 }, { x: 100, y: 80 }] }], [left])[0]!.text).toBe('하루 사용량 500만');
    expect(seat([{ text }], [{ ...left, right: 100 }])[0]).toBeNull();
  });
  it('차례 1 은 자리가 없어도 첫 자리에 앉는다', () => {
    expect(seat([{ rank: 1, spots: [{ x: 100, y: 50 }, { x: 190, y: 50 }] }], [AREA])[0]).toMatchObject({ left: 90, right: 110 });
  });
  it('그림 밖으로 나가는 자리에는 앉지 않는다. 밀어도 되는 글만 안으로 들어온다', () => {
    const spots = [{ x: 195, y: 50 }];
    expect(seat([{ spots }])[0]).toBeNull();
    expect(seat([{ spots, slide: true }])[0]).toMatchObject({ left: 180, right: 200 });
  });
  it('이름은 「…」로 줄이고, 여섯 글자가 안 남으면 뺀다', () => {
    const name = { text: '가나다라마바사아자차', cut: true };
    const wall = (left: number) => [{ left, top: 0, right: 200, bottom: 100 }];
    const spots = [{ x: 0, y: 50, align: 'left' as const }];
    expect(seat([{ ...name, spots }], wall(88))[0]!.text).toBe('가나다라마바사…');
    expect(seat([{ ...name, spots }], wall(70))[0]).toBeNull();
  });
});
