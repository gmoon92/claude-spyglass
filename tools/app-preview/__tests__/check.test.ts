import { describe, expect, test } from 'bun:test';
import { colorsIn, envsOf, findInCode, findInCss, nearest, readValues, scanCss } from '../check.cjs';

const found = (css: string, known: string[] = []) => findInCss(scanCss(css, 'a.css'), new Set(known)).map((f: { kind: string; text: string; line: number }) => `${f.kind} ${f.text} ${f.line}`);

describe('값 파일', () => {
  test('이름의 앞말로 종류를 가르고, 봐줄 값은 주석에서 읽는다', () => {
    const v = readValues(':root { --color-ink: #111; --radius-card: 12px; --space-2: 8px; --text-body: 13px; --shade: rgb(0 0 0 / 20%); --wide: 40px }\n/* check-allow space 0 1px */\n/* check-allow color transparent */');
    expect(v.values.map((x: { name: string; kind: string | null }) => `${x.name} ${x.kind}`)).toEqual(['--color-ink color', '--radius-card radius', '--space-2 space', '--text-body text', '--shade color', '--wide null']);
    expect(v.allowed).toEqual([{ kind: 'space', text: '0' }, { kind: 'space', text: '1px' }, { kind: 'color', text: 'transparent' }]);
  });
  test('그림에 쓸 색의 목록을 따로 읽는다', () => { expect(readValues('/* check-pictures #123456 rgba(1, 2, 3, .5) */').pictures).toEqual(['#123456', 'rgba(1, 2, 3, .5)']); });
  test('모르는 종류를 봐달라고 하면 말한다', () => { expect(() => readValues('/* check-allow margin 1px */')).toThrow('margin'); });
});

describe('적힌 CSS', () => {
  test('색, 모서리, 간격, 글자 크기를 줄과 함께 찾는다', () => {
    expect(found('.a {\n  color: #123456;\n  border-radius: 7px 50%;\n  margin: 0 auto -3px;\n  font: 600 15px/1.4 sans-serif;\n  width: 99px;\n}')).toEqual(['color #123456 2', 'radius 7px 3', 'radius 50% 3', 'space 0 4', 'space 3px 4', 'text 15px 5']);
  });
  test('주석, 주소, 글 안의 것은 세지 않는다', () => {
    expect(found('/* color: #fff */ .a { content: "#fff 3px"; background: url("a#abc.png") }')).toEqual([]);
  });
  test('그러데이션과 그림자의 색도 센다. 색 이름인지는 브라우저가 가른다', () => {
    expect(colorsIn('linear-gradient(#abc, rgb(1 2 3 / 40%) 50%)')).toEqual([{ text: '#abc' }, { text: 'rgb(1 2 3 / 40%)' }]);
    expect(colorsIn('1px solid white')).toEqual([{ text: 'solid', word: true }, { text: 'white', word: true }]);
    expect(colorsIn('inherit currentColor var(--x) none')).toEqual([]);
    expect(colorsIn('light-dark(#111, #eee)')).toEqual([{ text: '#111' }, { text: '#eee' }]);
  });
  test('제 변수에 담아 쓴 길이는 쓰인 종류로 따라가 적힌 줄에서 센다', () => {
    expect(found('.a { --gap: 13px;\n --w: 300px; --inner: calc(var(--gap) + 2px) }\n.b { padding: var(--inner); width: var(--w) }')).toEqual(['space 13px 1', 'space 2px 2']);
  });
  test('값 파일의 변수를 쓴 것은 통과한다', () => { expect(found('.a { gap: var(--space-2); color: var(--color-ink) }', ['--space-2', '--color-ink'])).toEqual([]); });
  test('안에 넣은 규칙과 마지막 ; 가 없는 것도 읽는다', () => { expect(found('.a { &:hover { gap: 5px }\n @media (width > 9px) { gap: 6px } }')).toEqual(['space 5px 1', 'space 6px 2']); });
});

describe('js 와 html 의 색', () => {
  const code = (text: string, file: string) => findInCode(text, file).map((f: { text: string; line: number }) => `${f.text} ${f.line}`);
  test('따옴표 안의 색만. 주석과 번호는 아니다', () => {
    expect(code(`// '#aaa'\nconst a = ['#3366cc', "rgba(1, 2, 3, .5)"]; c.fillStyle = \`#fff\`;\nconst b = '#298 고치기', d = 'see #123', e = \`rgb(\${r},1,1)\`;`, 'a.js')).toEqual(['#3366cc 2', 'rgba(1, 2, 3, .5) 2', '#fff 2']);
  });
  test('html 은 style 칸과 style 속성을 CSS 로 읽는다', () => {
    const all = findInCode('<a href="#abc">\n<style>\n.a { gap: 5px }\n</style>\n<i style="padding: 3px; color: #010203">\n<path fill="#040506"/>', 'a.html');
    expect(all.map((f: { kind: string; text: string; line: number }) => `${f.kind} ${f.text} ${f.line}`).sort()).toEqual(['color #010203 5', 'color #040506 6', 'space 3px 5', 'space 5px 3']);
  });
});

test('가장 가까운 값. 길이는 같은 단위끼리, 색은 눈에 가까운 것', () => {
  const base = [{ name: '--space-2', key: '8px' }, { name: '--space-3', key: '12px' }];
  expect(nearest('space', '13px', base)?.name).toBe('--space-3');
  expect(nearest('space', '5%', base)).toBe(null);
  expect(nearest('color', '250,10,10,1', [{ name: '--color-a', key: '0,0,0,1' }, { name: '--color-b', key: '255,0,0,1' }])?.name).toBe('--color-b');
});

test('어두운 쪽은 그 테마의 밝은 쪽과 뼈대를 물려받고, 다른 테마의 것은 받지 않는다', () => {
  const { values } = readValues(':root { --space-1: 4px } [data-theme=a] { --bg: #fff; --ink: #000 } [data-theme=a][data-mode=dark] { --bg: #111 } [data-theme=b] { --bg: #eee }');
  const dark = envsOf(values).find((e: { scope: string }) => e.scope.includes('dark'));
  expect(Object.fromEntries(dark.vars)).toEqual({ '--space-1': '4px', '--bg': '#111', '--ink': '#000' });
});
