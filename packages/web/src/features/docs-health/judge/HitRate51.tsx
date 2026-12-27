/**
 * features/docs-health/judge/HitRate51.tsx — 문서 패널 5.1 히트율 칸(hitrate-plan 1절 2차, 시안 hit51)
 *
 * 책임:
 *  - 5.0 판정 칸(규칙 기반 히트율) 자리를 대신한다. 큰 글자는 K1 분모(불림 + 규칙 놓침 + 다시 부름 + 판정 놓침) 기준:
 *    분모 0 '사례 없음', 1~9 '사례 n/10'(K5), 10 이상 '%'. 문턱 색은 칠하지 않는다(K10).
 *  - 구성 칸 3(불림·규칙 놓침·판정 놓침) + 칸 2(오발·보류). 규칙 놓침 칸 = 규칙 기반 놓침 + 다시 부름(강한 신호).
 *  - 자동 호출 대상이 아닌 문서(K2, 명령 포함)는 히트율 대신 직접 호출 수와 안내.
 *  - children 자리: 표본 부족 효과 한 줄(judge/DocEffect DocEffectLine, 패널이 넣음)과 ops 의 중단 칸이 붙는다.
 *
 * 의존성: react-i18next, lib/docs-health-cases-api(caseRate·DocCases), lib/formatters, app/shell/ShellIcon.
 */
import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { caseRate, type DocCases } from '../../../lib/docs-health-cases-api';
import { fmt } from '../../../lib/formatters';
import { ShellIcon } from '../../../app/shell/ShellIcon';

export function HitRate51({ data, broad, guided, period, hasRule, rulesUnread, interruptCell, children }: {
  data: DocCases;
  /** 이 문서에 '스킬로만' 규칙이 있나 — 없으면 규칙 놓침 칸은 0 이 아니라 '—'(디자이너 4 K5 갱신). */
  hasRule: boolean;
  /** 규칙 파일을 다 읽지 못했나 — 「규칙이 없는 문서」 라고 하지 않는다. */
  rulesUnread: boolean;
  /** 둘째 줄 가운데 '중단' 칸(K12, ops InterruptCount). 없으면 오발·보류 두 칸. */
  interruptCell?: ReactNode;
  /** 넓은 규칙(K9) — 손볼 순위에서 빠졌다는 안내. */
  broad: boolean;
  /** 지침 적용 중(K11) 턴 수 — 불림 칸 아래 한 줄(5.0 규칙 결과에서 온다). */
  guided: number;
  /** 기간 글('최근 30일' 등). */
  period: string;
  children?: ReactNode;
}): ReactElement {
  const { t } = useTranslation();
  if (!data.auto_invocable) {
    return (
      <section className="dhd-sec" data-dh51="hit">
        <div className="dhd-verdict">
          <span>{t('ui:docs-health.judge.manual.label')}</span>
          <strong className="data-num">{fmt(data.direct_calls)}</strong>
          <p>{period}</p>
        </div>
        <div className="dhd-state" data-tone="neutral">
          <ShellIcon name="info" className="dhd-icon" />
          <div><b>{t('ui:docs-health.judge.manual.title')}</b><p>{t('ui:docs-health.judge.manual.body')}</p></div>
        </div>
      </section>
    );
  }
  const r = caseRate(data.rate);
  const parts = data.rate;
  const strong = parts ? parts.rule_miss + parts.recall_miss : null;
  return (
    <section className="dhd-sec" data-dh51="hit">
      <div className="dhd-verdict">
        <span data-tip={t('ui:docs-health.judge.rate.label-tip')}>{t('ui:docs-health.judge.rate.label')}</span>
        <strong className="dhd-big" data-ratio={r.kind}>
          {r.kind === 'rate' ? <><span className="data-num">{Math.round(r.rate * 100)}</span><small>%</small></> : null}
          {r.kind === 'count' ? (
            <span className="dhd-count" data-tip={t('ui:docs-health.ratio.cases-tip', { needed: r.needed })}>
              {t('ui:docs-health.ratio.cases', { count: r.total, needed: r.needed })}
            </span>
          ) : null}
          {r.kind === 'empty' ? <span className="dhd-count dhd-faint" data-tip={t('ui:docs-health.ratio.empty-tip')}>{t('ui:docs-health.ratio.empty')}</span> : null}
          {r.kind === 'none' ? <span className="dhd-faint" aria-hidden="true">-</span> : null}
        </strong>
        <p>{r.kind === 'rate' || r.kind === 'count' ? t('ui:docs-health.judge.rate.line', { total: r.total, called: r.called }) : period}</p>
      </div>
      {parts ? (
        <>
          <dl className="dhd-counts dhd-counts-3">
            <div>
              <dt>{t('ui:docs-health.judge.count.called')}</dt>
              <dd className="data-num">{fmt(parts.called)}</dd>
              {guided > 0 ? (
                <dd className="dhd-subline" data-tip={t('ui:docs-health.detail.count.guided-tip')}>
                  {t('ui:docs-health.detail.count.guided', { count: guided })}
                </dd>
              ) : null}
            </div>
            {hasRule ? (
              <Cell label={t('ui:docs-health.judge.count.strong')} tip={t('ui:docs-health.judge.count.strong-tip')} value={strong ?? 0} />
            ) : (
              <div>
                <dt data-tip={t('ui:docs-health.judge.count.strong-tip')}>{t('ui:docs-health.judge.count.strong')}</dt>
                <dd className="dhd-faint" data-tip={t(rulesUnread ? 'ui:docs-health.detail.no-rule.unread-body' : 'ui:docs-health.judge.count.no-rule-tip')}>—</dd>
              </div>
            )}
            <Cell label={t('ui:docs-health.judge.count.judged')} tip={t('ui:docs-health.judge.count.judged-tip')} value={parts.judged_miss} />
          </dl>
          <dl className={interruptCell ? 'dhd-counts dhd-counts-3' : 'dhd-counts dhd-counts-2'}>
            <Cell label={t('ui:docs-health.judge.count.misfire')} tip={t('ui:docs-health.judge.count.misfire-tip')} value={parts.misfire} />
            {interruptCell}
            <Cell label={t('ui:docs-health.judge.count.held')} tip={t('ui:docs-health.judge.count.held-tip')} value={parts.held} />
          </dl>
        </>
      ) : null}
      {broad ? <p className="dhd-note">{t('ui:docs-health.judge.broad-note')}</p> : null}
      <p className="dhd-scope"><ShellIcon name="clock" className="dhd-icon" />{period}</p>
      {children}
    </section>
  );
}

function Cell({ label, tip, value }: { label: string; tip: string; value: number }): ReactElement {
  return (
    <div>
      <dt data-tip={tip}>{label}</dt>
      <dd className={value ? 'data-num' : 'data-num dhd-faint'}>{fmt(value)}</dd>
    </div>
  );
}
