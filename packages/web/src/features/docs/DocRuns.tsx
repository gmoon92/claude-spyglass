/**
 * features/docs/DocRuns.tsx — 에이전트 문서의 최근 30일 실행: 쓴 양, 횟수, 실제로 쓴 모델
 *
 * 첫 답이 올 때까지 아래 두 칸도 함께 감춘다(docs.css). 모델이 몇 줄일지 몰라 먼저 세우면 밀린다.
 * 호출 흐름: DocDetail → <DocRuns/> → /api/docs-health/docs/:id/runs.
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { DocRuns as Runs } from '@spyglass/types';
import { usedName } from '../../components/picture/words';
import { modelName } from '../../components/render/model-classify';
import { useLiveRead } from '../../lib/use-live-read';
import { useLocalDay } from '../../lib/use-local-day';

export function DocRuns({ id }: { id: number }): ReactElement | null {
  const { t } = useTranslation();
  const { value, waiting, failed, again } = useLiveRead<Runs>(`/api/docs-health/docs/${id}/runs`, true, useLocalDay());
  return (
    <section className="docs-runs kit-num" data-waiting={waiting && !value ? '' : undefined}>
      <h2>{t('ui:docs-detail.runs-title')}</h2>
      {value ? <Filled value={value} /> : failed ? <p className="kit-sub">{t('ui:panels.broken')} <button type="button" className="kit-btn text" onClick={again}>{t('ui:load-failed.retry')}</button></p> : null}
    </section>
  );
}

function Filled({ value: { runs, weight, guessed, models } }: { value: Runs }): ReactElement {
  const { t } = useTranslation();
  if (runs === 0) return <p className="kit-sub">{t('ui:docs-detail.runs-none')}</p>;
  const times = (n: number): string => t('ui:panels.times', { n: n.toLocaleString(), count: n });
  return (
    <div className="docs-cols">
      <dl>
        <div><dt>{t('ui:docs-detail.runs-used')}</dt><dd>{usedName(weight)}</dd></div>
        <div><dt>{t('ui:docs-detail.runs-count')}</dt><dd>{times(runs)}</dd></div>
      </dl>
      <div>
        <h3 className="kit-sub">{t('ui:docs-detail.runs-models')}</h3>
        <ul>
          {models.map((m) => (
            <li key={m.model ?? ''}>
              <span><b>{m.model ? modelName(m.model) : t('ui:today.unknown')}</b><span>{times(m.runs)} {usedName(m.weight)}</span></span>
              <span className="meter" aria-hidden="true"><b style={{ width: `${weight > 0 ? (m.weight / weight) * 100 : 0}%` }} /></span>
            </li>
          ))}
        </ul>
        {guessed > 0 ? <p className="kit-sub kit-small">{t('ui:docs-detail.runs-guessed', { of: runs.toLocaleString(), n: guessed.toLocaleString(), count: runs })}</p> : null}
      </div>
    </div>
  );
}
