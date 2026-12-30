/**
 * features/dashboard/UsageInsights.tsx — 홈 일별 카드: 오늘 사용량·평소 대비·14일 막대·비싼 세션 (4.17 F05·AS-13, 시안 v4)
 *
 * 책임:
 *  - "오늘 많이 썼나": 큰 숫자는 오늘 사용량(비용 무게 — 토큰 종류마다 공개 단가 비율로 무게를 준 값, 청구 금액 아님).
 *    옆에 "평소의 1.3배" 와 평소 값. 쓴 날이 7일 미만이면 "평소 비교 전" 과 쌓인 날 수(비교하지 않는다).
 *  - "요즘 얼마나 쓰나": 최근 14일 사용량 막대(오늘 칸 표시, 빈 날은 "기록 없음").
 *  - "어디에 많이 들었나"(비싼 세션)는 기간 단추를 따르는 제 카드(ExpensiveSessions)로 갔다(5.2 4b-2, K3).
 *    행 마크업은 여기 UsageTopList 하나 — 제목은 목록·상세와 같은 세션 제목(session-title sessionTitleOf, 5.1 C10),
 *    제목·프로젝트는 가리기 대상(.usage-top-text·.usage-top-project).
 *  - 보일 것이 없으면(14일 모두 0, 읽기 실패) 아무것도 그리지 않는다.
 *  문구는 한 줄 한 정보 — 줄표·가운데점을 쓰지 않는다(시안 v4 규칙).
 *
 * 의존성: lib/usage-insights-api(useUsageToday — 계산은 서버 /api/usage/today), lib/formatters(fmtToken),
 *   components/render/extract(extractFirstPrompt — 세션 행과 같은 제목), react-i18next(ui:usage-insights.*).
 * 호출 흐름: HomeLayout 1차 자리 → <UsageInsightsView data/>(useUsageToday 는 HomeLayout) · ExpensiveSessions → <UsageTopList/>.
 */
import { Fragment, type ReactElement, type ReactNode } from 'react';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { copyTarget } from '../../lib/copy-target';
import { useTranslation } from 'react-i18next';
import { fmtToken } from '../../lib/formatters';
import { USAGE_METHOD } from './usage-method';
import { extractFirstPrompt } from '../../components/render/extract';
import { sessionTitleOf } from '../session-detail/session-title';
import { useUsageToday, type UsageToday, type UsageTopSession } from '../../lib/usage-insights-api';
import { Chevron } from '../../components/design-system/icons/Chevron';
import { Skeleton } from '../../components/Skeleton';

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
  /** 값을 센 시각 — 오래됐을 때만 보인다(components/AsOf). */
  asOf?: ReactNode;
}

/**
 * 세션 제목 — 목록(SessionRow)·상세 머리와 같은 sessionTitleOf. 자동 입력만이면 목록과 같은 대체 문구.
 * 옛 서버(필드 없음)면 예전처럼 첫 입력 첫 줄. 모르면 null(호출처가 id 앞 8자로).
 */
export function titleOf(s: UsageSessionLike | undefined, autoLabel: string): string | null {
  if (!s) return null;
  const title = sessionTitleOf(s);
  if (title.state === 'text') return title.text;
  if (title.state === 'none') return autoLabel;
  const p = extractFirstPrompt(s.first_prompt_payload);
  const line = typeof p === 'string' ? p.split('\n')[0].trim() : '';
  return line || null;
}

/** 보일 것이 있는가 — 14일 중 쓴 날이 있다. 없으면 뷰는 null(홈은 빈 카드로 자리를 지킨다). */
export function usageHasContent(data: UsageToday | null | undefined): boolean {
  return !!data && data.days.some((d) => d.weight > 0);
}

export interface UsageTopListProps {
  top: ReadonlyArray<UsageTopSession>;
  sessions: ReadonlyArray<UsageSessionLike>;
  onOpenSession: (sessionId: string) => void;
  /** 세션 목록을 아직 받는 중 — 제목을 모르는 행에 id 를 잠깐 보이지 않고 제목 자리만 둔다. */
  titlesLoading?: boolean;
}

/**
 * 비싼 세션 행 목록 — 사용량 · 제목 · 프로젝트. 누르면 onOpenSession(호출처가 가장 큰 턴을 고른 채로 연다).
 * 목록에 없는 세션은 id 앞 8자. 무게 0 인 행은 뺀다.
 */
