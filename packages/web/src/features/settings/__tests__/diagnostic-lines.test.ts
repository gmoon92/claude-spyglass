/**
 * 수집기 자기 진단 줄 (4.17 F11, 시안 설정 › 진단 'API 응답'·'한도 정보').
 *
 * 고정하는 것:
 *  - parseStatus 가 data.diagnostics 를 읽는다. 모르는 id·이상한 level 은 버리고, 필드가 없으면(옛 서버) 빈 배열.
 *  - diagnosticLines: 서버 reason → 줄 문구 키. 429 는 '429 n건', 5xx 는 hint '최근 1시간 5xx n건'(시안 그대로).
 *    한도 헤더 not-read 는 주의 줄, no-subscription 은 정상 톤(API 키 — 경고하지 않음).
 *  - 줄 id 는 시안 앵커(set-diag·set-quota)와 같은 'api-errors'·'limit-headers'.
 */
import { describe, expect, it } from 'vitest';
import { parseStatus } from '../../../lib/status-api';
import { diagnosticLines } from '../sheet-logic';

const K = 'ui:settings-view.sheet.diag';
const status = (diagnostics?: unknown) => parseStatus({ overall: 'ok', checkedAt: 1, items: [], ...(diagnostics === undefined ? {} : { diagnostics }) });

describe('parseStatus — diagnostics', () => {
  it('두 항목을 읽고 모르는 id·level 은 버린다', () => {
    const p = status([
      { id: 'api-errors', level: 'warn', reason: 'errors', fix: null, detail: { rateLimited: 3, serverErrors: 0 } },
      { id: 'limit-headers', level: 'ok', reason: 'reading', fix: null, detail: { withHeaders: 12 } },
      { id: 'other', level: 'ok', reason: 'x', fix: null, detail: {} },
      { id: 'api-errors', level: 'boom', reason: 'x', fix: null, detail: {} },
    ]);
    expect(p?.diagnostics?.map((d) => [d.id, d.level, d.reason])).toEqual([['api-errors', 'warn', 'errors'], ['limit-headers', 'ok', 'reading']]);
  });

  it('필드가 없는 옛 서버는 빈 배열', () => {
    expect(status()?.diagnostics).toEqual([]);
  });
});

describe('diagnosticLines', () => {
  const lines = (d: unknown) => diagnosticLines(status(d)!.diagnostics ?? []);

  it('API 응답 — 429 n건 + 최근 1시간 5xx n건', () => {
    const [api] = lines([{ id: 'api-errors', level: 'warn', reason: 'errors', fix: null, detail: { rateLimited: 3, serverErrors: 1 } }]);
    expect(api).toMatchObject({
      id: 'api-errors', level: 'warn', labelKey: `${K}.api.label`,
      messageKey: `${K}.api.errors`, messageVars: { count: 3 },
      hintKey: `${K}.api.hint`, hintVars: { count: 1 },
    });
  });

  it('API 응답 — 정상·요청 없음·읽지 못함', () => {
    const at = (reason: string, level = 'ok') => lines([{ id: 'api-errors', level, reason, fix: null, detail: { rateLimited: 0, serverErrors: 0 } }])[0];
    expect(at('normal')).toMatchObject({ messageKey: `${K}.api.normal`, hintKey: `${K}.api.hint` });
    expect(at('no-requests').messageKey).toBe(`${K}.api.no-requests`);
    expect(at('no-requests').hintKey).toBeUndefined();
    expect(at('unreadable', 'warn')).toMatchObject({ level: 'warn', messageKey: `${K}.api.unreadable` });
  });

  it('한도 정보 — 네 갈래', () => {
    const at = (reason: string, level = 'ok', detail: Record<string, unknown> = {}) =>
      lines([{ id: 'limit-headers', level, reason, fix: null, detail }])[0];
    expect(at('reading', 'ok', { withHeaders: 12 })).toMatchObject({ messageKey: `${K}.limit.reading`, hintKey: `${K}.limit.reading-hint`, hintVars: { count: 12 } });
    expect(at('not-read', 'warn')).toMatchObject({ level: 'warn', messageKey: `${K}.limit.not-read`, hintKey: `${K}.limit.not-read-hint` });
    expect(at('no-subscription')).toMatchObject({ level: 'ok', messageKey: `${K}.limit.no-subscription` });
    expect(at('no-responses').messageKey).toBe(`${K}.limit.no-responses`);
  });

  it('자동 정리 — 이어서 실패한 수와 마지막 오류', () => {
    expect(lines([{ id: 'cleanup', level: 'warn', reason: 'failed', fix: null, detail: { count: 3, at: 1, error: 'recount of usage failed' } }])[0]).toMatchObject({
      level: 'warn', labelKey: `${K}.cleanup.label`, messageKey: `${K}.cleanup.failed`, messageVars: { count: 3 },
      hintKey: `${K}.cleanup.hint`, hintVars: { error: 'recount of usage failed' },
    });
  });

  it('모르는 reason 은 읽지 못함 문구로', () => {
    expect(lines([{ id: 'limit-headers', level: 'warn', reason: 'new-thing', fix: null, detail: {} }])[0].messageKey).toBe(`${K}.limit.unreadable`);
  });
});
