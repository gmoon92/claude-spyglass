/**
 * pane.test.tsx — 모든 화면이 함께 쓰는 틀
 *
 * 수천 줄 목록, 키, 상세 한 벌(문장·할 일·가운데·단추·자세히), 온 곳으로 돌아가기, 생김새를 이름으로만 쓰는지 본다.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, useState, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { useKeyboardShortcuts } from '../../../app/use-keyboard-shortcuts';
import { useBack, useLeave, useStay } from '../../../app/window/use-return';
import { setPrivacyMask } from '../../../lib/privacy-mask';
import { DRAW_ALL, LINE_HEIGHT, ROW_HEIGHT, drawnRows, scrollToRow } from '../pane-window';
import { PaneScreen, type PaneDetail, type PaneScreenProps } from '../PaneScreen';
import { PaneBars, PaneChoices, PaneCode, PaneSay } from '../PaneMiddle';
import { PaneRows, type PaneRow } from '../PaneRows';
import { usePaneToast } from '../use-pane-toast';

const WEB = join(__dirname, '../../../..');
const CSS = readFileSync(join(WEB, 'assets/css/window.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rows = (n: number, prefix = 'r'): { id: string; name: string; why: string }[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, name: `이름 ${i}`, why: '답이 와 있음' }));

describe('그릴 줄', () => {
  it('짧으면 모두, 길면 보이는 줄과 위아래 몇 줄만', () => {
    expect(drawnRows(DRAW_ALL, 0, 600, 0)).toHaveLength(DRAW_ALL);
    const drawn = drawnRows(5000, 1000 * ROW_HEIGHT, 650, 1004);
    expect(drawn.length).toBeLessThan(40);
    for (let i = 1000; i < 1010; i += 1) expect(drawn).toContain(i);
  });
  it('고른 줄은 멀리 있어도 남는다. 끝을 넘어 스크롤돼 있어도 깨지지 않는다', () => {
    expect(drawnRows(5000, 1000 * ROW_HEIGHT, 650, 3)[0]).toBe(3);
    expect(drawnRows(5000, 1000 * ROW_HEIGHT, 650, 4999).at(-1)).toBe(4999);
    expect(drawnRows(100, 9000 * ROW_HEIGHT, 650, -1)).toEqual([]);
  });
  it('보이는 줄로는 움직이지 않고, 가려진 줄은 다 보일 만큼만 움직인다', () => {
    expect(scrollToRow(130, 100, 600)).toBe(100);
    expect(scrollToRow(65, 100, 600)).toBe(65);
    expect(scrollToRow(650, 100, 600)).toBe(115);
  });
  it('줄 높이가 CSS 와 같다', () => {
    expect(CSS).toMatch(new RegExp(`\\.pane \\.pane-row \\{[^}]*height: ${ROW_HEIGHT}px`));
    expect(CSS).toMatch(new RegExp(`\\.pane \\.pane-line \\{[^}]*min-height: ${LINE_HEIGHT}px`));
  });
});

describe('틀', () => {
  let container: HTMLDivElement;
  let root: Root;
  const q = <E extends HTMLElement>(s: string): E | null => document.querySelector<E>(s);
  const press = (key: string, init: KeyboardEventInit = {}, at: EventTarget = document.activeElement ?? document): void => {
    act(() => { at.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })); });
  };
  const selectedRow = (): string | null => q('.pane-row[aria-current]')?.dataset.listRow ?? null;

  type Extra = Partial<Omit<PaneScreenProps, 'detail'>> & { detail?: (id: string | null) => PaneDetail | null };
  function Screen({ detail = (id) => ({ head: `문장 ${id}` }), ...extra }: Extra): ReactElement {
    const items = extra.items ?? rows(3);
    const [selected, setSelected] = useState<string | null>(items[0]?.id ?? null);
    useKeyboardShortcuts({ helpOpen: false, onToggleHelp: () => {}, onCloseHelp: () => {}, feedSearch: false });
    return <PaneScreen {...extra} items={items} selected={selected} onSelect={(id) => { extra.onSelect?.(id); setSelected(id); }} detail={detail(selected)} />;
  }
  const show = (props: Extra = {}): void => act(() => root.render(<Screen {...props} />));

  beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
  beforeEach(() => {
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  it('대화 5,000개에서도 보이는 만큼만 그린다', () => {
    show({ items: rows(5000) });
    expect(document.querySelectorAll('.pane-row').length).toBeLessThan(60);
    expect(q('.pane-rows')!.style.height).toBe(`${5000 * ROW_HEIGHT}px`);
  });

  it('↑↓ 로 고르고 끝에서 멈춘다. 초점이 목록에 있으면 고른 줄을 따라간다', () => {
    show();
    press('ArrowUp');
    expect(selectedRow()).toBe('r0');
    act(() => q('[data-list-row="r0"]')!.focus());
    press('ArrowDown');
    press('ArrowDown');
    press('ArrowDown');
    expect(selectedRow()).toBe('r2');
    expect((document.activeElement as HTMLElement).dataset.listRow).toBe('r2');
    expect(q('.pane-detail h1')!.textContent).toBe('문장 r2');
  });

  describe('고른 줄 데려오기', () => {
    const draw = (items: ReturnType<typeof rows>, selected: string): void =>
      act(() => root.render(<PaneScreen items={items} selected={selected} onSelect={() => {}} detail={{ head: 'h' }} />));
    const top = (): number => q('.pane-list')!.scrollTop;
    const seen = (id: string): boolean => {
      const at = Number(id.slice(1)) * ROW_HEIGHT - top();
      return at >= 0 && at + ROW_HEIGHT <= 700 && q(`[data-list-row="${id}"]`) !== null;
    };
    let height: { mockRestore: () => void; mockReturnValue: (n: number) => unknown };
    beforeEach(() => { height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(700); });
    afterEach(() => height.mockRestore());

    it('처음 그릴 때부터 보인다. 그 둘레의 줄도 함께 그린다', () => {
      draw(rows(5000), 'r3000');
      expect(seen('r3000')).toBe(true);
      expect(seen('r2995')).toBe(true);
    });
    it('목록이 늦게 오거나 그 줄이 늦게 와도 보인다', () => {
      draw([], 'r3000');
      draw(rows(100), 'r3000');
      expect(top()).toBe(0);
      draw(rows(5000), 'r3000');
      expect(seen('r3000')).toBe(true);
    });
    it('접힌 줄에 다녀와도 다시 데려온다', () => {
      const fold = { label: '답이 와 있는 대화', open: true, onToggle: () => {}, items: rows(1, 'f') };
      const go = (selected: string): void => act(() => root.render(<PaneScreen items={rows(200)} fold={fold} selected={selected} onSelect={() => {}} detail={{ head: 'h' }} />));
      go('r0');
      go('f0');
      q('.pane-list')!.scrollTop = 9000;
      go('r0');
      expect(seen('r0')).toBe(true);
    });
    it('한 번 데려온 뒤에는 새 줄이 들어와도 사람이 보던 자리를 옮기지 않는다', () => {
      draw(rows(5000), 'r3000');
      q('.pane-list')!.scrollTop = 130;
      draw([...rows(3, 'new'), ...rows(5000)], 'r3000');
      expect(top()).toBe(130);
    });
  });

  it('Tab 으로 들어가는 줄은 하나다', () => {
    show();
    expect(document.querySelectorAll('.pane-row[tabindex="0"]')).toHaveLength(1);
  });

  it('Enter 는 으뜸 단추다. 고른 줄에 초점이 있어도 같고, 누르고 있어도 한 번이다. 못 누를 때는 안 눌린다', () => {
    const run = vi.fn();
    show({ detail: () => ({ head: 'h', action: { label: '복사', run } }) });
    press('Enter', {}, q('[data-list-row="r0"]')!);
    press('Enter', { repeat: true }, document);
    expect(run).toHaveBeenCalledTimes(1);
    show({ detail: () => ({ head: 'h', action: { label: '복사', run, disabled: true } }) });
    press('Enter', {}, document);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it.each(['BUTTON', 'SUMMARY'])('옆 메뉴처럼 목록 밖의 %s 을 누른 뒤라도 ↓ 로 줄을 고르면 Enter 는 으뜸 단추다', (tag) => {
    const run = vi.fn();
    show({ detail: () => ({ head: 'h', action: { label: '읽기', run } }) });
    const outside = document.body.appendChild(document.createElement(tag));
    outside.tabIndex = 0;
    outside.focus();
    press('Enter', {}, document.activeElement!);
    expect(run).not.toHaveBeenCalled();
    press('ArrowDown', {}, document.activeElement!);
    expect(document.activeElement === outside).toBe(false);
    press('Enter', {}, document.activeElement!);
    expect(run).toHaveBeenCalledTimes(1);
    outside.remove();
  });

  it('보낼 말의 빈칸이 비어 있으면 그 칸으로 가고, 채우면 그 칸에서 Enter 로 눌린다', () => {
    const run = vi.fn();
    const withBlank = (value: string) => () => ({ head: 'h', middle: <PaneSay text="파일은 " blank={{ value, placeholder: '폴더 이름', onChange: () => {} }} after=" 안에 있어" />, action: { label: '복사', run } });
    show({ detail: withBlank(' ') });
    act(() => q('.pane-btn')!.click());
    expect(run).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(q('.pane-box input'));
    show({ detail: withBlank('reports') });
    press('Enter');
    expect(run).toHaveBeenCalledTimes(1);
    press('ArrowDown');
    expect(selectedRow()).toBe('r0');
    press('Escape');
    expect(document.activeElement).toBe(document.body);
  });

  it('Space 로 「자세히」를 펼치고, 다른 줄로 가면 접혀 있다', () => {
    show({ detail: () => ({ head: 'h', more: { lead: '두 번 찾았습니다', code: 'ENOENT', links: [{ label: '치우기', run: () => {} }] } }) });
    expect(q('.pane-more')).toBeNull();
    press(' ', {}, document);
    expect(q('.pane-more')!.textContent).toBe('두 번 찾았습니다ENOENT치우기');
    press('ArrowDown', {}, document);
    expect(q('.pane-more')).toBeNull();
  });

  it.each([[2, '자세한 글'], [31, '자세한 글긴 제목']])('제목이 줄 높이 31px 에서 %spx 넘치면 「자세히」는 「%s」이다', (over, said) => {
    const styles = getComputedStyle;
    vi.stubGlobal('getComputedStyle', (el: Element) => (el.tagName === 'H1' ? { lineHeight: '31.2px' } : styles(el)));
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(62);
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(62 + over);
    show({ detail: () => ({ head: '긴 제목', more: { lead: '자세한 글' } }) });
    press(' ', {}, document);
    const text = q('.pane-more')!.textContent;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    expect(text).toBe(said);
  });

  it('Esc 는 「자세히」, 온 곳, 접힌 줄 차례로 닫는다', () => {
    const back = vi.fn(), onToggle = vi.fn();
    const fold = { label: '답이 와 있는 대화', open: true, onToggle, items: rows(1, 'f') };
    const detail = (): PaneDetail => ({ head: 'h', more: { lead: '자세한 글' } });
    show({ detail, fold, back: { label: '지금', run: back } });
    press(' ', {}, document);
    press('Escape');
    expect(q('.pane-more')).toBeNull();
    expect(back).not.toHaveBeenCalled();
    press('Escape');
    expect(back).toHaveBeenCalledTimes(1);
    expect(onToggle).not.toHaveBeenCalled();
    show({ detail, fold });
    press('Escape');
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('접힌 줄은 펼친 뒤에만 그리고, ↓ 로 이어서 간다', () => {
    const fold = { label: '답이 와 있는 대화', onToggle: () => {}, items: rows(2, 'f') };
    show({ fold: { ...fold, open: false } });
    expect(q('[data-list-row="f0"]')).toBeNull();
    show({ fold: { ...fold, open: true } });
    for (let i = 0; i < 3; i += 1) press('ArrowDown', {}, document);
    expect(selectedRow()).toBe('f0');
  });

  it('⌫ 는 고른 줄을 치운다. 글을 치는 칸에서는 아니다', () => {
    const onRemove = vi.fn();
    show({ onRemove, search: { value: '', placeholder: '찾기', onChange: () => {} } });
    press('Backspace', {}, q('.pane-field')!);
    expect(onRemove).not.toHaveBeenCalled();
    press('Backspace', {}, document);
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('찾는 칸에서 ↑↓ 로 고르고, Enter 와 Esc 는 칸을 떠난다', () => {
    const run = vi.fn();
    const search = { value: '', placeholder: '찾기', onChange: () => {} };
    show({ search: { ...search, focusSignal: 0 }, detail: () => ({ head: 'h', action: { label: '복사', run } }) });
    show({ search: { ...search, focusSignal: 1 }, detail: () => ({ head: 'h', action: { label: '복사', run } }) });
    const input = q<HTMLInputElement>('[data-pane-search]')!;
    expect(document.activeElement).toBe(input);
    press('ArrowDown');
    expect(selectedRow()).toBe('r1');
    expect(document.activeElement).toBe(input);
    press('Enter');
    expect(document.activeElement).not.toBe(input);
    expect(run).not.toHaveBeenCalled();
    act(() => input.focus());
    press('Escape');
    expect(document.activeElement).not.toBe(input);
  });

  it('한글을 치는 중에는 찾지 않고, 마치면 한 번 찾는다', () => {
    const onChange = vi.fn();
    show({ search: { value: '', placeholder: '찾기', onChange } });
    const input = q<HTMLInputElement>('[data-pane-search]')!;
    const type = (value: string, isComposing: boolean): void => act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing }));
    });
    type('하', true);
    expect(onChange).not.toHaveBeenCalled();
    expect(input.value).toBe('하');
    act(() => { input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '하' })); });
    expect(onChange.mock.calls).toEqual([['하']]);
  });

  it('묶음을 고르는 칸의 ↑↓ 는 빼앗지 않는다', () => {
    const onChange = vi.fn();
    show({ groups: { value: 'fix', label: '무엇을 볼까요', options: [{ value: 'fix', label: '고칠 것' }, { value: 'good', label: '잘 불린 문서' }], onChange } });
    const select = q<HTMLSelectElement>('.pane-pick select')!;
    press('ArrowDown', {}, select);
    expect(selectedRow()).toBe('r0');
    act(() => { select.value = 'good'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(onChange).toHaveBeenCalledWith('good');
  });

  it('할 일이 없으면 목록 칸 없이 한 문장이다. 읽는 중에는 빈 채로 둔다', () => {
    show({ items: [], detail: () => null });
    expect(q('.pane')!.textContent).toBe('');
    show({ items: [], detail: () => null, empty: { head: '지금 할 일이 없습니다', alone: true }, fold: { label: '답이 와 있는 대화', open: false, onToggle: () => {}, items: [] } });
    expect(q('.pane-list')).toBeNull();
    expect(q('.pane-none')!.textContent).toBe('지금 할 일이 없습니다답이 와 있는 대화');
    show({ items: [], detail: () => null, empty: { head: '고칠 문서가 없습니다' } });
    expect(q('.pane-list')).not.toBeNull();
    expect(q('.pane-detail h1')!.textContent).toBe('고칠 문서가 없습니다');
  });

  it('으뜸 단추는 하나다. 딸린 한 줄은 단추 아래에 붙고, 단추가 없으면 그 자리에 선다', () => {
    show({ detail: () => ({ head: 'h', todo: 't', note: 'n', action: { label: 'a', run: () => {} }, links: [{ label: 'l', run: () => {} }] }) });
    expect(document.querySelectorAll('.pane-btn')).toHaveLength(1);
    expect(q('.pane-detail > div')!.textContent).toBe('htaln');
    show({ detail: () => ({ head: 'h', todo: 't', note: 'n', links: [{ label: 'l', run: () => {} }] }) });
    expect(q('.pane-detail > div')!.textContent).toBe('htnl');
  });

  it('줄을 오른쪽으로 눌러 복사할 번호와 경로가 붙고, 가리는 동안에는 빠진다', () => {
    const near = (name: string, attr: string): string | null =>
      [...document.querySelectorAll('.pane-row, .pane-line')].find((x) => x.textContent?.startsWith(name))!.closest(`[${attr}]`)?.getAttribute(attr) ?? null;
    const items = [{ id: 'a', name: '대화', why: '', copy: { id: 's-1' } }, { id: 'b', name: '문서', why: '', copy: { path: '/a/b.md' } }, { id: 'c', name: '빈 줄', why: '' }];
    const detail = (): PaneDetail => ({ head: '문장', middle: <PaneRows rows={[{ id: 'x', name: '부탁', copy: { id: 't-1' }, run: () => undefined }]} /> });
    act(() => root.render(<MemoryRouter><Screen items={items} detail={detail} /></MemoryRouter>));
    expect([near('대화', 'data-copy-id'), near('문서', 'data-copy-path'), near('부탁', 'data-copy-id')]).toEqual(['s-1', '/a/b.md', 't-1']);
    expect([near('빈 줄', 'data-copy-id'), near('빈 줄', 'data-copy-path')]).toEqual([null, null]);
    act(() => setPrivacyMask(true));
    const left = document.querySelectorAll('[data-copy-id], [data-copy-path]').length;
    act(() => setPrivacyMask(false));
    expect(left).toBe(0);
  });
  it('토스트는 2.2초, 되돌리기가 있으면 5초 동안 뜬다', () => {
    vi.useFakeTimers();
    const undo = vi.fn();
    let notify!: (text: string, undo?: () => void) => void;
    function Host(): ReactElement | null { const [toast, say] = usePaneToast(); notify = say; return toast; }
    act(() => root.render(<Host />));
    act(() => notify('복사했습니다'));
    act(() => { vi.advanceTimersByTime(2300); });
    expect(q('.pane-toast')).toBeNull();
    act(() => notify('치웠습니다', undo));
    act(() => { vi.advanceTimersByTime(4000); });
    act(() => q('.pane-toast button')!.click());
    expect(undo).toHaveBeenCalledTimes(1);
    expect(q('.pane-toast')).toBeNull();
  });

  it('가운데에 넣는 것들', () => {
    const run = vi.fn();
    act(() => root.render(<>
      <PaneChoices items={['하나', '둘']} /><PaneCode text="exit 1" />
      <PaneRows rows={[{ id: 'a', name: '부탁', why: '답만 함', run }, { id: 'b', name: '펼친 부탁', why: '숨음', run, open: true, lines: ['읽음'] }, { id: 'c', name: '고르기', why: '↑ ↓' }]} />
      <PaneBars values={[0, 0]} label="날마다 쓴 양" from="2주 전" to="오늘" /><PaneBars values={[1, 4]} usual={2} label="쓴 양" from="2주 전" to="오늘" />
    </>));
    expect(container.querySelectorAll('button.pane-line')).toHaveLength(2);
    act(() => q('button.pane-line')!.click());
    expect(run).toHaveBeenCalledTimes(1);
    expect(q('[aria-expanded="true"]')!.textContent).toBe('펼친 부탁');
    expect([...container.querySelectorAll('rect')].map((e) => e.getAttribute('height'))).toEqual(['0', '0', '26', '104']);
    expect(container.querySelectorAll('[data-hot]')).toHaveLength(1);
  });

  it('부탁이 4,258개인 대화에서 보이는 줄만 그리고, 펼친 부탁을 보이는 자리로 데려온다', () => {
    const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(700);
    const turns = (open: number): { id: string; name: string; run: () => void; open: boolean; lines: string[] }[] =>
      Array.from({ length: 4258 }, (_, i) => ({ id: `t${i}`, name: `부탁 ${i}`, run: () => {}, open: i === open, lines: ['파일을 고침'] }));
    show({ detail: () => ({ head: 'h', middle: <PaneRows rows={turns(3000)} /> }) });
    const detail = q('.pane-detail')!;
    expect(container.querySelectorAll('.pane-line').length).toBeLessThan(60);
    expect(q('.pane-lines [aria-expanded="true"]')!.textContent).toBe('부탁 3000');
    const top = 3000 * LINE_HEIGHT;
    expect(detail.scrollTop).toBeLessThanOrEqual(top);
    expect(detail.scrollTop + 700).toBeGreaterThan(top + LINE_HEIGHT);
    act(() => { detail.scrollTop = 0; detail.dispatchEvent(new Event('scroll')); });
    expect(container.querySelectorAll('.pane-line')[0].textContent).toBe('부탁 0');
    show({ detail: () => ({ head: 'h', middle: <PaneRows rows={turns(2)} /> }) });
    expect(detail.scrollTop).toBe(0);
    height.mockRestore();
  });

  describe('펼친 줄과 읽던 자리', () => {
    const VIEW = 700, OPEN = 300;
    let tall: number;
    beforeEach(() => {
      tall = OPEN;
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(VIEW);
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
        return 'open' in this.dataset ? (this.querySelector('ul') ? tall : LINE_HEIGHT) : 0;
      });
      // 브라우저처럼 목록의 끝에서 멈춘다.
      let scrolled = 0;
      vi.spyOn(HTMLElement.prototype, 'scrollTop', 'get').mockImplementation(() => scrolled);
      vi.spyOn(HTMLElement.prototype, 'scrollTop', 'set').mockImplementation((to) => {
        scrolled = Math.max(0, Math.min(to, parseFloat(q('.pane-lines')?.style.height ?? '0') - VIEW));
      });
    });
    afterEach(() => vi.restoreAllMocks());
    /** 새것부터 n 개. open 은 부탁의 번호다. */
    const asks = (n: number, open: number | null, lines?: string[]): PaneRow[] =>
      Array.from({ length: n }, (_, i) => n - i).map((k) => ({ id: `a${k}`, name: `부탁 ${k}`, run: () => {}, open: k === open, lines: k === open ? lines : undefined }));
    const draw = (rows: PaneRow[]): HTMLElement => { show({ detail: () => ({ head: 'h', middle: <PaneRows rows={rows} /> }) }); return q('.pane-detail')!; };

    it('맨 처음 부탁을 열면 늦게 온 단계까지 보인다. 그 뒤로는 자리를 옮기지 않는다', () => {
      const detail = draw(asks(200, 1));
      draw(asks(200, 1, ['읽음']));
      const top = 199 * LINE_HEIGHT;
      expect(detail.scrollTop + VIEW).toBeGreaterThanOrEqual(top + OPEN);
      expect(detail.scrollTop).toBeLessThan(top);
      detail.scrollTop -= 100;
      const at = detail.scrollTop;
      draw(asks(200, 1, ['읽음', '고침']));
      expect(detail.scrollTop).toBe(at);
    });

    it('단계를 기다리는 동안 다른 곳으로 옮겨 갔으면 데려오지 않는다', () => {
      const detail = draw(asks(200, 1));
      detail.scrollTop = 1000;
      draw(asks(200, 1, ['읽음']));
      expect(detail.scrollTop).toBe(1000);
    });

    it('새 부탁이 위에 붙으면 읽던 줄이 그 자리에 있다. 맨 위를 보고 있으면 새 부탁이 보인다', () => {
      const detail = draw(asks(200, null));
      draw(asks(201, null));
      expect(detail.scrollTop).toBe(0);
      detail.scrollTop = 3000;
      draw(asks(203, null));
      expect(detail.scrollTop).toBe(3000 + 2 * LINE_HEIGHT);
    });

    it('지나온 펼친 부탁이 길어지면 그만큼 옮기고, 아래에 있으면 그대로다. 차례가 바뀐 목록은 따라가지 않는다', () => {
      const detail = draw(asks(200, 199, ['읽음']));
      detail.scrollTop = 3000;
      tall = OPEN + 50;
      draw(asks(200, 199, ['읽음', '고침']));
      expect(detail.scrollTop).toBe(3050);
      draw(asks(200, 199, ['읽음', '고침']).reverse());
      expect(detail.scrollTop).toBe(3050);
      const below = draw(asks(200, 100, ['읽음']));
      const at = below.scrollTop;
      tall = OPEN;
      draw(asks(200, 100, ['읽음', '고침']));
      expect(below.scrollTop).toBe(at);
    });

    it('접어 둔 앞의 단계는 누르면 그 자리에서 펼쳐지고, 다시 누르면 접힌다', () => {
      draw([{ id: 'a', name: '부탁', run: () => {}, open: true, lines: ['고침'], earlier: { label: '앞의 단계 2개', lines: ['읽음', '찾음'] } }]);
      const words = (): string[] => [...container.querySelectorAll('.pane-lines li')].map((e) => e.textContent ?? '');
      const fold = (): void => act(() => q('.pane-lines li button')!.click());
      expect(words()).toEqual(['앞의 단계 2개', '고침']);
      fold();
      expect(words()).toEqual(['앞의 단계 2개', '읽음', '찾음', '고침']);
      fold();
      expect(words()).toEqual(['앞의 단계 2개', '고침']);
    });
  });

  describe('온 곳으로 돌아가기', () => {
    it('그 화면에서 다른 줄을 골라도 온 줄로 돌아간다. 메뉴로 열면 단추가 없다', () => {
      let here = '', go!: (path: string) => void, leave!: (path: string) => void, stay!: (path: string) => void, back: ReturnType<typeof useBack>;
      function Spy(): null {
        const l = useLocation();
        here = l.pathname + l.search;
        go = useNavigate(); leave = useLeave(); stay = useStay(); back = useBack();
        return null;
      }
      act(() => root.render(<MemoryRouter initialEntries={['/?row=n2']}><Spy /></MemoryRouter>));
      expect(back).toBeUndefined();
      act(() => leave('/sessions/a'));
      expect(back!.label).toBe('ui:window.today');
      act(() => leave('/docs/3'));
      act(() => stay('/docs/4'));
      expect(here).toBe('/docs/4');
      act(() => back!.run());
      expect([here, back!.label]).toEqual(['/sessions/a', 'ui:window.today']);
      act(() => back!.run());
      expect([here, back]).toEqual(['/?row=n2', undefined]);
      act(() => go('/docs'));
      expect(back).toBeUndefined();
    });
  });
});

