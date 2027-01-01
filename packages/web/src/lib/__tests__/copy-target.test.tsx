/** 앱의 오른쪽 누르기 메뉴가 읽는 복사 속성 — 전체 번호·경로가 줄에 붙고, 가리는 중에는 DOM 에 남지 않는다. */
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { copyTarget } from '../copy-target';
import { setPrivacyMask } from '../privacy-mask';
import { SessionListRow } from '../../features/browse/SessionListRow';
import { SessionDetailHead } from '../../features/session-detail/SessionDetailHead';
import { TurnList } from '../../features/session-detail/TurnList';
import { MetaDocsCatalog } from '../../features/meta-docs/MetaDocsCatalog';
import { RequestRow } from '../../components/render/RequestRow';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const SESSION = '0195abcd-1111-2222-3333-444455556666';
const PATH = '/Users/me/hub/.claude/skills/push/SKILL.md';

describe('copyTarget', () => {
  it('값이 없으면 붙이지 않는다', () => {
    expect(copyTarget({ id: null, path: '' }, false)).toEqual({});
    expect(renderToStaticMarkup(<i {...copyTarget({ id: SESSION, path: PATH }, false)} />)).toBe(`<i data-copy-id="${SESSION}" data-copy-path="${PATH}"></i>`);
  });
});

describe('줄에 붙는 복사 속성', () => {
  let container: HTMLElement;
  let root: Root;
  beforeEach(() => {
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    act(() => setPrivacyMask(false));
    document.body.innerHTML = '';
  });
  const values = (attr: string): (string | null)[] => [...container.querySelectorAll(`[${attr}]`)].map((e) => e.getAttribute(attr));

  const request = { id: 'req-1', session_id: SESSION, type: 'tool_call', tool_name: 'Bash', timestamp: 1_700_000_000_000 };
  const cases: [string, ReactElement, string, string[]][] = [
    ['세션 줄', <table><tbody><SessionListRow s={{ id: SESSION, started_at: 1 } as never} selected={false} ctx={null} activity={null} friction={null} when="" onSelect={() => {}} /></tbody></table>, 'data-copy-id', [SESSION]],
    ['세션 머리의 번호', <SessionDetailHead {...({ sessionId: SESSION, title: { state: 'none' }, alias: { session: 1, project: 1 }, projectName: null, liveState: null, turnCount: 1, facts: null, onBack: () => {} } as never as Parameters<typeof SessionDetailHead>[0])} />, 'data-copy-id', [SESSION]],
    ['턴 줄', <ul><TurnList turns={[{ turn_id: 'turn-1', turn_index: 1, items: [] } as never]} activeTurnId={null} /></ul>, 'data-copy-id', ['turn-1']],
    ['요청 줄과 세션 칸', <table><tbody><RequestRow r={request as never} opts={{ showSession: true } as never} /></tbody></table>, 'data-copy-id', ['req-1', SESSION]],
    ['문서 줄', <MetaDocsCatalog rows={[{ id: 1, type: 'skill', name: 'push', file_path: PATH, invocations: 1 }]} />, 'data-copy-path', [PATH]],
  ];

  it.each(cases)('%s', (_name, element, attr, expected) => {
    act(() => root.render(<MemoryRouter>{element}</MemoryRouter>));
    expect(values(attr)).toEqual(expected);
    act(() => setPrivacyMask(true));
    expect([...values('data-copy-id'), ...values('data-copy-path')]).toEqual([]);
  });
});
