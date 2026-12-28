/**
 * features/docs-health/judge/DocEffect.tsx — 문서 건강 5.1 고친 뒤 효과(HR6, 기획 hitrate-plan 6절·K6)
 *
 * 책임:
 *  - useDocEffect: 문서 하나의 효과 응답을 읽는다(문서·프로젝트가 바뀔 때만 다시). 404 는 unavailable(옛 서버),
 *    고친 적 없는 문서는 ready + null, 그 밖의 실패는 unreadable. 다른 문서로 가면 앞 문서 숫자를 바로 버린다.
 *  - DocEffectLine: 히트율 칸 맨 아래 한 줄 — 시안 effectLine. 답이 오기 전에도, 보일 숫자가 없어도('-') 늘 그린다.
 *    short(표본 부족) = '고친 뒤 효과' · '{날짜}에 고침' · '사람 턴 n/20'. 툴팁 문장은 화면 읽기 프로그램에도
 *    읽히게 aria-describedby 로 숨은 글을 가리킨다(data-tip 은 보이는 툴팁일 뿐 읽히지 않는다).
 *    waiting(고친 지 창 길이가 안 지남) = 같은 모양에 '비교까지 n일'(남은 날 0·없음은 '-'), 툴팁은 '창이 모이면 비교'.
 *    trimmed(원본 정리로 비교 불가 — 할 일이 없고 숫자가 앞으로도 안 나옴)는 '-', ready 는 고친 날만 적는다.
 *  - DocEffectSection: ready 일 때만 '설명에 넣을 말' 다음 절 — 시안 effect51(놓침 전후, 전후 표, 같은 기간 바뀐 문서 경고).
 *    판정 비율·후보 수는 양쪽이 다 없으면(판정·매칭 저장 전) 그 줄을 뺀다. 보류는 서버가 합계만 주므로 표 아래 한 줄.
 *  - 비교 상태 판단은 서버 몫(status)이다. 여기서 human_turns 로 다시 판단하지 않는다.
 *
 * 의존성: react-i18next, lib/docs-health-cases-api(fetchDocEffect·DocEffect), lib/formatters(fmt), lib/i18n-utils(getLocale),
 *   app/shell/ShellIcon. CSS: assets/css/meta-docs.css 끝 '문서 건강 5.1 효과·프로젝트 비교' 블록(.dhd-fx-*·.dhd-sr).
 * 호출 흐름: DocsHealthDetail(패널, 대장 몫) → useDocEffect(docId, 선택 프로젝트) 한 번 →
 *   히트율 칸 안 맨 아래 DocEffectLine · '설명에 넣을 말' 다음 DocEffectSection 에 같은 effect 를 넘긴다.
 */
import { useId, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ShellIcon } from '../../../app/shell/ShellIcon';
import { fetchDocEffect, type DocEffect, type EffectSide } from '../../../lib/docs-health-cases-api';
import { fmt } from '../../../lib/formatters';
import { getLocale } from '../../../lib/i18n-utils';
import { viewKey } from '../../../stores/view-store';
import { useKeptRead } from '../kept-read';
import { SkText } from '../SkText';

export interface DocEffectState {
  status: 'loading' | 'ready' | 'unavailable' | 'unreadable';
  /** ready 이고 고친 적이 있을 때만 값. 고친 적 없음·그 밖의 상태는 null. */
  data: DocEffect | null;
  /** 다시 읽다 실패해 지난 값을 두고 있다. */
  failed?: boolean;
}

/** 문서·프로젝트마다 효과를 읽는다(지난 값 먼저). project 가 null 이면 서버가 비교 프로젝트를 고른다. enabled=false 면 읽지 않고, retry 가 바뀌면 다시 읽는다. */
export function useDocEffect(docId: number, project: string | null, enabled = true, retry = 0): DocEffectState {
  const view = viewKey('doc-effect', docId, project);
  const r = useKeptRead<DocEffect | null>(view, `${view}#${retry}`, enabled, (signal) => fetchDocEffect(docId, project, signal));
  if (!r) return { status: 'loading', data: null };
  return r.kind === 'ready' ? { status: 'ready', data: r.data, failed: r.failed } : { status: r.kind, data: null };
}

/** 고친 날 — '11월 28일'(언어별 월·일). 서버 changed_at 을 그대로 보인다(시각은 동기화 시점이라 빼고 날짜만). */
function changedDay(ts: number): string {
  return new Intl.DateTimeFormat(getLocale(), { month: 'long', day: 'numeric' }).format(new Date(ts));
}

/**
 * 제때 불림 칸 맨 아래 한 줄 — 답이 오기 전에도, 보일 숫자가 없어도 자리가 있다(늦게 온 답이 아래를 밀지 않게).
 * 숫자가 없으면 '-', 비교가 되면(ready) 숫자는 아래 절에 있어 고친 날만 적는다.
 */