export function UsageTopList({ top, sessions, onOpenSession, titlesLoading = false }: UsageTopListProps): ReactElement | null {
  const { t } = useTranslation();
  const pa = usePrivacyAlias();
  const rows = top.filter((s) => s.weight > 0);
  if (rows.length === 0) return null;
  const byId = new Map(sessions.map((s) => [s.id, s]));
  return (
    <ol className="usage-top-list">
      {rows.map((s) => {
        const row = byId.get(s.sessionId);
        const title = titleOf(row, t('ui:detail-view.auto-only-title')) ?? s.sessionId.slice(0, 8);
        const project = row?.project_name ?? s.projectName;
        return (
          <li key={s.sessionId} {...copyTarget({ id: s.sessionId }, pa.masked)}>
            <button
              type="button"
              className="usage-top-row"
              data-tip={t(`${K}.top-row-tip`, { weight: fmtToken(s.weight) })}
              onClick={() => onOpenSession(s.sessionId)}
            >
              <span className="usage-top-tokens">{fmtToken(s.weight)}</span>
              {/* 가리기(4.17 E5): 제목은 '세션 n', 프로젝트는 '프로젝트 n'(서버 고정 번호 alias_no·project_alias_no). */}
              {!row && titlesLoading
                ? <Skeleton className="usage-top-text" width="60%" />
                : <span className="usage-top-text">{pa.session(row?.alias_no ?? null, title)}</span>}
              {project ? <span className="usage-top-project">{pa.project(row?.project_alias_no ?? s.projectAliasNo ?? null, project)}</span> : null}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** fmtToken 결과를 숫자와 단위(k·M·B)로 나눈다 — 큰 숫자에서 단위만 작게(시안 「3.1M」). */
export function splitUnit(text: string): [string, string] {
  const m = /^(.*?)([kMB])$/.exec(text);
  return m ? [m[1], m[2]] : [text, ''];
}

/** 바닥 「계산 방식」 접힘 — 첫 응답 전에는 오늘 원 토큰 줄만 없다. */
function UsageMethod({ tokens }: { tokens?: number }): ReactElement {
  const { t } = useTranslation();
  return (
    <details className="usage-method">
      <summary><Chevron className="ds-chevron usage-method-chevron" size={10} aria-hidden="true" />{t(`${K}.method`)}</summary>
      <dl>
        {USAGE_METHOD.map(([key, factor]) => (
          <Fragment key={key}><dt>{t(key)}</dt><dd>{factor}</dd></Fragment>
        ))}
      </dl>
      {tokens === undefined ? null : <p>{t(`${K}.raw-today`, { tokens: fmtToken(tokens) })}</p>}
      <p>{t(`${K}.not-billing`)}</p>
    </details>
  );
}

/** 첫 응답 전 — 값이 온 카드와 같은 틀(머리·큰 숫자·14일 막대 자리·계산 방식)에 값 자리만 비운다. */
export function UsageInsightsLoading(): ReactElement {
  const { t } = useTranslation();
  return (
    <section className="usage-insights usage-insights--loading" aria-label={t(`${K}.aria`)} aria-busy="true">
      <header className="home-card-head usage-head">
        <h2 className="home-card-title">{t(`${K}.title`)}</h2>
        <span className="home-card-period">{t(`${K}.trend`)}</span>
      </header>
      <div className="usage-number">
        <strong className="usage-weight"><Skeleton className="usage-weight-sk" /></strong>
        <span className="usage-compare">
          <b><Skeleton variant="line-lg" width={72} /></b>
          <small><Skeleton variant="line-sm" width={96} /></small>
        </span>
      </div>
      <div className="usage-chart">
        <div className="usage-chart-body"><span /><div className="usage-day-bars" /></div>
        <div className="usage-chart-dates" aria-hidden="true"><span>{'\u00a0'}</span></div>
      </div>
      <UsageMethod />
    </section>
  );
}

/**
 * 순수 뷰. 보일 것이 없으면 null.
 * 시안 순서(H1·H4·H5·H13, 디자인 충실도 DF-1): 머리 「오늘 사용량 | 최근 14일 추이」 → 큰 숫자(오늘)와 평소 대비 →
 * 카드 폭 전체 14일 막대(세로 눈금 최대·절반·0, 아래 날짜 처음·가운데·오늘) → 바닥 「계산 방식」 접힘.
 */
export function UsageInsightsView({ data, asOf }: UsageInsightsViewProps): ReactElement | null {
  const { t, i18n } = useTranslation();
  if (!data || !usageHasContent(data)) return null;

  const max = Math.max(0, ...data.days.map((d) => d.weight));
  const lastIdx = data.days.length - 1;
  const midIdx = Math.floor(data.days.length / 2);
  const dateFmt = new Intl.DateTimeFormat(i18n.language || undefined, { month: 'short', day: 'numeric' });
  const [num, unit] = splitUnit(fmtToken(data.weight));

  return (
    <section className="usage-insights" role="group" aria-label={t(`${K}.aria`)}>
      <header className="home-card-head usage-head">
        <h2 className="home-card-title" data-tip={t('ui:help.glossary.usage-weight.desc')}>{t(`${K}.title`)}</h2>
        <span className="home-card-period">{t(`${K}.trend`)}{asOf}</span>
      </header>
      <div className="usage-number">
        <strong className="usage-weight" aria-label={t(`${K}.today-aria`, { weight: fmtToken(data.weight) })}>
          {num}
          {unit ? <span className="usage-weight-unit">{unit}</span> : null}
        </strong>
        {data.ratio != null && data.typicalWeight != null ? (
          <span className="usage-compare" data-tip={t('ui:help.glossary.usual.desc')}>
            <b>{t(`${K}.ratio`, { ratio: Math.round(data.ratio * 10) / 10 })}</b>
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
      {/* 큰 숫자는 오늘 값이다. 막대는 14일(머리 오른쪽 「최근 14일 추이」) — 눈금은 가장 큰 날 기준. */}
      <figure className="usage-chart" aria-label={t(`${K}.period`)}>
        <div className="usage-chart-body">
          <div className="usage-chart-scale" aria-hidden="true">
            <span>{fmtToken(max)}</span>
            <span>{fmtToken(max / 2)}</span>
            <span>0</span>
          </div>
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
        <figcaption className="usage-chart-dates" aria-hidden="true">
          <span>{data.days.length ? dateFmt.format(data.days[0].dayStart) : ''}</span>
          <span>{data.days.length > 2 ? dateFmt.format(data.days[midIdx].dayStart) : ''}</span>
          <span>{t(`${K}.period-today`)}</span>
        </figcaption>
      </figure>
      <UsageMethod tokens={data.tokens} />
    </section>
  );
}

/** 홈 일별 카드 — 읽기 전이거나 실패하면 아무것도 그리지 않는다. */
export function UsageInsights({
  project,
}: {
  /** 프로젝트 범위(null/미지정 = 모든 프로젝트). */
  project?: string | null;
}): ReactElement | null {
  const data = useUsageToday(project);
  return <UsageInsightsView data={data ?? null} />;
}
