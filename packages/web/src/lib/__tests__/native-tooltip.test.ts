/** 풍선 가드 — 브라우저 기본 풍선(title 속성, SVG <title>)이 다시 들어오지 않게 한다. 설명은 data-tip 하나로 띄운다. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, it } from 'vitest';
import ts from 'typescript';

const SRC = join(__dirname, '../..');
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' || name === 'test-support' ? [] : sources(path);
    return name.endsWith('.tsx') ? [path] : [];
  });
}

const files = sources(SRC).map((path) => ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
const isDom = (tag: string): boolean => /^[a-z]/.test(tag);
function walk(node: ts.Node, see: (node: ts.Node) => void): void {
  see(node);
  ts.forEachChild(node, (child) => walk(child, see));
}

/** 부품 이름과 함수 — memo()·forwardRef() 로 감싼 것도 안쪽 함수를 본다. */
function components(file: ts.SourceFile): Array<[string, ts.FunctionLikeDeclaration]> {
  const out: Array<[string, ts.FunctionLikeDeclaration]> = [];
  walk(file, (node) => {
    if (ts.isFunctionDeclaration(node) && node.name) out.push([node.name.text, node]);
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const made = ts.isCallExpression(node.initializer) ? node.initializer.arguments[0] : node.initializer;
      if (made && (ts.isArrowFunction(made) || ts.isFunctionExpression(made))) out.push([node.name.text, made]);
    }
  });
  return out.filter(([name]) => !isDom(name));
}
/** 받은 prop 을 통째로 들고 있는 이름 — title 을 따로 꺼냈으면 거기에는 title 이 없다. */
function restOf(fn: ts.FunctionLikeDeclaration): string | null {
  const param = fn.parameters[0]?.name;
  if (!param) return null;
  if (ts.isIdentifier(param)) return param.text;
  if (!ts.isObjectBindingPattern(param) || param.elements.some((e) => (e.propertyName ?? e.name).getText() === 'title')) return null;
  return param.elements.find((e) => e.dotDotDotToken)?.name.getText() ?? null;
}
/** 받은 title 을 화면 요소까지 넘기는 부품({...rest}). 다른 부품을 거쳐 넘기는 것도 따라간다. */
function passing(): Set<string> {
  const out = new Set(['Link', 'NavLink']);
  const all = files.flatMap(components);
  for (let before = -1; before !== out.size;) {
    before = out.size;
    for (const [name, fn] of all) {
      const rest = restOf(fn);
      if (rest === null) continue;
      walk(fn, (node) => {
        if (!ts.isJsxSpreadAttribute(node) || node.expression.getText() !== rest) return;
        const tag = (node.parent.parent as ts.JsxOpeningLikeElement).tagName.getText();
        if (isDom(tag) || out.has(tag)) out.add(name);
      });
    }
  }
  return out;
}
const PASSING = passing();

/** 화면 요소와 PASSING 부품의 title 속성, {...{ title }} 펼침, <title> 요소. 다른 부품의 title prop 은 세지 않는다. */
function nativeTips(file: ts.SourceFile): string[] {
  const out: string[] = [];
  const at = (node: ts.Node): void => { out.push(`${relative(SRC, file.fileName)}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`); };
  const spreadsTitle = (node: ts.Node): boolean =>
    (ts.isObjectLiteralExpression(node) && node.properties.some((p) => p.name?.getText() === 'title')) || !!ts.forEachChild(node, (c) => spreadsTitle(c) || undefined);
  walk(file, (node) => {
    if (!ts.isJsxOpeningElement(node) && !ts.isJsxSelfClosingElement(node)) return;
    const tag = node.tagName.getText();
    if (tag === 'title') at(node);
    if (!isDom(tag) && !PASSING.has(tag)) return;
    for (const a of node.attributes.properties) {
      if (ts.isJsxAttribute(a) ? a.name.getText() === 'title' : spreadsTitle(a.expression)) at(a);
    }
  });
  return out;
}

it('title 을 화면 요소까지 넘기는 부품을 안다', () => {
  expect([...PASSING]).toEqual(expect.arrayContaining(['Tab', 'FilterButton', 'CloseButton', 'Link']));
});

it('브라우저 기본 풍선을 쓰지 않는다', () => {
  expect(files.flatMap(nativeTips)).toEqual([]);
});
