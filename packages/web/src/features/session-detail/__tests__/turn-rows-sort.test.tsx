/**
 * turn-rows-sort.test.tsx — 세션 상세 요청 표 열 정렬(AS-13, 현행 H5).
 *
 * 단정:
 *  - 정렬이 켜지면 프롬프트 행은 맨 위에 두고 나머지만 출력 토큰·응답 시간 순으로 놓는다.
 *  - 칩 키는 원래 순서에서 먼저 계산한다 — 정렬해도 행마다 같은 칩 키(칩 점프가 맞는 행으로 간다).
 *  - 값이 없는 행은 방향과 상관없이 아래로.
 *  - 같은 머리를 다시 누르면 내림 → 오름 → 꺼짐(nextSort).
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { TurnRows } from '../TurnRows';
import { nextSort } from '../SessionLog';

const turn = {
  prompt: { id: 'p', timestamp: '1', preview: 'hi' },
  items: [
    { kind: 'tool' as const, request: { id: 't1', tool_name: 'Read', duration_ms: 50 } },
    { kind: 'response' as const, request: { id: 'r1', tokens_output: 10, duration_ms: 900 } },
    { kind: 'tool' as const, request: { id: 't2', tool_name: 'Bash', duration_ms: 3000 } },
    { kind: 'response' as const, request: { id: 'r2', tokens_output: 500, duration_ms: 200 } },
  ],
};

function order(html: string): Array<{ id: string; chip: string | null }> {
  return [...html.matchAll(/<tr[^>]*data-request-id="([^"]+)"[^>]*>/g)].map((m) => {
    const chip = /data-chip-key="([^"]*)"/.exec(m[0]);
    return { id: m[1], chip: chip ? chip[1] : null };
  });
}

describe('TurnRows sort', () => {
  const plain = order(renderToStaticMarkup(<table><tbody><TurnRows turn={turn} /></tbody></table>));
  const chipOf = Object.fromEntries(plain.map((r) => [r.id, r.chip]));

  it('정렬 없음 — 원래 순서', () => {
    expect(plain.map((r) => r.id)).toEqual(['p', 't1', 'r1', 't2', 'r2']);
  });

  // 5.0.0 S3(디자이너 4 대조): 값 없는 행(사용자 입력 '—' 포함)은 방향과 관계없이 맨 아래 — 예전엔 사용자 입력 행이 맨 위에 붙었다.
  it('출력 내림차순 — 값 없는 도구 행·사용자 입력 행은 맨 아래, 칩 키는 원래대로', () => {
    const rows = order(renderToStaticMarkup(<table><tbody><TurnRows turn={turn} sort={{ key: 'out', dir: 'desc' }} /></tbody></table>));
    expect(rows.map((r) => r.id)).toEqual(['r2', 'r1', 't1', 't2', 'p']);
    for (const r of rows) expect(r.chip).toBe(chipOf[r.id]);
  });

  it('응답 시간 오름차순 — 오름에서도 사용자 입력 행은 맨 아래', () => {
    const rows = order(renderToStaticMarkup(<table><tbody><TurnRows turn={turn} sort={{ key: 'duration', dir: 'asc' }} /></tbody></table>));
    expect(rows.map((r) => r.id)).toEqual(['t1', 'r2', 'r1', 't2', 'p']);
  });
});

describe('nextSort — 내림 → 오름 → 꺼짐, 다른 머리는 내림부터', () => {
  it('세 번 누르면 꺼진다', () => {
    const a = nextSort(null, 'out');
    expect(a).toEqual({ key: 'out', dir: 'desc' });
    const b = nextSort(a, 'out');
    expect(b).toEqual({ key: 'out', dir: 'asc' });
    expect(nextSort(b, 'out')).toBeNull();
  });
  it('다른 머리로 바꾸면 그 열 내림차순', () => {
    expect(nextSort({ key: 'out', dir: 'asc' }, 'duration')).toEqual({ key: 'duration', dir: 'desc' });
  });
});
