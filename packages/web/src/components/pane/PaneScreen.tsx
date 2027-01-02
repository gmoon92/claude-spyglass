/**
 * components/pane/PaneScreen.tsx — 모든 화면의 틀: 목록 | 상세
 *
 * 값만 받는다. 상세는 문장 하나, 할 일 하나, 가운데 하나(middle), 으뜸 단추 하나, 「자세히」 순서이고
 * 화면마다 다른 것은 middle 뿐이다. 모양은 assets/css/window.css.
 *
 * 키(↑↓ · Enter · Space · ⌫ · Esc)는 여기서 lib/screen-keys 에 적는다. 화면이 따로 적지 않는다.
 *
 * 호출 흐름: 화면 → <PaneScreen items selected onSelect detail …/> → PaneList · PaneSearch.
 */
import { useRef, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useBeforePaint } from '../../hooks/use-before-paint';
import { useScreenKeys } from '../../lib/screen-keys';
import { useTheme } from '../../themes/theme-store';
import { PaneIcon } from './PaneIcon';
import { PaneList, type PaneItem } from './PaneList';
import { PaneSearch, type PaneSearchProps } from './PaneSearch';

export interface PaneLink { label: string; run: () => void }
export interface PaneAction extends PaneLink { disabled?: boolean }

export interface PaneDetail {
  /** 먼저 읽힐 한 문장. 두 줄에서 자르고, 잘렸으면 「자세히」에 전문이 나온다. */
  head: string;
  /** 할 일 한 문장. */
  todo?: string;
  /** 고르는 것만 있는 상세. 있으면 문장과 단추 대신 이것만 서고, head 는 화면 읽기의 이름이 된다. */
  whole?: ReactNode;
  /** 가운데 하나(PaneMiddle). */
  middle?: ReactNode;
  /** 으뜸 단추. 보낼 말의 빈칸이 비어 있으면 누르지 않고 그 칸으로 간다. */
  action?: PaneAction;
  /** 단추에 딸린 한 줄. 단추가 없으면 그 자리에 선다. */
  note?: string;
  /** 「자세히」. 펼칠 글을 주거나, 다른 곳을 여는 run 을 준다. */
  more?: { lead: string; code?: string; links?: readonly PaneLink[]; /** 단추 곁의 한마디. */ note?: string } | { run: () => void };
  /** 단추 옆에 늘 보이는 조용한 단추. */
  links?: readonly PaneLink[];
}

export interface PaneScreenProps {
  items: readonly PaneItem[];
  selected: string | null;
  onSelect: (id: string) => void;
  /** 고른 것의 상세. 읽는 중이면 null 로 두면 자리를 비워 둔다. */
  detail: PaneDetail | null;
  /** ⌫ — 고른 줄을 치운다. */
  onRemove?: () => void;
  search?: PaneSearchProps;
  /** 목록 위에서 묶음을 고르는 칸. */
  groups?: { value: string; options: readonly { value: string; label: string }[]; label: string; onChange: (value: string) => void };
  /** 아직 보이지 않은 줄이 있을 때의 단추. */
  rest?: PaneLink;
  /** 접힌 한 줄. 줄은 펼친 뒤에 넣는다. */
  fold?: { label: string; open: boolean; onToggle: () => void; items: readonly PaneItem[] };
  /** 줄이 하나도 없을 때. alone 이면 목록 칸 없이 가운데에 선다. 다 읽기 전에는 주지 않는다. */
  empty?: { head: string; todo?: string; action?: PaneAction; alone?: boolean };
  /** 온 곳으로 돌아가는 단추(app/window/use-return useBack). Esc 도 이것을 누른다. */
  back?: PaneLink;
}

