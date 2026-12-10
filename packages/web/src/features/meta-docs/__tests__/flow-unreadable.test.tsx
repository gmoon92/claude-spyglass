/**
 * flow-unreadable.test.tsx — 관계 그래프를 읽지 못하면 "호출 이력이 아직 없습니다" 가 아니라 "읽지 못했습니다" 를 보인다(P2, CON-019).
 *
 * 버그(4.16 샌드박스 재현): 그래프 DB 클라이언트가 실패해도 서버는 success:true + 빈 노드를 줬고, 화면은 빈 노드면
 *   "commit 의 호출 이력이 아직 없습니다" 라고 말했다. 같은 시각 표(SQLite)는 호출 36 이었다.
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { flowPayloadState, UnreadableState } from '../MetaDocsFlow';

describe('flowPayloadState — 빈 결과와 읽지 못함을 가른다', () => {
  it('unavailable 이면 노드가 비어도 unreadable', () => {
    expect(flowPayloadState({ nodes: [], edges: [], unavailable: true })).toBe('unreadable');
  });
  it('unavailable 이 없고 노드가 비면 empty(호출 이력 없음)', () => {
    expect(flowPayloadState({ nodes: [], edges: [] })).toBe('empty');
    expect(flowPayloadState(null)).toBe('empty');
  });
  it('노드가 있으면 ready', () => {
    expect(flowPayloadState({ nodes: [{ id: 'a' } as never], edges: [] })).toBe('ready');
  });
});

describe('UnreadableState', () => {
  it('"읽지 못했습니다" 문구 + 설정 그래프 줄로 가는 링크, "호출 이력" 문구는 없다', () => {
    const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(UnreadableState)));
    expect(html).toContain('ui:meta-docs-view.flow.unreadable');
    expect(html).toContain('href="/settings#graph"');
    expect(html).not.toContain('empty-zero-turns');
  });
});