describe('생김새', () => {
  const value = (name: string): string[] => [...CSS.matchAll(new RegExp(`(?<![\\w-])${name}:\\s*([^;}]+)`, 'g'))].map((m) => m[1].trim());

  const tokens = readFileSync(join(WEB, 'assets/css/design-tokens.css'), 'utf8');

  it('색·모서리·굵기·글자 크기는 이름으로만 쓴다', () => {
    expect(CSS).not.toMatch(/:[^{}]*(#[0-9a-f]{3,8}\b|rgba?\(|hsla?\()/i);
    for (const v of value('border-radius')) expect(v).toMatch(/^var\(--win-r-\w+\)$/);
    for (const v of value('font-weight')) expect(v).toMatch(/^var\(--win-w-\w+\)$/);
    for (const v of value('font-size')) expect(v).toMatch(/^(inherit|var\(--win-(big|mid|base)\))$/);
  });
  it('색이 없다 — 검정 바탕과 흰 선, 회색뿐이다', () => {
    const colors = [...tokens.matchAll(/--win-[\w-]+: #([0-9a-f]{6});/g)].map((m) => m[1]);
    expect(colors.length).toBeGreaterThan(5);
    for (const hex of colors) {
      const rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
      expect(Math.max(...rgb) - Math.min(...rgb), hex).toBeLessThanOrEqual(5);
    }
  });
  it('으뜸 단추의 초점 테두리는 양옆 눈금(8px)보다 바깥이다', () => {
    expect(Number(/\.pane-btn:focus-visible \{ outline-offset: (\d+)px/.exec(CSS)![1])).toBeGreaterThan(8);
  });
  it('쓰는 이름이 모두 design-tokens.css 에 있다', () => {
    for (const [name] of CSS.matchAll(/--win-[\w-]+/g)) expect(tokens).toContain(`${name}:`);
  });
  it('판의 색 이름은 모두 테마의 값을 따른다. 테마를 읽기 전에는 잇지 않는다', () => {
    const [, when, body] = /(:is\(\.pane, \.pane-toast\)[^{]+)\{([^}]+)\}/.exec(CSS)!;
    expect(when).toContain(":not([data-theme=''])");
    const named = [...tokens.matchAll(/(--win-[\w-]+): #/g)].map((m) => m[1]);
    for (const name of new Set(named)) expect(body).toMatch(new RegExp(`${name}: var\\(--(?!win-)`));
  });
  it('새 창에는 새 그림만 쓰고, 이모지와 글자 그림이 없다', () => {
    for (const dir of ['src/components/pane', 'src/app/window', 'src/features/now']) {
      for (const file of readdirSync(join(WEB, dir)).filter((f) => /\.tsx?$/.test(f))) {
        const code = readFileSync(join(WEB, dir, file), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
        expect(code, file).not.toMatch(/ShellIcon|[\u2190-\u21ff\u2300-\u23ff\u2500-\u27bf\u2b00-\u2bff]|\p{Extended_Pictographic}/u);
      }
    }
  });
});
