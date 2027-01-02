/**
 * features/docs/trim/TrimScreen.tsx — 「문서」의 보기 「다듬기」(/docs?view=trim): 머리의 글, 그림, 풀이. 그림은 창 전체에 깔린다.
 *
 * 넓은 창에서는 다듬을 것이 패널에 있고, 좁은 창에서는 그림 아래에 선다.
 * 호출 흐름: DocsScreen → <TrimScreen/> → useTrim → /api/trim. 그림은 TrimTree, 패널은 TrimPanel.
 */
import { useMemo, useState, type CSSProperties, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { Trim } from '@spyglass/types';
import { useFrame } from '../../../components/frame/use-frame';
import { onPanels, togglePanel, useNarrow, usePanelsStore } from '../../../components/panels/panels-store';
import { seasonHere } from '../../../components/picture/alive';
import { usePrivacyAlias } from '../../../lib/privacy-alias';
import { useLate } from '../../../lib/use-late';
import { useLocalDay } from '../../../lib/use-local-day';
import { useTheme } from '../../../themes/theme-store';
import { canPair, DoneList } from './DoneList';
import { branchName, SHOWN, TodoList, type Go } from './TodoList';
import { TRIM_PANELS } from './panel-ids';
import { keysOf, specOf, type KeyName, type TreeLimb, type TreeShoot, type TreeTwig } from './tree-spec';
import { gainOf, howOf, leadOf, nameOf, tokensName, twigWords } from './trim-words';
import { TrimTree, type TreeName, type TrimTreeProps } from './TrimTree';
import { pickTrim, useTrim, useTrimStore } from './use-trim';
import './trim.css';

const KEYS: Record<KeyName, { name: string; color: string; shape?: 'line' | 'dot' }> = {
  leaf: { name: 'ui:trim.key-leaf', color: 'leaf-2' },
  unused: { name: 'ui:trim.key-unused', color: 'dry', shape: 'line' },
  same: { name: 'ui:trim.key-same', color: 'tangle', shape: 'line' },
  tool: { name: 'ui:trim.key-tool', color: 'load', shape: 'dot' },
  hook: { name: 'ui:trim.key-hook', color: 'load', shape: 'dot' },
  both: { name: 'ui:trim.key-both', color: 'load', shape: 'dot' },
  talk: { name: 'ui:trim.key-talk', color: 'live' },
  done: { name: 'ui:trim.key-done', color: 'sprout' },
  calm: { name: 'ui:trim.key-calm', color: 'bloom', shape: 'dot' },
};

interface Drawn { pick: string | null; branch: TreeLimb['kind'] | null; twig: TreeTwig['twig']; rest: number; talk: TreeShoot | null }

export function TrimScreen({ go }: { go: Go }): ReactElement {
  const { t } = useTranslation();
  const { attributes } = useTheme();
  const { inset } = useFrame('trim', true);
  const { value, waiting, again } = useTrim();
  const late = useLate(waiting ? 'trim' : null);
  const day = useLocalDay();
  const season = seasonHere(day);
  const sides = { '--trim-left': `${inset.left}px`, '--trim-right': `${inset.right}px`, '--trim-top': `${inset.top}px` } as CSSProperties;
  return (
    <div className="trim kit kit-num" data-season={season} style={sides} {...attributes}>
      {value ? <Scene trim={value} now={day} season={season} go={go} /> : (
        <header className="trim-lead">
          {waiting ? <p role="status">{late ? t('ui:panels.reading') : null}</p> : <><h1 className="kit-big">{t('ui:unread.head')}</h1><button type="button" className="kit-btn main" onClick={again}>{t('ui:now.down.button')}</button></>}
        </header>
      )}
    </div>
  );
}

function Scene({ trim, now, season, go }: { trim: Trim; now: number; season: string; go: Go }): ReactElement {
  const { t, i18n } = useTranslation();
  const hide = usePrivacyAlias();
  const { name: theme, dark } = useTheme();
  const { inset } = useFrame('trim', true);
  const narrow = useNarrow();
  const { pick, all, pair: wantsPair } = useTrimStore();
  const paired = wantsPair && canPair(trim);
  const [lead, setLead] = useState<HTMLElement | null>(null);
  const [foot, setFoot] = useState<HTMLElement | null>(null);

  const items = useMemo(() => {
    const top = all ? trim.items : trim.items.slice(0, SHOWN);
    return [...top, ...trim.items.filter((i) => i.key === pick && !top.includes(i))];
  }, [trim, all, pick]);
  const shown = useMemo(() => new Set(items.map((i) => i.key)), [items]);
  const spec = useMemo(() => specOf(trim, shown, now), [trim, shown, now]);
  const pair = useMemo<TrimTreeProps['pair']>(() => (paired ? {
    before: { spec: specOf(trim, shown, now, true), title: t('ui:trim.before'), value: tokensName(t, trim.start.before_tokens!) },
    after: { spec, title: t('ui:trim.after'), value: tokensName(t, trim.start.tokens!) },
  } : null), [paired, trim, shown, now, spec, t]);

  // 가지와 작은 순이 무엇인지. 고를 것이 있으면 그 key 로 잇는다.
  const drawn = useMemo(() => new Map<string, Drawn>([
    ...spec.limbs.flatMap((l) => l.twigs.map((w) => [w.id, { pick: w.pick, branch: l.kind, twig: w.twig, rest: w.rest, talk: null }] as [string, Drawn])),
    ...spec.shoots.map((s) => [s.id, { pick: s.pick, branch: null, twig: null, rest: 0, talk: s }] as [string, Drawn]),
  ]), [spec]);
  const names = useMemo<TreeName[]>(() => {
    const idOf = (key: string): string | undefined => [...drawn].find(([, d]) => d.pick === key)?.[0];
    const open = pick ?? trim.items[0]?.key;
    const marks: Array<TreeName | null> = paired ? [] : [
      ...[...items].sort((a, b) => Number(b.key === open) - Number(a.key === open)).map((i) => ({ id: idOf(i.key) ?? '', text: nameOf(hide, i), look: i.key === open ? 'on' as const : 'todo' as const })),
      ...trim.done.slice(0, SHOWN).map((d) => ({ id: idOf(d.key) ?? '', text: nameOf(hide, d), look: d.state === 'wanted' ? 'need' as const : d.key === open ? 'on' as const : 'done' as const })),
    ];
    const limbs = paired ? [] : spec.limbs.filter((l) => l.twigs.length > 0).map((l) => ({ id: `#${l.kind}`, text: t(branchName(l.kind)), count: l.count, look: 'limb' as const }));
    return [...marks.filter((m): m is TreeName => m !== null && m.id !== ''), ...limbs];
  }, [drawn, items, trim, pick, paired, hide, spec, t]);

  const tipOf: TrimTreeProps['tipOf'] = (id) => {
    const on = drawn.get(id);
    if (!on) return null;
    const item = trim.items.find((i) => i.key === on.pick);
    if (item) return { name: nameOf(hide, item), words: gainOf(t, item)?.value ?? null };
    const done = trim.done.find((d) => d.key === on.pick);
    if (done) return { name: nameOf(hide, done), words: howOf(t, done) };
    if (on.talk !== null) return on.talk.name === null ? { name: t('ui:trim.kind-talk'), words: null } : { name: hide.input(on.talk.name), words: t('ui:trim.kind-talk') };
    if (on.rest > 0) return { name: t('ui:trim.rest', { n: on.rest, count: on.rest }), words: t(branchName(on.branch!)) };
    return on.twig && on.branch ? { name: hide.path(on.twig.name), words: twigWords(t, on.branch, on.twig) ?? t(branchName(on.branch)) } : null;
  };
  const onPick = (id: string): void => {
    const key = drawn.get(id)?.pick;
    if (!key) return;
    pickTrim(key);
    // 닫아 둔 패널의 것을 누르면 그 패널이 켜진다.
    const panel = trim.done.some((d) => d.key === key) ? TRIM_PANELS.done : TRIM_PANELS.todo;
    if (!narrow && !onPanels(usePanelsStore.getState(), 'trim').some((p) => p.id === panel)) togglePanel('trim', panel);
  };

  const { title, sub } = leadOf(t, trim);
  const keys = new Set([...keysOf(spec, trim), ...(pair ? keysOf(pair.before.spec, trim) : [])]);
  const { tokens, docs } = trim.start;
  return (
    <>
      <div className="trim-stage">
        <TrimTree spec={spec} pair={pair} names={names} inset={inset} lead={lead} foot={foot} look={theme && `${theme} ${season} ${i18n.language}`} dark={dark} tipOf={tipOf} onPick={onPick} />
        <header ref={setLead} className="trim-lead">
          <h1 className="kit-big">{title}</h1>
          {sub === null ? null : <p>{sub}</p>}
          {paired ? null : (
            <dl>
              {tokens === null ? null : <div><dt>{t('ui:trim.num-start')}</dt><dd>{tokensName(t, tokens)}</dd></div>}
              {docs === null ? null : <div><dt>{t('ui:trim.num-docs')}</dt><dd>{t('ui:trim.n', { n: docs.toLocaleString() })}</dd></div>}
            </dl>
          )}
        </header>
        <ul ref={setFoot} className="trim-keys">
          {(Object.keys(KEYS) as KeyName[]).filter((k) => keys.has(k)).map((k) => <li key={k}><i data-shape={KEYS[k].shape} style={{ background: `var(--${KEYS[k].color})` }} />{t(KEYS[k].name)}</li>)}
        </ul>
      </div>
      {narrow ? (
        <div className="trim-under">
          <section><h2>{t('ui:trim.todo-title')}</h2><TodoList trim={trim} go={go} /></section>
          {trim.done.length > 0 ? <section><h2>{t('ui:trim.done-title')}</h2><DoneList trim={trim} /></section> : null}
        </div>
      ) : null}
    </>
  );
}
