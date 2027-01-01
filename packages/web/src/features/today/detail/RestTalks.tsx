/** features/today/detail/RestTalks.tsx — 메뉴의 「그 밖」이 여는 것: 거기에 이름이 선 것 밖의 대화(/today?rest=1) */
import { useMemo, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useFewStore } from '../../../components/frame/few';
import { useFrameStore } from '../../../components/frame/frame-store';
import { fewOf, sharesOf } from '../../../components/frame/shares';
import { useSlim } from '../../../components/frame/use-frame';
import { LoadFailed } from '../../../components/LoadFailed';
import { usedName } from '../../../components/picture/words';
import { usePrivacyAlias } from '../../../lib/privacy-alias';
import { useLiveRead } from '../../../lib/use-live-read';
import { RestList, RestRow } from './RestList';
import { pictureSpan, shareName, totalOf } from './spans';
import './detail.css';

/** /api/usage/top-sessions 가 한 번에 주는 만큼. */
const LIMIT = 20;
interface TopTalk { session_id: string; weight: number; name: string | null; alias_no: number | null }

export interface RestTalksProps {
  onShut: () => void;
  onTalk: (id: string) => void;
  onAll: () => void;
}

export function RestTalks({ onShut, onTalk, onAll }: RestTalksProps): ReactElement {
  const { t } = useTranslation();
  const alias = usePrivacyAlias();
  const day = useFrameStore((s) => s.day.value);
  const project = useFrameStore((s) => s.project);
  const from = useMemo(() => day && pictureSpan(day).from, [day]);
  const { value, failed, again } = useLiveRead<TopTalk[]>(from === null ? null
    : `/api/usage/top-sessions?${new URLSearchParams({ from: String(from), limit: String(LIMIT), ...(project !== null && { project }) })}`);
  const total = day ? totalOf(day) : 0;
  // 메뉴에서 누른 그 수와 그 밖의 대화다. 좁은 창에는 셋까지만 이름이 있다.
  const slim = useSlim();
  const count = useFewStore((s) => s.count);
  const shares = day ? (slim ? fewOf(sharesOf(day), count) : sharesOf(day)) : [];
  const named = new Set(shares.map((s) => s.id));
  const rows = value?.filter((r) => !named.has(r.session_id)) ?? [];
  const columns: Record<string, number>[] = day ? (day.range === 'day' ? day.hours : day.days) : [];
  const rest = total - columns.reduce((n, c) => n + Object.entries(c).reduce((m, [id, used]) => m + (named.has(id) ? used : 0), 0), 0);
  const share = shares.find((s) => s.id === null)?.percent ?? 0;
  const left = rest - rows.reduce((n, r) => n + r.weight, 0);
  return (
    <RestList title={t('ui:today.rest-title')} facts={day && <p><span>{t('ui:today.used')} {usedName(rest)}</span><span>{share}%</span></p>} onAll={onAll} onShut={onShut}>
      {failed && <LoadFailed onRetry={again} />}
      <div className="detail-asks">
        {rows.map((r) => (
          <RestRow key={r.session_id} tint="var(--rest)" name={alias.session(r.alias_no, r.name) || t('ui:talks.file.no-ask')} under={usedName(r.weight)} end={shareName(r.weight, total)} onOpen={() => onTalk(r.session_id)} />
        ))}
        {value && rows.length >= LIMIT - 5 && left > 0 && <p className="detail-none">{t('ui:today.rest-left', { percent: shareName(left, total) })}</p>}
        {value && rows.length === 0 && <p className="detail-none">{t('ui:today.nothing')}</p>}
      </div>
    </RestList>
  );
}
