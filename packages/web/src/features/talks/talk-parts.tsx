/** features/talks/talk-parts.tsx — 대화 장면의 작은 조각: 복사 단추, 아랫줄의 값, 찾은 말의 불, 나를 기다리는 물음. */
import { useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { NowWaiting } from '@spyglass/types';
import { Icon } from '../../components/kit/Icon';
import { copyToClipboard } from '../../lib/clipboard';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { nowWords } from '../now/now-words';
import { splitFound, type T } from './talks-words';

const SAID_MS = 2_200;

export function CopyButton({ text, label, tone = 'text', primary }: { text: string; label: string; tone?: 'text' | 'plain'; primary?: boolean }): ReactElement {
  const { t } = useTranslation();
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => {
    if (said === null) return undefined;
    const timer = setTimeout(() => setSaid(null), SAID_MS);
    return () => clearTimeout(timer);
  }, [said]);
  const done = t('ui:now.copied');
  const copy = (): void => void copyToClipboard(text, (got) => setSaid(got === done ? done : t('ui:now.copy-failed')), done);
  return <button type="button" className={`kit-btn ${tone}`} data-primary={primary || undefined} onClick={copy}><Icon name="copy" />{said ?? label}</button>;
}

export interface Fact { value: ReactNode; label: string; stuck?: boolean; /** 누르면 하는 일. */ run?: () => void; /** 누르면 펼쳐지는 것이면 펼쳤나. */ open?: boolean }

export function Facts({ facts }: { facts: readonly (Fact | null)[] }): ReactElement {
  return (
    <div className="talks-facts kit-num">
      {facts.filter((f) => f !== null).map(({ value, label, stuck, run, open }) => (run
        ? <button key={label} type="button" data-stuck={stuck} aria-expanded={open} onClick={run}><b>{value}</b>{label}</button>
        : <span key={label} data-stuck={stuck}><b>{value}</b>{label}</span>))}
    </div>
  );
}

/** 찾은 말에 불을 켠 글. */
export function Lit({ text, words }: { text: string; words: readonly string[] }): ReactElement {
  return <>{splitFound(text, words).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))}</>;
}

const NOTHING = { read: () => undefined, putAway: () => undefined, copy: () => undefined, fill: () => undefined };

/** 물은 말과 그 명령, 어디서 답하나. 「지금」과 같은 말이다. */
export function Waiting({ ask }: { ask: NowWaiting }): ReactElement {
  const { t, i18n } = useTranslation();
  const privacy = usePrivacyAlias();
  const { head, todo } = nowWords({ t: t as T, lang: i18n.language, privacy, now: Date.now(), filled: {}, copied: null, act: NOTHING }).waiting(ask).detail;
  return (
    <div className="talks-waiting">
      <b>{head}</b>
      {ask.kind !== 'question' && ask.text !== null && <code>{privacy.content(ask.text)}</code>}
      {todo && <p className="kit-sub kit-small">{todo}</p>}
    </div>
  );
}