export function PaneScreen({ items, selected, onSelect, detail, onRemove, search, groups, rest, fold, empty, back }: PaneScreenProps): ReactElement {
  const { t } = useTranslation();
  const { attributes } = useTheme();
  const main = useRef<HTMLElement>(null);
  const [openedFor, setOpenedFor] = useState<string | null>(null);

  const folded = fold?.open ? fold.items : [];
  const none = items.length === 0 && folded.length === 0;
  const alone = none && empty?.alone === true && !fold?.open;
  const shown: PaneDetail | null = none && empty ? { head: empty.head, todo: empty.todo, action: empty.action } : detail;
  const more = shown?.more;
  const opens = more && 'lead' in more ? more : null;
  const moreOpen = opens !== null && openedFor !== null && openedFor === selected;
  const [cutHead, setCutHead] = useState<string | null>(null);
  useBeforePaint(() => {
    const h1 = moreOpen ? main.current?.querySelector('h1') : null;
    // 글꼴에 따라 한 줄이어도 줄 높이를 조금 넘는다(중국어). 줄의 절반보다 많이 넘쳐야 잘린 것이다.
    const half = h1 ? (parseFloat(getComputedStyle(h1).lineHeight) || 0) / 2 : 0;
    setCutHead(h1 && h1.scrollHeight - h1.clientHeight > half ? h1.textContent : null);
  }, [moreOpen, shown?.head]);
  const code = opens && [cutHead, opens.code].filter(Boolean).join('\n');

  const select = (id: string): void => {
    if (id === selected) return;
    setOpenedFor(null);
    onSelect(id);
  };
  const press = (): void => {
    if (!shown?.action || shown.action.disabled) return;
    const blank = main.current?.querySelector<HTMLInputElement>('input[data-enter-primary]');
    if (blank && blank.value.trim() === '') blank.focus();
    else shown.action.run();
  };
  const toggleMore = (): void => {
    if (opens) setOpenedFor(moreOpen ? null : selected);
    else if (more && 'run' in more) more.run();
  };

  useScreenKeys({
    move: (step) => {
      const ids = [...items, ...folded].map((x) => x.id);
      const next = ids[selected === null ? 0 : ids.indexOf(selected) + step];
      if (next !== undefined) select(next);
    },
    primary: press,
    more: toggleMore,
    remove: onRemove,
    back: () => {
      if (moreOpen) setOpenedFor(null);
      else if (back) back.run();
      else if (fold?.open) fold.onToggle();
      else return false;
      return true;
    },
  });

  const foldButton = fold ? (
    <button type="button" className="pane-fold" aria-expanded={fold.open} onClick={fold.onToggle}>{fold.label}<PaneIcon name="fold" /></button>
  ) : null;
  const button = shown?.action ? <button type="button" className="pane-btn" disabled={shown.action.disabled} onClick={press}>{shown.action.label}</button> : null;

  if (alone) {
    return (
      <div className="pane pane--alone" {...attributes}>
        <main ref={main} className="pane-none"><h1>{empty.head}</h1>{button}{foldButton}</main>
      </div>
    );
  }
  return (
    <div className="pane" {...attributes}>
      <div className="pane-list">
        {search ? <PaneSearch {...search} /> : null}
        {groups ? (
          <div className="pane-pick">
            <select className="pane-field" aria-label={groups.label} value={groups.value} onChange={(e) => groups.onChange(e.target.value)}>
              {groups.options.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
            </select>
            <PaneIcon name="fold" />
          </div>
        ) : null}
        <PaneList items={items} selected={selected} onSelect={select} />
        {rest ? <button type="button" className="pane-fold pane-rest" onClick={rest.run}>{rest.label}</button> : null}
        {foldButton}
        {folded.length > 0 ? <PaneList items={folded} selected={selected} onSelect={select} /> : null}
      </div>
      {/* 다른 줄을 고르면 스크롤이 맨 위에서 시작한다. */}
      <main key={selected ?? ''} ref={main} className="pane-detail" aria-label={shown?.whole ? shown.head : undefined}>
        {back ? <button type="button" className="pane-back" onClick={back.run}><PaneIcon name="left" />{back.label}</button> : null}
        {shown?.whole ? <div>{shown.whole}</div> : shown ? (
          <div>
            <h1>{shown.head}</h1>
            {shown.todo ? <p className="pane-todo">{shown.todo}</p> : null}
            {shown.middle}
            {shown.note && !button ? <p className="pane-note pane-note--first">{shown.note}</p> : null}
            {button || more || shown.links?.length ? (
              <div className="pane-acts">
                {button}
                {more ? <button type="button" className="pane-quiet" aria-expanded={opens ? moreOpen : undefined} onClick={toggleMore}>{t(moreOpen ? 'ui:pane.less' : 'ui:pane.more')}</button> : null}
                <Links links={shown.links} />
              </div>
            ) : null}
            {shown.note && button ? <p className="pane-note">{shown.note}</p> : null}
            {opens && moreOpen ? (
              <section className="pane-more">
                <p>{opens.lead}</p>
                {code ? <code>{code}</code> : null}
                {opens.links?.length ? <div className="pane-acts"><Links links={opens.links} />{opens.note ? <span className="pane-near" role="status">{opens.note}</span> : null}</div> : null}
              </section>
            ) : null}
          </div>
        ) : null}
      </main>
    </div>
  );
}

function Links({ links }: { links?: readonly PaneLink[] }): ReactElement {
  return <>{links?.map((x) => <button key={x.label} type="button" className="pane-quiet" onClick={x.run}>{x.label}</button>)}</>;
}
