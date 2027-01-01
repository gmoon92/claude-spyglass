/**
 * features/dashboard/ModelUsageBars.tsx — 홈 「모델별 사용량」: 모델마다 이름 칩 · 얇은 막대 · % (5.2 4b-1, 컨펌 K4·기획 H10)
 *
 * 책임:
 *  - 예전 「자세히」 의 모델 도넛을 대신한다. 비율은 기간 안 사용량(서버가 준 weight) 기준, 큰 순.
 *    토큰 합은 캐시 읽기가 대부분이라 컨텍스트를 오래 쥔 모델이 커 보인다.
 *  - Claude 계열(haiku·sonnet·opus·fable·mythos)은 제 색, 그 밖(외부·모르는 모델)은 회색(시안 modelBars — 「Claude 계열 색 + 그 밖은 회색」).
 *    모델 이름은 칩(ModelChip)이 그대로 보인다 — '모델 불명' 으로 뭉개지 않는다(원장 모델 표시).
 *  - 목록 칸은 다섯 줄 높이로 고정한다 — 기간마다 모델 수가 달라도 카드가 늘거나 줄지 않는다. 더 많으면 칸 안에서 굴린다.
 *  - 기간 단추를 따르는 카드라 머리에 그 기간을 적는다(B1·D2).
 *
 * 의존성: components/render/model(ModelChip)·model-classify(modelClassOf), react-i18next.
 * 호출 흐름: HomeLayout → useHomeData(GET /api/metrics/model-usage?기간) → <ModelUsageBars rows periodLabel/>
 */
import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ModelChip } from '../../components/render/model';
import { modelClassOf } from '../../components/render/model-classify';
import { Skeleton } from '../../components/Skeleton';

/** 목록 칸에 한 번에 보이는 줄 수 — cache-panel.css .home-models-body 높이와 같다. */
const VISIBLE_ROWS = 5;

/** 제 색으로 칠하는 Claude 계열. 그 밖은 'other'(회색). */
const CLAUDE_FAMILIES = new Set(['haiku', 'sonnet', 'opus', 'fable', 'mythos']);

export interface ModelShare {
  model: string;
  /** 기간 안 사용량 합 대비 %(소수 한 자리). */
  pct: number;
  /** 막대 색 — Claude 계열 이름 또는 'other'. */
  tone: string;
}

/** /api/metrics/model-usage 행 → 사용량 큰 순 비율. 옛 서버는 weight 를 주지 않아 토큰 합으로 센다. 모양이 틀리거나 합이 0 이면 빈 배열. */
export function modelShares(rows: unknown): ModelShare[] {
  if (!Array.isArray(rows)) return [];
  const list = rows
    .map((r) => (r && typeof r === 'object' ? (r as { model?: unknown; total_tokens?: unknown; weight?: unknown }) : {}))
    .map((r) => ({ model: r.model, used: r.weight ?? r.total_tokens }))
    .filter((r): r is { model: string; used: number } => typeof r.model === 'string' && typeof r.used === 'number' && r.used > 0);
  const total = list.reduce((s, r) => s + r.used, 0);
  if (total <= 0) return [];
  return [...list]
    .sort((a, b) => b.used - a.used)
    .map((r) => {
      const cls = modelClassOf(r.model);
      return { model: r.model, pct: Math.round((r.used / total) * 1000) / 10, tone: CLAUDE_FAMILIES.has(cls) ? cls : 'other' };
    });
}

export interface ModelUsageBarsProps {
  /** GET /api/metrics/model-usage 응답 행. */
  rows: unknown;
  /** 기간 단추의 지금 기간 이름(머리 표시). */
  periodLabel: string;
  /** 값을 센 시각 — 오래됐을 때만 보인다(components/AsOf). */
  asOf?: ReactNode;
  /** 첫 응답 전 — 같은 틀의 스켈레톤. */
  loading?: boolean;
}

export function ModelUsageBars({ rows, periodLabel, asOf, loading = false }: ModelUsageBarsProps): ReactElement {
  const { t } = useTranslation();
  const shares = modelShares(rows);
  return (
    <section className="home-card home-models" data-home-models aria-label={t('ui:home-models.label')} aria-busy={loading || undefined}>
      <header className="home-card-head">
        <h2 className="home-card-title">{t('ui:home-models.label')}</h2>
        <span className="home-card-period" data-tip={t('ui:home-models.period-tip')}>{periodLabel}{asOf}</span>
      </header>
      <div className="home-models-body">
        {shares.length === 0 ? (
          loading ? (
            <div className="model-bars" aria-hidden="true">
              {Array.from({ length: VISIBLE_ROWS }, (_, i) => (
                <span className="model-bar-row" key={i}><Skeleton width={72} /><Skeleton variant="bar" /><Skeleton width={36} /></span>
              ))}
            </div>
          ) : <p className="home-card-empty">{t('ui:empty-state.no-records')}</p>
        ) : (
          <ol className="model-bars">
            {shares.map((s) => (
              <li className="model-bar-row" key={s.model} data-model-row={s.model}>
                <ModelChip r={{ model: s.model }} mini />
                <span className="model-bar-track" aria-hidden="true">
                  <span className="model-bar-fill" data-tone={s.tone} style={{ width: `${Math.max(1, Math.min(100, s.pct))}%` }} />
                </span>
                <b className="data-num" aria-label={t('ui:home-models.row-aria', { model: s.model, pct: s.pct || '<0.1' })}>{s.pct ? `${s.pct}%` : '<0.1%'}</b>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}
