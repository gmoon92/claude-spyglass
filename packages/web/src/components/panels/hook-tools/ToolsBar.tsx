/** components/panels/hook-tools/ToolsBar.tsx — 도구 설명을 서버로 나눈 막대 하나. 사용하지 않은 것은 속이 비어 있다. names 면 이름을 적는다. */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { HookToolsAnswer } from '@spyglass/types';
import { usePrivacyAlias } from '../../../lib/privacy-alias';
import type { T } from '../../picture/words';
import { daysOf, inDays, serverSize } from './hook-words';

export function ToolsBar({ value: { servers, since, asOf }, names }: { value: HookToolsAnswer; names?: boolean }): ReactElement | null {
  const { t: translate } = useTranslation();
  const t = translate as T;
  const hide = usePrivacyAlias();
  const sized = servers.filter((s) => (s.tokens ?? 0) > 0);
  if (sized.length === 0) return null;
  const nameOf = (name: string | null): string => (name === null ? t('ui:load.builtin') : hide.content(name));
  const said = (s: (typeof sized)[number]): string => `${nameOf(s.name)}: ${serverSize(t, s)}${s.uses > 0 ? '' : `, ${t('ui:load.unused', inDays(daysOf(s.since ?? since, asOf)))}`}`;
  return (
    <div className="hook-bar" data-names={names || undefined} role="img" aria-label={sized.map(said).join('. ')}>
      {sized.map((s) => <i key={s.name ?? ''} data-unused={s.uses === 0 || undefined} data-tip={said(s)} style={{ flexGrow: s.tokens! }}>{names && <span>{nameOf(s.name)}</span>}</i>)}
    </div>
  );
}
