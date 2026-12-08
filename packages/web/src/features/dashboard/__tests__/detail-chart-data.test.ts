/**
 * detail-chart-data.test.ts — detail 모드 차트 데이터 파생 순수 함수 검증.
 *
 * 컨텍스트 도넛: used = latest_context_tokens, free = 한도(used ÷ latest_pct) - used.
 *  - _cacheCreation 메타 = used(가운데 % 분자), tokens<=0 슬라이스 제거(ux-clarity A5).
 */
import { describe, it, expect } from 'vitest';
import {
  toContextTurns,
  buildContextDonut,
  isAwaitingPostCompact,
  type SessionTurnLike,
} from '../detail-chart-data';

describe('toContextTurns', () => {
  it('prompt 필드를 ContextTurn 으로 통과 + turn_index 보존', () => {
    const turns: SessionTurnLike[] = [
      { turn_index: 1, prompt: { context_tokens: 100, model: 'opus', window_max: 1000 } },
      { turn_index: 2, prompt: null },
    ];
    const out = toContextTurns(turns);
    expect(out).toHaveLength(2);
    expect(out[0].turn_index).toBe(1);
    expect(out[0].prompt?.context_tokens).toBe(100);
    expect(out[1].prompt).toBeNull();
  });

  it('null/undefined → 빈 배열', () => {
    expect(toContextTurns(null)).toEqual([]);
    expect(toContextTurns(undefined)).toEqual([]);
  });
});

describe('buildContextDonut — 현재 컨텍스트 사용률(서버 context_saturation.latest_*)', () => {
  const L = { used: 'In use', free: 'Free' };

  it('used = latest_context_tokens, free = 한도 - used. 가운데 % 분자(_cacheCreation) = used', () => {
    // 압축 뒤: 최고점 pct 0.968 이지만 지금은 315k / 1M — 도넛은 지금 값을 그린다.
    const donut = buildContextDonut(
      { pct: 0.968, context_tokens: 968_000, window_max: 1_000_000, latest_context_tokens: 315_000, latest_pct: 0.315 },
      L,
    );
    expect(donut).toEqual([
      { id: 'context-used', label: 'In use', tokens: 315_000, _cacheCreation: 315_000 },
      { id: 'context-free', label: 'Free', tokens: 685_000 },
    ]);
  });

  it('한도는 latest_pct 로 되살린다(최고점 요청과 모델이 다르면 window_max 와 다를 수 있다)', () => {
    const donut = buildContextDonut(
      { window_max: 1_000_000, latest_context_tokens: 100_000, latest_pct: 0.5 },
      L,
    );
    expect(donut.find((d) => d.id === 'context-free')!.tokens).toBe(100_000);
  });

  it('값이 없거나 0 이면 빈 배열(도넛 no-data)', () => {
    expect(buildContextDonut(null, L)).toEqual([]);
    expect(buildContextDonut({ latest_context_tokens: 0, latest_pct: 0 }, L)).toEqual([]);
  });

  it('한도를 넘으면 free 슬라이스는 없다', () => {
    const donut = buildContextDonut({ latest_context_tokens: 210_000, latest_pct: 1.05 }, L);
    expect(donut.map((d) => d.id)).toEqual(['context-used']);
  });
});

describe('컨텍스트 도넛 — 압축 후 측정 대기(awaiting_post_compact)', () => {
  const L = { used: 'In use', free: 'Free' };
  // 압축 직후: latest_* 는 아직 압축 전 마지막 요청(965k/97%) — 다음 요청이 와야 압축 후 값이 생긴다.
  const awaiting = {
    pct: 0.97, latest_context_tokens: 965_923, latest_pct: 0.966, awaiting_post_compact: true,
  };

  it('측정 대기면 압축 전 값을 그리지 않는다(빈 도넛)', () => {
    expect(buildContextDonut(awaiting, L)).toEqual([]);
  });

  it('isAwaitingPostCompact — 플래그가 true 일 때만 대기', () => {
    expect(isAwaitingPostCompact(awaiting)).toBe(true);
    expect(isAwaitingPostCompact({ ...awaiting, awaiting_post_compact: false })).toBe(false);
    expect(isAwaitingPostCompact(null)).toBe(false);
    expect(isAwaitingPostCompact({ latest_pct: 0.3 })).toBe(false);
  });

  it('압축 뒤 첫 요청이 오면(플래그 false) 압축 후 값을 그린다', () => {
    const after = { latest_context_tokens: 67_217, latest_pct: 0.067217, awaiting_post_compact: false };
    expect(buildContextDonut(after, L)[0]).toMatchObject({ id: 'context-used', tokens: 67_217 });
  });
});