export function DocEffectLine({ effect, loading = false }: { effect: DocEffect | null; loading?: boolean }): ReactElement {
  const { t } = useTranslation();
  const tipId = useId();
  const short = effect?.status === 'short';
  // 남은 날 0 은 서버가 ready·short 로 넘길 날이다 — '비교까지 0일' 을 보이지 않는다(디자이너 4).
  const waiting = effect?.status === 'waiting' && effect.days_left !== null && effect.days_left > 0;
  const day = effect ? t('ui:docs-health.effect.changed-on', { date: changedDay(effect.changed_at) }) : null;
  let value: ReactElement | null;
  if (loading) {
    value = <span><SkText chars={16} /></span>;
  } else if (effect && (short || waiting)) {
    const tip = short
      ? t('ui:docs-health.effect.short-tip', { days: effect.window_days, min: effect.min_turns })
      : t('ui:docs-health.effect.waiting-tip', { days: effect.window_days });
    value = (
      <>
        <span className="data-num" data-tip={tip} aria-describedby={tipId}>
          {short
            ? t('ui:docs-health.effect.turns-progress', { n: effect.n ?? 0, min: effect.min_turns })
            : t('ui:docs-health.effect.waiting', { count: effect.days_left })}
        </span>
        <span id={tipId} className="dhd-sr">{tip}</span>
      </>
    );
  } else {
    value = effect?.status === 'ready' ? null : <span className="data-num">-</span>;
  }
  return (
    <p className="dhd-scope dhd-fx-line" data-effect={loading ? 'loading' : effect?.status ?? 'none'} aria-busy={loading || undefined}>
      <span><ShellIcon name="pending" className="dhd-icon" />{t('ui:docs-health.effect.title')}</span>
      {!loading && day ? <span className="dhd-fx-day" data-tip={day}>{day}</span> : null}
      {value}
    </p>
  );
}

const pct = (v: number | null): string => (v === null ? '—' : `${Math.round(v * 100)}%`);
const num = (v: number | null): string => (v === null ? '—' : fmt(v));

/** 비교 절 — ready 일 때만. */
export function DocEffectSection({ effect }: { effect: DocEffect }): ReactElement | null {
  const { t } = useTranslation();
  if (effect.status !== 'ready') return null;
  const days = effect.window_days;
  const { before, after } = effect;
  const has = (k: keyof EffectSide) => before[k] !== null || after[k] !== null;
  const rows: Array<[string, string, string]> = [
    [t('ui:docs-health.effect.row-turns'), fmt(before.human_turns), fmt(after.human_turns)],
    [t('ui:docs-health.effect.row-miss'), num(before.miss), num(after.miss)],
  ];
  if (has('judged_rate')) rows.push([t('ui:docs-health.effect.row-judged-rate'), pct(before.judged_rate), pct(after.judged_rate)]);
  if (has('candidates_per_100')) rows.push([t('ui:docs-health.effect.row-candidates'), num(before.candidates_per_100), num(after.candidates_per_100)]);
  return (
    <section className="dhd-sec" data-effect="ready">
      <h3>{t('ui:docs-health.effect.title')}<small>{t('ui:docs-health.effect.window', { date: changedDay(effect.changed_at), days })}</small></h3>
      <div className="dhd-verdict">
        <span>{t('ui:docs-health.effect.miss')}</span>
        <strong className="data-num">{num(before.miss)}<small className="dhd-fx-arrow" aria-hidden="true">→</small>{num(after.miss)}</strong>
        <p>{t('ui:docs-health.effect.miss-line', { days })}</p>
      </div>
      <table className="dhd-fx-table">
        <thead>
          <tr>
            <th scope="col"><span className="dhd-sr">{t('ui:docs-health.effect.col-item')}</span></th>
            <th scope="col" className="num-col">{t('ui:docs-health.effect.col-before', { days })}</th>
            <th scope="col" className="num-col">{t('ui:docs-health.effect.col-after', { days })}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, b, a]) => (
            <tr key={label}><th scope="row">{label}</th><td className="num-col data-num">{b}</td><td className="num-col data-num">{a}</td></tr>
          ))}
        </tbody>
      </table>
      {effect.held > 0 ? <p className="dhd-note" data-tip={t('ui:docs-health.effect.held-tip')}>{t('ui:docs-health.effect.held', { count: effect.held })}</p> : null}
      {effect.same_doc_changes > 0 ? <p className="dhd-note">{t('ui:docs-health.effect.same-doc', { count: effect.same_doc_changes })}</p> : null}
      {effect.other_changed_docs > 0 ? (
        <div className="dhd-state" data-tone="info">
          <ShellIcon name="info" className="dhd-icon" />
          <div>
            <b>{t('ui:docs-health.effect.others-title', { count: effect.other_changed_docs })}</b>
            <p>{t('ui:docs-health.effect.others-body')}</p>
            {effect.other_changed.length > 0 ? (
              <ul className="dhd-fx-others">{effect.other_changed.map((d) => <li key={`${d.kind}:${d.name}`}><code className="dhd-code">{d.name}</code></li>)}</ul>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
