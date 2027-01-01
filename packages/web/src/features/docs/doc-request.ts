/**
 * features/docs/doc-request.ts — Claude 에게 설명을 고쳐 달라고 할 글(순수)
 *
 * 첫 줄은 네 말 모두 @spyglass/types AGAIN_ASK_OPENERS 에 있다. 이 글을 붙여 넣은 것은 내가 또 한 말로 세지 않는다.
 * 부탁은 서버가 비밀값을 가려 보낸 것이고, 이름 가리기가 켜져 있으면 여기서 한 번 더 가린다.
 */
import type { DocAsks } from '@spyglass/types';
import type { PrivacyAlias } from '../../lib/privacy-alias';
import type { T } from './again/again-words';

/** 글에 옮기는 부탁의 수. */
const ASKS = 8;

export function docRequest(t: T, hide: Pick<PrivacyAlias, 'input' | 'path'>, { path, asks }: { path: string | null; asks: DocAsks }): string {
  const { description, missed, words } = asks;
  const said = missed.flatMap((a) => (a.text === null ? [] : [hide.input(a.text)])).slice(0, ASKS);
  return [
    t('ui:docs-detail.request-open'), '',
    ...(path === null ? [] : [t('ui:docs-health.judge.copy.doc', { path: hide.path(path) })]),
    t('ui:docs-health.judge.copy.desc'), description === null ? t('ui:docs-health.judge.copy.none') : hide.input(description), '',
    t('ui:docs-detail.request-asks'), ...said.map((s) => `- ${s}`),
    ...(words.length > 0 ? ['', t('ui:docs-health.judge.copy.add', { words: words.map((w) => hide.input(w)).join(', ') })] : []),
  ].join('\n');
}
