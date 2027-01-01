/** wall-words.test.ts — 막힌 것의 이름과 풀이를 언어 파일의 글로 고르는지 본다. */
import { describe, expect, it } from 'vitest';
import { LANGS, msg, type Lang } from '../../test-support/locales';
import { WALL_HELP, wallWords } from '../wall-words';

const speak = (lang: Lang) => (key: string, vars: Record<string, unknown> = {}): string => {
  const text = msg(lang, key);
  if (text === undefined) throw new Error(`${lang} 에 없다: ${key}`);
  return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(vars[name]));
};
const ko = speak('ko');

describe('wallWords', () => {
  it.each(LANGS)('%s — 풀이가 있는 오류는 모두 이름과 뜻이 있다', (lang) => {
    for (const key of Object.keys(WALL_HELP)) {
      const words = wallWords(speak(lang), key, 'Bash');
      expect(words.name).not.toBe('');
      expect(words.means).not.toBe('');
    }
  });

  it('넣을 줄이 있는 오류는 그 줄이 할 일이고, 나머지는 할 일만 준다', () => {
    const read = wallWords(ko, 'edit-before-read', 'Edit');
    expect(read).toMatchObject({ name: '읽지 않은 파일 수정 시도', line: expect.stringContaining('`Read`') });
    expect(read.todo).toBe(read.line);
    expect(wallWords(ko, 'disk-full', 'Bash')).toMatchObject({ todo: '디스크 공간을 확보하세요.', line: null });
    expect(wallWords(ko, 'timed-out', 'Bash')).toMatchObject({ todo: null, line: null });
  });

  it.each([
    ['Bash', '명령 실행 오류'],
    ['NotebookEdit', '파일 수정 오류'],
    ['mcp__claude-in-chrome__navigate', '브라우저 오류'],
    ['mcp__my_notes__read_page', 'my notes 연결 오류'],
    ['SendMessage', 'SendMessage 오류'],
    ['constructor', 'constructor 오류'],
  ])('풀이가 없으면 도구로 부른다: %s', (tool, name) => {
    expect(wallWords(ko, null, tool)).toEqual({ name, means: null, todo: null, line: null });
  });

  it('이 판이 모르는 열쇠도 도구로 부른다', () => {
    expect(wallWords(ko, 'made-later', 'Read').name).toBe('파일 읽기 오류');
  });
});
