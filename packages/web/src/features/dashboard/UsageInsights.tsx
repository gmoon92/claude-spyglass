/**
 * features/dashboard/UsageInsights.tsx — 홈 일별 카드: 오늘 사용량·평소 대비·14일 막대·비싼 세션 (4.17 F05·AS-13, 시안 v4)
 *
 * 책임:
 *  - "오늘 많이 썼나": 큰 숫자는 오늘 사용량(비용 무게 — 토큰 종류마다 공개 단가 비율로 무게를 준 값, 청구 금액 아님).
 *    옆에 "평소의 1.3배" 와 평소 값. 쓴 날이 7일 미만이면 "평소 비교 전" 과 쌓인 날 수(비교하지 않는다).
 *  - "요즘 얼마나 쓰나": 최근 14일 사용량 막대(오늘 칸 표시, 빈 날은 "기록 없음").
 *  - "어디에 많이 들었나": 오늘 사용량 큰 세션 3개. 누르면 그 세션 상세를 가장 큰 턴을 고른 채로 연다(호출처).
 *    제목은 목록·상세와 같은 세션 제목(session-title sessionTitleOf — 첫 사람 입력, 자동 입력만이면 같은 대체 문구, 5.1 C10).
 *    제목·프로젝트는 가리기 대상(.usage-top-text·.usage-top-project).
 *  - 보일 것이 없으면(14일 모두 0, 비싼 세션 없음, 읽기 실패) 아무것도 그리지 않는다.
 *  문구는 한 줄 한 정보 — 줄표·가운데점을 쓰지 않는다(시안 v4 규칙).
 *
 * 의존성: lib/usage-insights-api(useUsageToday — 계산은 서버 /api/usage/today), lib/formatters(fmtToken),
 *   components/render/extract(extractFirstPrompt — 세션 행과 같은 제목), react-i18next(ui:usage-insights.*).
 * 호출 흐름: BrowseLayout .charts-inner(기본 화면) → <UsageInsights project sessions onOpenSession/> → useUsageToday → View.
 */
import { Fragment, type ReactElement } from 'react';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { useTranslation } from 'react-i18next';
import { fmtToken } from '../../lib/formatters';
import { USAGE_METHOD } from './usage-method';
import { extractFirstPrompt } from '../../components/render/extract';
import { sessionTitleOf } from '../session-detail/session-title';
import { useUsageToday, type UsageToday } from '../../lib/usage-insights-api';
import { Chevron } from '../../components/design-system/icons/Chevron';

const K = 'ui:usage-insights';

/** 제목을 찾는 데 쓰는 세션 목록 행(sse-store 세션·프로젝트 세션). */
export interface UsageSessionLike {
  id: string;
  project_name?: string | null;
  first_prompt_payload?: string | null;
  /** 첫 사람 입력(서버 first_human_prompt) — null 이면 자동 입력만, 필드가 없으면 옛 서버. */
  first_human_prompt?: { text: string } | null;
  /** 가리기 고정 별칭 번호(4.17 E5, 서버 Migration 081). */
  alias_no?: number | null;
  project_alias_no?: number | null;
}

export interface UsageInsightsViewProps {
  data: UsageToday | null;
  sessions: ReadonlyArray<UsageSessionLike>;
  onOpenSession: (sessionId: string) => void;
}

/**
 * 세션 제목 — 목록(SessionRow)·상세 머리와 같은 sessionTitleOf. 자동 입력만이면 목록과 같은 대체 문구.
 * 옛 서버(필드 없음)면 예전처럼 첫 입력 첫 줄. 모르면 null(호출처가 id 앞 8자로).
 */
function titleOf(s: UsageSessionLike | undefined, autoLabel: string): string | null {
  if (!s) return null;
  const title = sessionTitleOf(s);
  if (title.state === 'text') return title.text;
  if (title.state === 'none') return autoLabel;
  const p = extractFirstPrompt(s.first_prompt_payload);
  const line = typeof p === 'string' ? p.split('\n')[0].trim() : '';
  return line || null;
}

/** 보일 것이 있는가 — 14일 중 쓴 날이 있거나 오늘 비싼 세션이 있다. 없으면 뷰는 null(홈은 빈 카드로 자리를 지킨다). */
export function usageHasContent(data: UsageToday | null | undefined): boolean {
  return !!data && (data.days.some((d) => d.weight > 0) || data.topSessions.some((s) => s.weight > 0));
}

