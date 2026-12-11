/**
 * 대화 본문의 중단 결과 읽기(5.1 K12) — 문서 건강 '중단' 의 출처.
 *
 * 왜:
 *  - 사용자가 도구 실행을 멈추면(Esc) PostToolUse 가 오지 않는다. 대신 다음 API 요청의 마지막 사용자 메시지에
 *    그 tool_use_id 의 오류 결과와 중단 표식 텍스트 "[Request interrupted by user for tool use]" 가 함께 온다.
 *    운영 사본 23,566 요청에서 본 모양: [tool_result(is_error), 표식, 새 부탁 텍스트].
 *  - 표식 없이 오류만 있는 결과(없는 스킬, 명령 실패)는 중단이 아니다.
 *  - 지난 대화는 매 요청마다 다시 실려 오므로 마지막 사용자 메시지만 본다(같은 중단을 여러 번 읽지 않게).
 */

import { describe, expect, it } from 'bun:test';
import { extractInterruptedToolUseIds, parseRequestBody } from '../request-parser';

const MARK = { type: 'text', text: '[Request interrupted by user for tool use]\n' };
const rejected = (id: string) => ({
  type: 'tool_result', tool_use_id: id, is_error: true,
  content: "The user doesn't want to proceed with this tool use. The tool use was rejected.",
});

describe('extractInterruptedToolUseIds', () => {
  it('마지막 사용자 메시지에 표식이 있으면 그 메시지의 오류 결과 id 를 돌려준다', () => {
    const messages = [
      { role: 'user', content: 'start' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'tu-1', name: 'Agent', input: {} }] },
      { role: 'user', content: [rejected('tu-1'), MARK, { type: 'text', text: '다른 걸 해 줘' }] },
    ];
    expect(extractInterruptedToolUseIds(messages)).toEqual(['tu-1']);
  });

  it('표식이 없으면 오류 결과라도 중단이 아니다', () => {
    const messages = [
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu-1', is_error: true, content: 'Unknown skill: x' }] },
    ];
    expect(extractInterruptedToolUseIds(messages)).toEqual([]);
  });

  it('표식이 있어도 오류가 아닌 결과는 빼고, 지난 메시지의 중단은 다시 읽지 않는다', () => {
    const messages = [
      { role: 'user', content: [rejected('tu-old'), MARK] },
      { role: 'assistant', content: [{ type: 'text', text: 'ok' }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu-ok', content: 'done' }, rejected('tu-2'), MARK] },
    ];
    expect(extractInterruptedToolUseIds(messages)).toEqual(['tu-2']);
  });

  it('마지막 메시지가 사용자 것이 아니거나 내용이 문자열이면 빈 목록', () => {
    expect(extractInterruptedToolUseIds([{ role: 'user', content: '[Request interrupted by user for tool use]' }])).toEqual([]);
    expect(extractInterruptedToolUseIds([{ role: 'assistant', content: [MARK] }])).toEqual([]);
    expect(extractInterruptedToolUseIds([])).toEqual([]);
  });
});

describe('parseRequestBody', () => {
  it('요청 메타에 중단 id 를 싣는다', () => {
    const body = { model: 'm', messages: [{ role: 'user', content: [rejected('tu-9'), MARK] }] };
    const meta = parseRequestBody(new TextEncoder().encode(JSON.stringify(body)).buffer as ArrayBuffer);
    expect(meta.interruptedToolUseIds).toEqual(['tu-9']);
  });
});
