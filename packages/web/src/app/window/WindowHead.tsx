/**
 * app/window/WindowHead.tsx — 창 머리. 왼쪽에 기간(「오늘」)과 프로젝트(「오늘」과 「대화」), 가운데 빈 곳은 창을 끄는 자리, 오른쪽에 패널 단추
 *
 * 고른 값은 components/frame/frame-store 에 두고, 메뉴의 「많이 쓴 대화」와 그림이 함께 따른다.
 */
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { chooseProject, chooseRange, FRAME_RANGES, useFrameStore } from '../../components/frame/frame-store';
import { backToNow, playDay, stopRewind, useFresh, useRewindStore } from '../../components/frame/rewind';
import { Icon } from '../../components/kit/Icon';
import { LangSwitcher } from '../../components/LangSwitcher';
import { PanelButton } from '../../components/panels/PanelButton';
import { PanelMenu, type PanelMenuItem } from '../../components/panels/PanelMenu';
import type { PanelPlace, PanelScene } from '../../components/panels/types';
import { useNowStore } from '../../features/now/now-store';
import { DOCS_BASE, docsView, TRIM_PATH } from '../../lib/docs-path';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { usePrivacyMask } from '../../lib/privacy-mask';
import { useLiveRead } from '../../lib/use-live-read';
import { useTheme } from '../../themes/theme-store';

const DAYS = { day: 1, week: 7, month: 30 } as const;
const DAY_MS = 86_400_000;
const MOST_PROJECTS = 200;

interface ProjectRow { project_name: string; project_alias_no: number | null }

/** first: 처음 깐 날의 화면. 볼 기록이 없어 언어만 고른다. */
export function WindowHead({ scene: page, first, place }: { scene: PanelScene | null; first: boolean; place: PanelPlace }): ReactElement {
  const { attributes } = useTheme();
  const scene = first ? null : page;
  return (
    <header className="win-head" {...attributes}>
      {scene === 'today' ? <RangePick /> : null}
      {scene === 'today' || scene === 'talk' ? <ProjectPick scene={scene} /> : null}
      {scene === 'today' ? <RewindButton /> : null}
      {scene === 'docs' || scene === 'trim' ? <DocsViewPick /> : null}
      <span className="win-grip" aria-hidden="true" />
      <Masked />
      {page === 'today' ? <FirstLang /> : null}
      {scene ? <PanelButton scene={scene} place={place} /> : null}
    </header>
  );
}

function RangePick(): ReactElement {
  const { t } = useTranslation();
  const range = useFrameStore((s) => s.range);
  return (
    <div className="win-seg" role="group" aria-label={t('ui:frame.range')}>
      {FRAME_RANGES.map((r) => <button key={r} type="button" data-range={r} aria-pressed={r === range} onClick={() => chooseRange(r)}>{t(`ui:frame.${r}`)}</button>)}
    </div>
  );
}

/** 「문서」의 보기. 문서 하나나 문제 하나를 연 동안에는 없다. */
function DocsViewPick(): ReactElement | null {
  const { t } = useTranslation();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const view = docsView(pathname, search);
  if (view === null) return null;
  return (
    <div className="win-seg" role="group" aria-label={t('ui:trim.view')}>
      <button type="button" aria-pressed={view === 'list'} onClick={() => navigate(DOCS_BASE)}>{t('ui:trim.view-list')}</button>
      <button type="button" aria-pressed={view === 'trim'} onClick={() => navigate(TRIM_PATH)}>{t('ui:trim.view-trim')}</button>
    </div>
  );
}

/** 목록은 처음 펼 때 읽는다. 대화의 목록은 기간을 따르지 않으므로 30일의 프로젝트를 모두 준다. */
function ProjectPick({ scene }: { scene: 'today' | 'talk' }): ReactElement {
  const { t } = useTranslation();
  const alias = usePrivacyAlias();
  const range = useFrameStore((s) => s.range);
  const project = useFrameStore((s) => s.project);
  const [from, setFrom] = useState<number | null>(null);
  // 고른 뒤 기간을 바꾸면 그 프로젝트가 목록에 없을 수 있다.
  const [chosen, setChosen] = useState<ProjectRow | null>(null);
  const { value, waiting, failed, again } = useLiveRead<ProjectRow[]>(from === null ? null : `/api/projects?from=${from}&limit=${MOST_PROJECTS}`);

  const mine = chosen?.project_name === project ? chosen : null;
  const nameOf = (row: ProjectRow): string => alias.project(row.project_alias_no, row.project_name);
  const all = t('ui:frame.all-projects');
  const label = project === null ? all : nameOf(mine ?? { project_name: project, project_alias_no: null });
  const rows = value ?? [];
  const items: PanelMenuItem[] = [
    { key: '', name: all, checked: project === null, one: true, pick: () => chooseProject(null) },
    ...[...(mine && !rows.some((r) => r.project_name === project) ? [mine] : []), ...rows].map((row) => ({
      key: row.project_name, name: nameOf(row), checked: row.project_name === project, one: true,
      pick: () => { setChosen(row); chooseProject(row.project_name); },
    })),
    ...(waiting ? [{ key: ' wait', name: t('ui:panels.reading'), blocked: true, pick: () => undefined }] : []),
    ...(failed ? [{ key: ' again', name: t('ui:load-failed.retry'), pick: again }] : []),
  ];
  return (
    <PanelMenu
      label={t('ui:frame.project-now', { name: label })} icon={<span>{label}</span>} items={items} className={project === null ? 'win-project win-project-all' : 'win-project'} align="start"
      onOpen={() => setFrom(Math.floor(Date.now() / 60_000) * 60_000 - DAYS[scene === 'today' ? range : 'month'] * DAY_MS)}
    />
  );
}

/** 그림에 손잡이가 선 동안에만 있다. 쉴 때는 하루 보기, 지나가는 동안에는 멈추기, 되감았으면 지금으로. */
function RewindButton(): ReactElement | null {
  const { t } = useTranslation();
  const { until, can, playing } = useRewindStore();
  const fresh = useFresh();
  if (!can && until === null) return null;
  if (playing) return <button type="button" className="win-rewind" data-rewind onClick={stopRewind}>{t('ui:rewind.stop')}</button>;
  if (until === null) return <button type="button" className="win-rewind" data-rewind onClick={() => void playDay()}>{t('ui:rewind.play-day')}</button>;
  const news = fresh ? t('ui:rewind.new') : undefined;
  return <button type="button" className="win-rewind" data-rewind data-past data-fresh={fresh || undefined} data-tip={news} aria-description={news} onClick={backToNow}>{t('ui:rewind.back')}</button>;
}

/** 연결하기 전과 첫 요청을 기다리는 동안에만 있다. 그 뒤에는 설정에서 바꾼다. */
function FirstLang(): ReactElement | null {
  const first = useNowStore((s) => s.blank === 'first' || s.blank === 'ready');
  if (!first) return null;
  return <div className="win-lang"><Icon name="globe" /><LangSwitcher /><svg className="win-lang-open" viewBox="0 0 20 20" aria-hidden="true"><path d="M6 8l4 4 4-4" /></svg></div>;
}

/** 이름을 가리는 동안에만 있다. 누르면 푼다. */
function Masked(): ReactElement | null {
  const { t } = useTranslation();
  const [on, setOn] = usePrivacyMask();
  return on ? <button type="button" className="win-masked" data-tip={t('ui:rail.mask-tip')} onClick={() => setOn(false)}>{t('ui:rail.mask-on')}</button> : null;
}
