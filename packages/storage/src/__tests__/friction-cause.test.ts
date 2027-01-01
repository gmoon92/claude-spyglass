/**
 * 도구 실패의 흔한 까닭 — classifyFailure·repeatCause
 *
 * 처방이 틀리면 화면 전체를 믿지 못하게 되므로, 맞는 모양을 잡는 것만큼 애매한 것을 놓아주는지를 본다.
 */
import { describe, it, expect } from 'bun:test';
import { classifyFailure, repeatCause, repeatHint } from '../queries/friction-cause';
import { summarizeFriction } from '../queries/friction';

const TRACE = 'Traceback (most recent call last):\n  File "<stdin>", line 3, in <module>\n    print(row["name"])\n          ~~~^^^^^^^^';

describe('classifyFailure', () => {
  it.each([
    ['ls', 'Exit code 1\nls: notes/today.md: No such file or directory'],
    ['셸이 못 찾은 명령 경로', 'Exit code 127\n(eval):2: no such file or directory: ./run.sh'],
    ['cd', 'Exit code 1\n(eval):cd:1: no such file or directory: ../demo-app'],
    ['Read 도구', 'File does not exist. Note: your current working directory is /Users/someone/demo-app.'],
    ['파이썬이 연 파일', `Exit code 1\n${TRACE}\nFileNotFoundError: [Errno 2] No such file or directory: 'rows.json'`],
    ['파이썬 스크립트 자체', "Exit code 2\npython3: can't open file '/Users/someone/demo-app/a.py': [Errno 2] No such file or directory"],
    ['node', "Exit code 1\nError: ENOENT: no such file or directory, open 'a.json'"],
  ])('없는 파일·폴더 — %s', (_name, error) => {
    expect(classifyFailure(error)?.kind).toBe('missing-path');
  });

  it('셸이 별표에 맞는 파일을 못 찾음 — 근거 줄을 함께 준다', () => {
    expect(classifyFailure('Exit code 1\n(eval):1: no matches found: --include=*.ts'))
      .toEqual({ kind: 'no-glob-match', line: '(eval):1: no matches found: --include=*.ts' });
  });

  it.each([
    ['없는 항목', "KeyError: 'name'"],
    ['JSON 이 아님', 'json.decoder.JSONDecodeError: Expecting value: line 1 column 1 (char 0)'],
  ])('읽은 데이터가 예상과 다름 — %s', (_name, line) => {
    expect(classifyFailure(`Exit code 1\n${TRACE}\n${line}`)).toEqual({ kind: 'unexpected-data', line });
  });

  it.each([
    ['까닭이 제각각인 예외', `Exit code 1\n${TRACE}\nAssertionError: 3`],
    ['호출 자취 없이 찍힌 예외 이름', "Exit code 1\nKeyError: 'name'"],
    ['종료 코드만', 'Exit code 1'],
    ['빈 글', ''],
    ['오류문을 인용한 줄', 'Exit code 1\nnotes.md:3: "ls: a: No such file or directory" 라고 나온다'],
    ['뒤에 다른 출력이 길게 이어진 앞쪽 오류', 'Exit code 7\nls: a: No such file or directory\n1\n2\n3\n4'],
  ])('모르면 null — %s', (_name, error) => {
    expect(classifyFailure(error)).toBeNull();
  });

  it('까닭 앞의 경로가 길면 앞을 줄여 200자 안에 까닭을 남긴다', () => {
    const line = `/Users/someone/${'deep/'.repeat(50)}python3: can't open file 'a.py': [Errno 2] No such file or directory`;
    const cut = classifyFailure(`Exit code 2\n${line}`)?.line ?? '';
    expect(cut).toHaveLength(200);
    expect(cut).toStartWith('…');
    expect(cut).toEndWith("python3: can't open file 'a.py': [Errno 2] No such file or directory");
  });

  it('까닭이 앞에 있으면 긴 줄은 뒤를 자른다', () => {
    const line = `(eval):1: no matches found: ${'long/'.repeat(50)}*.md`;
    expect(classifyFailure(line)?.line).toBe(line.slice(0, 200));
  });

  it('끝쪽에 까닭이 둘이면 마지막 것', () => {
    expect(classifyFailure('Exit code 1\n(eval):1: no matches found: *.md\nls: a: No such file or directory')?.kind).toBe('missing-path');
  });
});

describe('repeatCause', () => {
  const missing = (f: string) => `Exit code 1\nls: ${f}: No such file or directory`;
  const glob = 'Exit code 1\n(eval):1: no matches found: *.md';

  it('가장 많이 되풀이된 까닭과 그 횟수, 그 까닭의 마지막 오류 줄', () => {
    expect(repeatCause([missing('a'), 'Exit code 1', missing('b'), glob]))
      .toEqual({ kind: 'missing-path', count: 2, line: 'ls: b: No such file or directory' });
  });
  it('한 번씩뿐이면 되풀이된 까닭이 아니다', () => {
    expect(repeatCause([missing('a'), glob, 'Exit code 1'])).toBeNull();
  });
  it('횟수가 같으면 나중 것', () => {
    expect(repeatCause([missing('a'), missing('b'), glob, glob])?.kind).toBe('no-glob-match');
  });
});

