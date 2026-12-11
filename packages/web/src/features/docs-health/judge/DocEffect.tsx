/**
 * features/docs-health/judge/DocEffect.tsx — 문서 건강 5.1 고친 뒤 효과(HR6, 기획 hitrate-plan 6절·K6)
 *
 * 책임:
 *  - useDocEffect: 문서 하나의 효과 응답을 읽는다(문서·프로젝트가 바뀔 때만 다시). 404 는 unavailable(옛 서버, 칸 숨김),
 *    고친 적 없는 문서는 ready + null, 그 밖의 실패는 unreadable. 다른 문서로 가면 앞 문서 숫자를 바로 버린다.
 *  - DocEffectLine: 비교가 아직 안 되는 상태를 히트율 칸 맨 아래 한 줄로 — 시안 effectLine.
 *    short(표본 부족) = '고친 뒤 효과' · '{날짜}에 고침' · '사람 턴 n/20'. 툴팁 문장은 화면 읽기 프로그램에도
 *    읽히게 aria-describedby 로 숨은 글을 가리킨다(data-tip 은 보이는 툴팁일 뿐 읽히지 않는다).
 *    waiting(고친 지 창 길이가 안 지남) = 같은 모양에 '비교까지 n일'(남은 날 0·없음은 그리지 않음), 툴팁은 '창이 모이면 비교'.
 *    trimmed(원본 정리로 비교 불가 — 할 일이 없고 숫자가 앞으로도 안 나옴)·ready 는 그리지 않는다(디자이너 4 확인).
 *  - DocEffectSection: ready 일 때만 '설명에 넣을 말' 다음 절 — 시안 effect51(놓침 전후, 전후 표, 같은 기간 바뀐 문서 경고).
 *    판정 비율·후보 수는 양쪽이 다 없으면(판정·매칭 저장 전) 그 줄을 뺀다. 보류는 서버가 합계만 주므로 표 아래 한 줄.
 *  - 비교 상태 판단은 서버 몫(status)이다. 여기서 human_turns 로 다시 판단하지 않는다.
 *
 * 의존성: react-i18next, lib/docs-health-cases-api(fetchDocEffect·DocEffect), lib/formatters(fmt), lib/i18n-utils(getLocale),
 *   app/shell/ShellIcon. CSS: assets/css/meta-docs.css 끝 '문서 건강 5.1 효과·프로젝트 비교' 블록(.dhd-fx-*·.dhd-sr).
 * 호출 흐름: DocsHealthDetail(패널, 대장 몫) → useDocEffect(docId, 선택 프로젝트) 한 번 →
 *   히트율 칸 안 맨 아래 DocEffectLine · '설명에 넣을 말' 다음 DocEffectSection 에 같은 effect 를 넘긴다.
 */
import { useEffect, useId, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ShellIcon } from '../../../app/shell/ShellIcon';
import { fetchDocEffect, type DocEffect, type EffectSide } from '../../../lib/docs-health-cases-api';
import { fmt } from '../../../lib/formatters';
import { getLocale } from '../../../lib/i18n-utils';

export interface DocEffectState {
  status: 'loading' | 'ready' | 'unavailable' | 'unreadable';
  /** ready 이고 고친 적이 있을 때만 값. 고친 적 없음·그 밖의 상태는 null. */
  data: DocEffect | null;
}

const LOADING: DocEffectState = { status: 'loading', data: null };

/** 문서·프로젝트마다 효과를 한 번 읽는다. project 가 null 이면 서버가 비교 프로젝트를 고른다. */
export function useDocEffect(docId: number, project: string | null): DocEffectState {
  const key = `${docId}\n${project ?? ''}`;
  const [state, setState] = useState<{ key: string; value: DocEffectState }>({ key, value: LOADING });
  useEffect(() => {
    const ac = new AbortController();
    void fetchDocEffect(docId, project, ac.signal).then((r) => {
      if (ac.signal.aborted) return;
      setState({ key, value: r.kind === 'ready' ? { status: 'ready', data: r.data } : { status: r.kind, data: null } });
    });
    return () => ac.abort();
  }, [docId, project, key]);
  // 키가 바뀐 첫 그림에서는 앞 문서의 결과를 쓰지 않는다(효과가 돌기 전 한 번 그려지는 사이 다른 문서 숫자가 보이지 않게).
  return state.key === key ? state.value : LOADING;
}

/** 고친 날 — '11월 28일'(언어별 월·일). 서버 changed_at 을 그대로 보인다(시각은 동기화 시점이라 빼고 날짜만). */
function changedDay(ts: number): string {
  return new Intl.DateTimeFormat(getLocale(), { month: 'long', day: 'numeric' }).format(new Date(ts));
}

/** 표본 부족·기다림 한 줄. 그 밖의 상태는 null. */
export function DocEffectLine({ effect }: { effect: DocEffect }): ReactElement | null {
  const { t } = useTranslation();
  const tipId = useId();
  const short = effect.status === 'short';
  // 남은 날 0 은 서버가 ready·short 로 넘길 날이다 — '비교까지 0일' 을 보이지 않는다(디자이너 4).
  const waiting = effect.status === 'waiting' && effect.days_left !== null && effect.days_left > 0;
  if (!short && !waiting) return null;
  const tip = short
    ? t('ui:docs-health.effect.short-tip', { days: effect.window_days, min: effect.min_turns })
    : t('ui:docs-health.effect.waiting-tip', { days: effect.window_days });
  const value = short
    ? t('ui:docs-health.effect.turns-progress', { n: effect.n ?? 0, min: effect.min_turns })
    : t('ui:docs-health.effect.waiting', { count: effect.days_left });
  return (
    <p className="dhd-scope dhd-fx-line" data-effect={effect.status}>
      <span><ShellIcon name="pending" className="dhd-icon" />{t('ui:docs-health.effect.title')}</span>
      <span>{t('ui:docs-health.effect.changed-on', { date: changedDay(effect.changed_at) })}</span>
      <span className="data-num" data-tip={tip} aria-describedby={tipId}>{value}</span>
      <span id={tipId} className="dhd-sr">{tip}</span>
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
