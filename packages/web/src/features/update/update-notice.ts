/**
 * features/update/update-notice.ts — 업데이트 흐름의 지금 상태를 안내 카드 하나로 옮긴다(순수)
 *
 * 누르기 전에는 답이 끊길 수 있다는 것만 알린다. 앱이 다시 열린다는 것과 처음 열 때 오래 걸린다는 것은 누른 뒤에 알린다.
 * 무엇이 바뀌었는지는 적지 않는다. 링크가 지금 화면의 언어로 된 배포 글을 연다.
 */
import type { UpdateFailReason } from '@spyglass/types';
import { releaseNotesUrl } from '@spyglass/types/release-notes';
import type { Notice } from '../../components/notice';
import { normalizeTag, progressSteps, sameVersion } from './update-model';
import type { UpdateFlow } from './use-update-flow';

type Say = (key: string, vars?: Record<string, unknown>) => string;

/** 카드에 두 줄로 드는 까닭. 온전한 글(update.failed.reason.*)은 「자세히」에 있다. */
const WHY: Record<UpdateFailReason, string> = {
  'local-changes': 'ui:update.card.why.local-changes',
  'pull-failed': 'ui:update.card.why.pull-failed',
  'install-failed': 'ui:update.card.why.install-failed',
  'brew-failed': 'ui:update.failed.reason.brew-failed',
  'restart-timeout': 'ui:update.card.why.restart-timeout',
  other: 'ui:update.failed.reason.other',
};
const STEP = { download: 'ui:update.progress.download', install: 'ui:update.progress.install', restart: 'ui:update.progress.restart' } as const;

/** 사람이 불렀거나 시킨 일의 경과라 언제나 보여야 하는가. 저절로 뜨는 것은 새 버전과 끝난 뒤뿐이다. */
export const isCalled = ({ info, open, auto, found }: UpdateFlow): boolean =>
  found !== null || info.state === 'installing' || (open && (info.state === 'failed' || !auto));

export function updateNotice(flow: UpdateFlow, t: Say, lang: string): Notice | null {
  const { info, found } = flow;
  if (found) return foundNotice(flow, t);
  if (info.state === 'installing') return going(flow, t);
  if (flow.open && info.state === 'failed') return failed(flow, t);
  if (flow.open && info.state === 'available') return offer(flow, t, lang);
  return flow.done ? done(flow, t, lang) : null;
}

const news = (version: string | null, t: Say, lang: string, onOpen?: () => void): Notice['link'] => {
  const href = releaseNotesUrl(version, lang);
  return href ? { label: t('ui:update.card.news'), href, onOpen } : undefined;
};
const numberOf = (version: string | null): string => normalizeTag(version);

function offer(flow: UpdateFlow, t: Say, lang: string): Notice {
  const { info, primary, copied } = flow;
  const cuts = info.activeSessions > 0 && (primary === 'update' || primary === 'app');
  const act = {
    update: 'ui:update.dialog.update-now', app: 'ui:update.dialog.update-now', download: 'ui:update.dialog.download-page',
    copy: copied ? 'ui:update.dialog.copied' : 'ui:update.dialog.copy-command', none: null,
  }[primary];
  return {
    id: 'update',
    title: t('ui:update.card.title'),
    picture: { sky: 'sun' },
    line: info.current && !sameVersion(info.current, info.version) ? `${numberOf(info.current)} → ${numberOf(info.version)}` : numberOf(info.version),
    note: cuts ? t('ui:update.card.busy', { count: info.activeSessions })
      : flow.copiedOnce ? t(info.action === 'app' ? 'ui:update.card.paste-app' : 'ui:update.card.paste')
        : info.pending === 'migration' ? t('ui:update.dialog.pending-migration') : undefined,
    link: news(info.version, t, lang),
    act: act ? { label: t(act), onClick: flow.onPrimary, tip: primary === 'copy' ? info.command ?? undefined : undefined } : undefined,
    rest: [{ label: t('ui:update.dialog.later'), onClick: flow.onLater }],
    onEsc: flow.onLater,
    chip: { wide: t('ui:top.update.available'), slim: numberOf(info.version) },
    asked: !flow.auto,
  };
}

function going({ info, primary, slowFirstOpen }: UpdateFlow, t: Say): Notice {
  const phase = info.phase ?? progressSteps(info)[0];
  return {
    id: 'update',
    title: t('ui:update.progress.title', { tag: numberOf(info.version) }),
    picture: { sky: 'sun', tube: phase === 'download' ? 1 : phase === 'install' ? 2 : 3 },
    line: t(STEP[phase]),
    note: t(slowFirstOpen ? 'ui:update.card.slow' : primary === 'app' ? 'ui:update.card.reopens' : 'ui:update.card.reconnects'),
    chip: { wide: t('ui:window.update-installing'), slim: numberOf(info.version) },
    asked: true,
  };
}

function failed(flow: UpdateFlow, t: Say): Notice {
  const { info, primary, copied } = flow;
  const reason = info.failure?.reason ?? 'other';
  const copy = { label: t(copied ? 'ui:update.dialog.copied' : 'ui:update.dialog.copy-command'), onClick: flow.onCopyCommand };
  const retry = primary === 'update' || primary === 'app' ? { label: t('ui:update.failed.retry'), onClick: flow.onPrimary } : null;
  return {
    id: 'update',
    title: t('ui:update.failed.title'),
    line: t('ui:update.card.still', { current: numberOf(info.current) }),
    note: t(WHY[reason] ?? WHY.other),
    wrong: true,
    act: retry ?? (info.command ? copy : undefined),
    rest: [{ label: t('ui:update.dialog.close'), onClick: flow.onLater }],
    more: { label: t('ui:update.failed.details'), text: [t(`ui:update.failed.reason.${reason}`), ...(info.failure?.log ?? [])].join('\n'), act: retry && info.command ? copy : undefined },
    onEsc: flow.onLater,
    chip: { wide: t('ui:top.update.failed'), slim: t('ui:top.update.failed') },
    asked: true,
  };
}

function done(flow: UpdateFlow, t: Say, lang: string): Notice {
  const to = flow.done?.to ?? null;
  return {
    id: 'update-done',
    title: t('ui:update.card.done', { tag: numberOf(to) }),
    link: news(to, t, lang, flow.onCloseDone),
    rest: [{ label: t('ui:update.dialog.close'), onClick: flow.onCloseDone }],
    onEsc: flow.onCloseDone,
    chip: { wide: t('ui:update.card.done', { tag: numberOf(to) }), slim: numberOf(to) },
  };
}

function foundNotice({ found, onCloseFound }: UpdateFlow, t: Say): Notice {
  const kind = found?.kind ?? 'failed';
  const title = t(`ui:update.found.${kind}`);
  return {
    id: 'update-found',
    title,
    line: found?.version ? numberOf(found.version) : undefined,
    note: kind === 'latest' ? undefined : t(`ui:update.found.${kind}-say`),
    act: { label: t('ui:update.found.ok'), onClick: onCloseFound, quiet: true },
    onEsc: onCloseFound,
    chip: { wide: title, slim: title },
    asked: true,
  };
}
