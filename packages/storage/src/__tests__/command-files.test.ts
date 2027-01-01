/** 명령의 글에서 그 파일을 다루는 줄 가르기(K25). 명령은 모두 지어냈다. */
import { expect, it } from 'bun:test';
import { linesForFile } from '../queries/command-files';

const LINE = 'const shipping = freeFrom(total)';
const PATH = '/repo/src/cart.js';
const finds = (command: string, cwd: string | null = '/repo'): boolean => linesForFile(command, cwd, { path: PATH, isSame: (p) => p === PATH }).includes(LINE);
const doc = (opener: string, body = LINE): string => `${opener} <<'E'\n${body}\nE`;
const code = (...body: string[]): string => doc('python3 -', [...body, LINE, "'''"].join('\n'));

it('경로를 끝까지 풀어 그 파일이면 그 줄을 댄다', () => {
  const commands = [
    doc('cat > src/cart.js'), doc('cd src && cat > cart.js'), doc('Q=/repo/src; cat > "$Q/cart.js"'), `S=/repo\nT=$S/src\n${doc('tee $T/cart.js')}`,
    `(cd /x && ls)\n${doc('cat > src/cart.js')}`, `sed -i '' 's/a/\\\n${LINE}\n/' src/cart.js`,
    code("p='src/cart.js'", "open(p).read().replace('x','''"), code("W='/repo/src/'", "open(W+'cart.js','w').write('''"), code("W='/repo'", "open(f'{W}/src/cart.js').write('''"),
  ];
  expect(commands.filter((c) => !finds(c))).toEqual([]);
  expect(finds(doc('cat > cart.js'), '/repo/src')).toBe(true);
});

it('이름만 같은 다른 파일과 풀 수 없는 경로는 대지 않는다', () => {
  const commands = [
    doc('cat > lib/cart.js'), doc('cat > src/cart.js.bak'), doc('cat > src/old-cart.js'), doc('cat > {src,lib}/cart.js'), doc('cat > "$Q/cart.js"'), doc('for d in a src; do cat > $d/cart.js'),
    `cd /x\n${doc('cat > src/cart.js')}`, `cd "$(mktemp -d)"\n${doc('cat > src/cart.js')}`, code("open(W+'src/cart.js').write('''"), code("open(os.path.join(W, 'src/cart.js')).write('''"),
  ];
  expect(commands.filter((c) => finds(c))).toEqual([]);
  expect(finds(doc('cat > src/cart.js'), null)).toBe(false);
});

it('다른 파일에 들어갈 글 속의 이름과 그 글의 줄은 이 파일의 것이 아니다', () => {
  expect(finds(doc('cat > mail.txt', `src/cart.js 를 고쳤다\n${LINE}`))).toBe(false);
  expect(finds(`${doc('cat > a.js')}\n${doc('cat > src/cart.js', 'let other = 1')}`)).toBe(false);
});
