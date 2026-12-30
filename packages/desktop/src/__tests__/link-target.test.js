/**
 * link-target.test.js — 링크와 놓은 파일이 어디로 가나.
 *
 * 단정: 우리 주소는 같은 창에서, 바깥 http(s) 는 브라우저로, 그 밖(파일·앱 주소)은 아무 데도 가지 않는다.
 */
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { linkTarget } from '../main/link-target.js';

const ORIGIN = 'http://127.0.0.1:4527';

describe('linkTarget', () => {
  it('우리 주소는 화면 주소로 바꾼다', () => {
    expect(linkTarget(`${ORIGIN}/sessions/a?turn=t-9#x`, ORIGIN)).toEqual({ kind: 'ours', route: '/sessions/a?turn=t-9#x' });
    expect(linkTarget(ORIGIN, ORIGIN)).toEqual({ kind: 'ours', route: '/' });
  });
  it.each(['https://github.com/gmoon92/claude-spyglass', 'http://example.com/', `${ORIGIN}7/docs`, 'http://127.0.0.1:4527@example.com/'])(
    '%s 는 브라우저로', (url) => { expect(linkTarget(url, ORIGIN)).toEqual({ kind: 'external' }); },
  );
  it.each(['file:///Users/a/b.pdf', 'javascript:alert(1)', 'vscode://file/a', 'smb://host/a', 'about:blank', 'data:text/html,x', ''])(
    '%s 는 막는다', (url) => { expect(linkTarget(url, ORIGIN)).toEqual({ kind: 'blocked' }); },
  );
  it('서버 주소가 없으면 우리 주소로 보지 않는다', () => {
    expect(linkTarget(`${ORIGIN}/docs`, null)).toEqual({ kind: 'external' });
    expect(linkTarget('about:blank', null)).toEqual({ kind: 'blocked' });
  });
});

describe('main.js 연결', () => {
  const main = readFileSync(path.join(import.meta.dir, '../main/main.js'), 'utf8');
  const body = /function createMainWindow\(\) \{([\s\S]*?)\n\}/.exec(main)?.[1] ?? '';
  it('새 창을 만들지 않고, 우리 주소는 같은 창에서 옮긴다', () => {
    const handler = /setWindowOpenHandler\(([\s\S]*?)\n  \}\);/.exec(body)?.[1] ?? '';
    expect(handler).not.toContain("'allow'");
    expect(handler).toMatch(/showRoute\(win, target\.route\)/);
    expect(handler).toMatch(/action: 'deny'/);
  });
  it('바깥 주소를 여는 곳은 external 로 판정된 것뿐이다', () => {
    expect(body.match(/shell\.openExternal/g)).toHaveLength(2);
    expect(body.match(/target\.kind === 'external'\) shell\.openExternal/g)).toHaveLength(2);
  });
});