describe('repeatHint', () => {
  const hint = (error: string, description?: string) => repeatHint([{ error, description }]);

  it('앞이나 가운데를 줄여도 잘린 키가 남지 않는다', () => {
    for (let n = 0; n < 300; n++) {
      const line = `error: ${'a '.repeat(n)}sk-sample-not-real-0123456789 ${'b '.repeat(40)}: No such file or directory`;
      for (const text of [hint(line)!.text, classifyFailure(line)!.line]) expect(text).not.toMatch(/sample|real|0123|6789/);
    }
  });

  it('종료 번호뿐인 첫 줄과 호출 자취 머리를 건너뛰고 오류로 보이는 마지막 줄', () => {
    expect(hint('Exit code 1\nerror: first\nok\nfatal: not a git repository\ndone', '상태 보기')).toEqual({ from: 'error', text: 'fatal: not a git repository' });
    expect(hint('Exit code 1\nTraceback (most recent call last):\n  File "a.py", line 1\nTypeError: bad operand')).toEqual({ from: 'error', text: 'TypeError: bad operand' });
  });
  it('첫 줄이 오류면 그 줄, 오류로 보이는 줄이 없으면 종료 번호가 아닌 첫 줄', () => {
    expect(hint('Error: quota exceeded\nretry failed')?.text).toBe('Error: quota exceeded');
    expect(hint('[navigate] ok\n[click] Error: no such element')?.text).toBe('[click] Error: no such element');
    expect(hint('Tab 1 is not in the group.\nPick another')?.text).toBe('Tab 1 is not in the group.');
  });
  it('「실패 0」 요약이나 파일 이름에 든 낱말은 오류가 아니다 — 설명으로 넘어간다', () => {
    expect(hint('Exit code 1\nFAIL 0, WARN 0\n0 errors\nsrc/error-page.ts\nmissing.md', '검사 돌리기')).toEqual({ from: 'description', text: '검사 돌리기' });
  });
  it('콜론이 붙은 예외 이름은 파일 이름이 아니다', () => {
    expect(hint('Exit code 1\nsubprocess.Error: bad\nout.txt')?.text).toBe('subprocess.Error: bad');
  });
  it('긴 줄은 앞뒤를 남긴다 — 긴 경로 뒤의 까닭이 잘리지 않는다', () => {
    const text = hint(`Exit code 1\nerror: /${'a/'.repeat(300)}x: permission denied`)!.text;
    expect(text).toHaveLength(200);
    expect(text).toMatch(/^error: \/a.*….*: permission denied$/);
  });
  it('빈칸 없이 아주 긴 줄도 바로 끝난다', () => {
    const t0 = performance.now();
    hint(`Exit code 1\n${'x'.repeat(30_000)}\nerror${'y'.repeat(30_000)}`);
    expect(performance.now() - t0).toBeLessThan(100);
  });
  it('색 코드는 빼고 200자까지', () => {
    expect(hint('Exit code 1\n\u001b[31merror\u001b[0m: bad')?.text).toBe('error: bad');
    expect(hint(`Exit code 1\nerror: ${'x'.repeat(500)}`)?.text).toHaveLength(200);
  });
  it('마지막 실패에 오류 줄이 없으면 앞 실패에서 찾고, 아무것도 없으면 null', () => {
    expect(repeatHint([{ error: 'Exit code 1\nerror: bad' }, { error: 'Exit code 1', description: '보기' }])).toEqual({ from: 'error', text: 'error: bad' });
    expect(repeatHint([{ error: 'Exit code 1' }, { error: '' }])).toBeNull();
  });
});

describe('summarizeFriction — causes', () => {
  const event = (i: number, error: string, description?: string) => ({
    event_id: `e${i}`, event_type: 'PostToolUseFailure', session_id: 's1', timestamp: i * 1000,
    payload: JSON.stringify({ tool_name: 'Bash', error, tool_input: { command: 'x', description } }),
  }) as Parameters<typeof summarizeFriction>[0][number];
  const events = ['a', 'b', 'c'].map((f, i) => event(i, `Exit code 1\nls: ${f}: No such file or directory`));

  it('켜면 묶음에 까닭이 붙고, 그 밖의 값은 켜지 않은 것과 같다', () => {
    const plain = summarizeFriction(events);
    const { repeated_failures: [{ cause, hint, ...run }], ...rest } = summarizeFriction(events, { causes: true });
    expect(cause).toEqual({ kind: 'missing-path', count: 3, line: 'ls: c: No such file or directory' });
    expect({ ...rest, repeated_failures: [run] }).toEqual(plain);
    expect(hint).toBeNull(); // 아는 까닭이 있으면 그것만 보인다
    expect(plain.repeated_failures[0]).not.toHaveProperty('cause');
    expect(plain.repeated_failures[0]).not.toHaveProperty('hint');
  });

  it('아는 까닭이 없으면 단서를 준다', () => {
    const run = (error: string) => summarizeFriction([1, 2, 3].map((i) => event(i, error, '작업 상태 보기')), { causes: true }).repeated_failures[0];
    expect(run('Exit code 2\nerror: bad flag')).toMatchObject({ cause: null, hint: { from: 'error', text: 'error: bad flag' } });
    expect(run('Exit code 2')).toMatchObject({ cause: null, hint: { from: 'description', text: '작업 상태 보기' } });
  });
});