/** 순수 뷰. 보일 것이 없으면 null. */
export function UsageInsightsView({ data, sessions, onOpenSession }: UsageInsightsViewProps): ReactElement | null {
  const { t, i18n } = useTranslation();
  const pa = usePrivacyAlias();
  if (!data) return null;
  const hasDays = data.days.some((d) => d.weight > 0);
  const top = data.topSessions.filter((s) => s.weight > 0);
  if (!hasDays && top.length === 0) return null;

  const max = Math.max(0, ...data.days.map((d) => d.weight));
  const lastIdx = data.days.length - 1;
  const dateFmt = new Intl.DateTimeFormat(i18n.language || undefined, { month: 'short', day: 'numeric' });
  const byId = new Map(sessions.map((s) => [s.id, s]));

  return (
    <div className="usage-insights" role="group" aria-label={t(`${K}.aria`)}>
      <div className="usage-section usage-daily">
        <span className="cache-panel-label" data-tip={t('ui:help.glossary.usage-weight.desc')}>
          {t(`${K}.label`)} <span className="usage-period">{t(`${K}.period-today`)}</span>
        </span>
        <div className="usage-number">
          <strong className="usage-weight" aria-label={t(`${K}.today-aria`, { weight: fmtToken(data.weight) })}>
            {fmtToken(data.weight)}
          </strong>
          {data.ratio != null && data.typicalWeight != null ? (
            <span className="usage-compare" data-tip={t('ui:help.glossary.usual.desc')}>
              <b>{t(`${K}.ratio`, { ratio: data.ratio })}</b>
              <small>{t(`${K}.typical`, { weight: fmtToken(data.typicalWeight) })}</small>
            </span>
          ) : data.typicalWeight === 0 ? (
            // 기록은 7일 넘게 있는데 지금 시각까지는 평소 거의 안 썼다(중앙값 0) — 나눌 수 없을 뿐 비교 전이 아니다(검증 R-U7).
            <span className="usage-compare usage-compare--none" data-tip={t('ui:help.glossary.usual.desc')}>
              <b>{data.weight > 0 ? t(`${K}.typical-zero`) : t(`${K}.today-none`)}</b>
            </span>
          ) : (
            <span className="usage-compare usage-compare--none" data-tip={t(`${K}.no-compare-tip`)}>
              <b>{t(`${K}.no-compare`)}</b>
              <small>{t(`${K}.history`, { days: data.daysOfHistory })}</small>
            </span>
          )}
        </div>
        {/* 큰 숫자는 오늘 값이다. 기간 '최근 14일' 은 막대에만 붙여 숫자가 14일 합계로 읽히지 않게 한다(디자이너 대조 4). */}
        <div className="usage-days">
          <span className="usage-period">{t(`${K}.period`)}</span>
          <div className="usage-day-bars">
            {data.days.map((d, i) => {
              const date = dateFmt.format(d.dayStart);
              const tip = d.weight > 0
                ? t(`${K}.day-tip`, { date, weight: fmtToken(d.weight) })
                : t(`${K}.day-empty`, { date });
              return (
                <span key={d.dayStart} className={i === lastIdx ? 'usage-day is-today' : 'usage-day'} data-tip={tip} aria-label={tip}>
                  <span className="usage-day-bar" style={{ height: `${max > 0 ? Math.round((d.weight / max) * 100) : 0}%` }} />
                </span>
              );
            })}
          </div>
        </div>
        <details className="usage-method">
          <summary><Chevron className="ds-chevron usage-method-chevron" size={10} aria-hidden="true" />{t(`${K}.method`)}</summary>
          <dl>
            {USAGE_METHOD.map(([key, factor]) => (
              <Fragment key={key}><dt>{t(key)}</dt><dd>{factor}</dd></Fragment>
            ))}
          </dl>
          <p>{t(`${K}.raw-today`, { tokens: fmtToken(data.tokens) })}</p>
          <p>{t(`${K}.not-billing`)}</p>
        </details>
      </div>
      {top.length > 0 ? (
        <div className="usage-section usage-top">
          <span className="cache-panel-label" data-tip={t(`${K}.top-tip`)}>
            {t(`${K}.top-label`)} <span className="usage-period">{t(`${K}.top-period`)}</span>
          </span>
          <ol className="usage-top-list">
            {top.map((s) => {
              const row = byId.get(s.sessionId);
              const title = titleOf(row, t('ui:detail-view.auto-only-title')) ?? s.sessionId.slice(0, 8);
              return (
                <li key={s.sessionId}>
                  <button
                    type="button"
                    className="usage-top-row"
                    data-tip={t(`${K}.top-row-tip`, { weight: fmtToken(s.weight) })}
                    onClick={() => onOpenSession(s.sessionId)}
                  >
                    <span className="usage-top-tokens">{fmtToken(s.weight)}</span>
                    {/* 가리기(4.17 E5): 제목은 '세션 n', 프로젝트는 '프로젝트 n'(서버 고정 번호 alias_no·project_alias_no). */}
                    <span className="usage-top-text">{pa.session(row?.alias_no ?? null, title)}</span>
                    {row?.project_name ? <span className="usage-top-project">{pa.project(row?.project_alias_no ?? null, row.project_name)}</span> : null}
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      ) : null}
    </div>
  );
}

/** 홈 일별 카드 — 읽기 전이거나 실패하면 아무것도 그리지 않는다. */
export function UsageInsights({
  project,
  sessions,
  onOpenSession,
}: {
  /** 대시보드 프로젝트 필터(null/미지정 = 모든 프로젝트). */
  project?: string | null;
  sessions: ReadonlyArray<UsageSessionLike>;
  onOpenSession: (sessionId: string) => void;
}): ReactElement | null {
  const data = useUsageToday(project);
  return <UsageInsightsView data={data ?? null} sessions={sessions} onOpenSession={onOpenSession} />;
}
