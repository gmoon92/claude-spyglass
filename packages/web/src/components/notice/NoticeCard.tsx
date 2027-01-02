/**
 * components/notice/NoticeCard.tsx — 앱이 먼저 건네는 작은 카드 하나(업데이트, GitHub 별)
 *
 * 차례는 그림, 제목, 한 줄, 알릴 말, 링크, 큰 단추, 작은 단추다. 글은 한 칸에 152px 이고, 넘치면 글자를 줄이지 말고 글을 줄인다.
 * 네 언어의 높이가 같도록 알릴 말은 한 줄이어도 늘 두 줄의 자리를 잡는다. 없는 것은 자리도 없다.
 * 뜰 때 초점을 가져오지 않는다. 안에 있던 초점은 use-notice-focus 가 지킨다. Esc 는 초점이 카드 안에 있을 때만 닫는다.
 * 어디에 놓을지는 app/window/SideMenu.tsx 가 정한다.
 */
import { useState, type KeyboardEvent, type ReactElement } from 'react';
import { Icon } from '../kit/Icon';
import { NoticeView, type NoticePicture } from './NoticeView';
import type { NoticeFocus } from './use-notice-focus';
import '../kit/kit.css';
import './notice.css';

interface NoticeAct { label: string; onClick: () => void }

export interface Notice {
  /** 같은 안내인가. 글이 바뀌어도 같으면 펴 둔 것이 그대로다. */
  id: 'update' | 'update-done' | 'update-found' | 'star';
  title: string;
  picture?: NoticePicture;
  line?: string;
  note?: string;
  /** note 가 잘못된 일의 까닭인가. */
  wrong?: boolean;
  link?: { label: string; href: string; onOpen?: () => void };
  act?: NoticeAct & { tip?: string; quiet?: boolean };
  rest?: NoticeAct[];
  /** 「자세히」를 눌러야 보이는 긴 글과, 그 아래의 단추. */
  more?: { label: string; text: string; act?: NoticeAct };
  onEsc?: () => void;
  /** 자리가 모자라 단추 하나로 접혔을 때의 글. slim 은 기호와 작은 이름만 남는 메뉴의 것. */
  chip: { wide: string; slim: string };
  /** 사용자가 불러서 뜬 것이다. 접힌 자리에서도 바로 펴진다. */
  asked?: boolean;
}

/** full: 그림까지, low: 낮은 그림, bare: 그림 없이, out: 메뉴 옆에 편 것. */
export type NoticeFit = 'full' | 'low' | 'bare' | 'out';

export function NoticeCard({ notice, fit, focus }: { notice: Notice; fit: NoticeFit; focus?: NoticeFocus }): ReactElement {
  const { title, picture, line, note, wrong, link, act, rest = [], more, onEsc } = notice;
  const [reading, setReading] = useState(false);
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape' || !onEsc || e.nativeEvent.isComposing) return;
    // 창 전체의 Esc(상세 닫기, 앞 화면으로)까지 가지 않게 한다.
    e.stopPropagation();
    e.nativeEvent.stopImmediatePropagation();
    onEsc();
  };
  return (
    <section className="notice-card kit" aria-label={title} data-notice={notice.id} data-fit={fit} tabIndex={-1} onKeyDown={onKeyDown} {...focus}>
      {picture ? <NoticeView {...picture} /> : null}
      <div className="notice-say" role="status">
        <h3>{title}</h3>
        {line ? <p className="notice-line">{line}</p> : null}
        {note ? <p className="notice-note" data-wrong={wrong || undefined}>{note}</p> : null}
      </div>
      {link ? <a className="notice-news" href={link.href} target="_blank" rel="noopener noreferrer" onClick={link.onOpen}>{link.label}<Icon name="go" /></a> : null}
      {act ? <button type="button" className={`kit-btn ${act.quiet ? 'plain' : 'main'}`} data-tip={act.tip} onClick={act.onClick}>{act.label}</button> : null}
      {more && reading ? <pre>{more.text}</pre> : null}
      {more?.act && reading ? <button type="button" className="kit-btn plain" onClick={more.act.onClick}>{more.act.label}</button> : null}
      {more || rest.length ? <div className="notice-rest">{more ? <button type="button" className="kit-btn text" aria-expanded={reading} onClick={() => setReading(!reading)}>{more.label}</button> : null}{rest.map(({ label, onClick }) => <button key={label} type="button" className="kit-btn text" onClick={onClick}>{label}</button>)}</div> : null}
    </section>
  );
}
