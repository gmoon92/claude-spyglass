/**
 * features/docs-health/judge/JudgeCard.tsx — 판정 카드와 판정 기록(hitrate-plan 1절 1차·3차, 시안 judgeCard·judgedLog)
 *
 * 책임:
 *  - JudgeCard: 판정 대기 사례 하나를 카드로 — "이 부탁에 {문서} 이 불렸어야 했나요?" + 발췌(겹친 말 강조) +
 *    [맞음][아님][모름](K4) + 개발자 칸(겹침 점수·겹친 말·대신 한 일 3개) + [근거 턴 열기] + 앞·다음 사례.
 *    판정하면 그 사례는 대기에서 빠지고 다음 사례로, '판정을 남겼습니다 · 되돌리기' 띠(5초).
 *  - 상태 변형(기획 1절 표): 설명 없음 → 설명 쓰기 요청문 복사, 사람 턴 부족 → '사람 턴 n/20', 후보 0건·대기 0 → 한 줄로 접힘,
 *    원문 정리됨 → 요약 발췌 표지 또는 '원문이 정리되어 볼 수 없습니다', 가리기 → 발췌·겹친 말·대신 한 일만 가림(단추는 그대로).
 *    자동 호출 대상이 아니면(K2) 카드를 그리지 않는다.
 *  - JudgedLog: 판정 기록(접힘) — 사례마다 [바꾸기] → 세 단추로 다시 판정(같은 키로 덮어씀).
 *
 * 원문(발췌·겹친 말·대신 한 일)은 PrivacyGuard kind="input" + DH_MASK_CLASS(E5).
 * 의존성: react, react-router-dom(Link), react-i18next, lib/docs-health-cases-api, app/browse-route, ../parts, ./use-doc-cases.
 */
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PATH_TOKEN, type CaseExcluded, type DocCases, type JudgedCase, type PendingCase, type Verdict } from '../../../lib/docs-health-cases-api';
import { sessionTurnPath } from '../../../app/browse-route';
import { fmtDayTime } from '../../../lib/formatters';
import { usePrivacyAlias } from '../../../lib/privacy-alias';
import { copyTarget } from '../../../lib/copy-target';
import { PrivacyGuard } from '../../../components/PrivacyGuard';
import { ShellIcon, type ShellIconName } from '../../../app/shell/ShellIcon';
import { BroadRuleTag, DH_MASK_CLASS } from '../parts';
import type { DocCasesState } from './use-doc-cases';

/** 새 카드가 뜬 직후 답 단추를 막는 시간(검증 판정: 300~400ms). */
export const CARD_SETTLE_MS = 350;
/** 판정 수가 이만큼 쌓이면 넣을 말이 믿을 만하다(시안 머리 '판정 n/10'). */
const JUDGED_ENOUGH = 10;
const VERDICTS: ReadonlyArray<{ v: Verdict; icon: ShellIconName }> = [
  { v: 'yes', icon: 'ok' }, { v: 'no', icon: 'close' }, { v: 'unknown', icon: 'help' },
];
/** 키 문자열을 그대로 둔다(locale-unused-keys 가 소스에서 찾는다). */
const VERDICT_KEY: Record<Verdict, string> = {
  yes: 'ui:docs-health.judge.verdict.yes',
  no: 'ui:docs-health.judge.verdict.no',
  unknown: 'ui:docs-health.judge.verdict.unknown',
};

export interface JudgeCardProps {
  docName: string;
  cases: DocCases;
  judge: DocCasesState['judge'];
  undo: DocCasesState['undo'];
  done: DocCasesState['done'];
  failed: boolean;
  /** 판정 저장 중 — 답 단추를 막는다. 없으면 막지 않음. */
  busy?: boolean;
  /** 설명 쓰기 요청문 복사(설명 없음 상태). */
  onCopyDescRequest: () => void;
  onOpenLog: () => void;
}

export function JudgeCard({ docName, cases, judge, undo, done, failed, busy = false, onCopyDescRequest, onOpenLog }: JudgeCardProps): ReactElement | null {
  const { t } = useTranslation();
  const masked = usePrivacyAlias().masked;
  const [cursor, setCursor] = useState(0);
  const pending = cases.pending;
  // 대기 목록이 줄면(판정 → 다시 읽기) 같은 자리의 다음 사례를 보인다.
  useEffect(() => { setCursor((c) => Math.min(c, Math.max(0, pending.length - 1))); }, [pending.length]);
  // 다음 카드가 같은 자리에 바로 뜨므로, 카드가 바뀐 직후 잠깐 답 단추를 막는다(빠른 두 번째 클릭이 새 카드를 판정하지 않게).
  //   처음 그린 카드는 막지 않는다.
  const shownTurn = pending[Math.min(cursor, pending.length - 1)]?.turn_id ?? null;
  const prevTurn = useRef<string | null>(shownTurn);
  const [settling, setSettling] = useState(false);
  useEffect(() => {
    if (prevTurn.current === shownTurn) return undefined;
    prevTurn.current = shownTurn;
    setSettling(true);
    const id = setTimeout(() => setSettling(false), CARD_SETTLE_MS);
    return () => clearTimeout(id);
  }, [shownTurn]);

  if (!cases.auto_invocable) return null;
  const head = (aside?: ReactNode): ReactElement => (
    <h3>{t('ui:docs-health.judge.card.title')}{aside}</h3>
  );
  if (cases.description_empty) {
    return (
      <section className="dhd-sec" id="dhd-judge" data-dh51="judge" data-state="no-desc">
        {head()}
        <div className="dhd-state" data-tone="neutral">
          <ShellIcon name="pending" className="dhd-icon" />
          <div>
            <b>{t('ui:docs-health.judge.no-desc.title')}</b>
            <p>{t('ui:docs-health.judge.no-desc.body')}</p>
            <button type="button" className="dhd-more" data-action="copy-desc" onClick={onCopyDescRequest}>
              <ShellIcon name="copy" className="dhd-icon" />{t('ui:docs-health.judge.no-desc.copy')}
            </button>
          </div>
        </div>
      </section>
    );
  }
  if (cases.human_turns < cases.human_turns_min) {
    return (
      <section className="dhd-sec" id="dhd-judge" data-dh51="judge" data-state="few">
        {head()}
        <div className="dhd-state" data-tone="neutral">
          <ShellIcon name="pending" className="dhd-icon" />
          <div>
            <b>{t('ui:docs-health.judge.few.title')}</b>
            <p className="data-num">{t('ui:docs-health.judge.few.turns', { count: cases.human_turns, min: cases.human_turns_min })}</p>
          </div>
        </div>
      </section>
    );
  }
  const doneLine = done ? (
    <div className="dhd-done" role="status">
      <ShellIcon name="ok" className="dhd-icon" />
      <span>{t('ui:docs-health.judge.done')}</span>
      <button type="button" className="dhd-more" data-action="undo" onClick={undo}>
        <ShellIcon name="arrow-left" className="dhd-icon" />{t('ui:docs-health.judge.undo')}
      </button>
    </div>
  ) : null;
  const failLine = failed ? <p className="dhd-note" role="alert">{t('ui:docs-health.judge.failed')}</p> : null;

  if (pending.length === 0) {
    // 후보 0건(판정한 적 없음)과 대기를 다 판정함(기록 있음)은 툴팁만 다르다 — 둘 다 한 줄로 접힌다.
    const tip = cases.judged.length ? t('ui:docs-health.judge.empty.all-done-tip') : t('ui:docs-health.judge.empty.none-tip');
    return (
      <section className="dhd-sec" id="dhd-judge" data-dh51="judge" data-state="empty">
        {doneLine}{failLine}
        <div className="dhd-empty-line">
          <ShellIcon name="ok" className="dhd-icon" />
          <span data-tip={tip} aria-describedby="dhd-judge-empty-tip">{t('ui:docs-health.judge.empty.none')}</span>
          <span id="dhd-judge-empty-tip" className="dhd-sr">{tip}</span>
          {cases.judged.length ? (
            <button type="button" className="dhd-more" data-action="open-log" onClick={onOpenLog}>
              <ShellIcon name="chevron-down" className="dhd-icon" />{t('ui:docs-health.judge.empty.open-log')}
            </button>
          ) : null}
        </div>
      </section>
    );
  }

  const i = Math.min(cursor, pending.length - 1);
  const c = pending[i];
  const judgedN = cases.judged.length;
  const aside = (
    <small className="dhd-h-aside data-num" data-tip={t('ui:docs-health.judge.card.progress-tip')}>
      {judgedN >= JUDGED_ENOUGH
        ? t('ui:docs-health.judge.card.progress-done', { count: judgedN })
        : t('ui:docs-health.judge.card.progress', { count: judgedN, needed: JUDGED_ENOUGH })}
    </small>
  );
  return (
    <section className="dhd-sec" id="dhd-judge" data-dh51="judge" data-state="card">
      {head(aside)}
      {doneLine}{failLine}
      <article className="dhd-card" data-turn={c.turn_id} {...copyTarget({ id: c.turn_id }, masked)}>
        <p className="dhd-q"><Question name={docName} broad={c.source === 'broad-rule'} /></p>
        <p className="dhd-excerpt"><Excerpt c={c} /></p>
        <div className="dhd-turn-meta">
          <span className="data-num">{fmtDayTime(c.at)}</span>
          <span className={DH_MASK_CLASS} {...copyTarget({ id: c.session_id }, masked)}><PrivacyGuard kind="session">{c.session_id.slice(0, 8)}</PrivacyGuard></span>
        </div>
        <div className="dhd-answers" role="group" aria-label={t('ui:docs-health.judge.card.answers')}>
          {VERDICTS.map(({ v, icon }) => (
            <button key={v} type="button" className="dhd-answer" data-action="judge" data-value={v} disabled={busy || settling} onClick={() => judge(c.turn_id, v)}>
              <ShellIcon name={icon} className="dhd-icon" /><span>{t(VERDICT_KEY[v])}</span>
            </button>
          ))}
        </div>
        <DevDetails c={c} excluded={cases.excluded} />
        <div className="dhd-card-foot">
          <Link className="dhd-more" to={sessionTurnPath(c.session_id, c.turn_id)} data-action="open-turn">
            <ShellIcon name="chevron-right" className="dhd-icon" />{t('ui:docs-health.judge.card.open-turn')}
          </Link>
          <span className="dhd-pager">
            <span className="data-num" data-tip={t('ui:docs-health.judge.card.left-tip')}>{t('ui:docs-health.judge.card.left', { count: pending.length })}</span>
            <button type="button" className="dhd-icon-btn" data-action="case-prev" aria-label={t('ui:docs-health.judge.card.prev')} disabled={i === 0} onClick={() => setCursor(i - 1)}>
              <ShellIcon name="arrow-left" className="dhd-icon" />
            </button>
            <button type="button" className="dhd-icon-btn" data-action="case-next" aria-label={t('ui:docs-health.judge.card.next')} disabled={i >= pending.length - 1} onClick={() => setCursor(i + 1)}>
              <ShellIcon name="chevron-right" className="dhd-icon" />
            </button>
          </span>
        </div>
      </article>
    </section>
  );
}

/**
 * "이 부탁에 {name} 이 불렸어야 했나요?" — 문서 이름만 굵게. 번역문 안 자리를 표지로 찾아 나눈다.
 * 넓은 규칙 사례(source broad-rule)는 발췌가 부탁이 아니라 명령이라 "이 명령을 실행할 때 …" 로 묻는다.
 */
function Question({ name, broad }: { name: string; broad: boolean }): ReactElement {
  const { t } = useTranslation();
  const MARK = '\u0000';
  const key = broad ? 'ui:docs-health.judge.card.question-broad' : 'ui:docs-health.judge.card.question';
  const [before, after = ''] = t(key, { name: MARK }).split(MARK);
  return <>{before}<b>{name}</b>{after}</>;
}

/** 발췌 — 원문 정리됨이면 요약 표지 또는 정리 안내. 겹친 말은 원문 부분 문자열이라 그대로 찾아 강조한다. */
function Excerpt({ c }: { c: PendingCase | JudgedCase }): ReactElement {
  const { t } = useTranslation();
  if (c.excerpt === null) return <span className="dhd-faint">{t('ui:docs-health.judge.card.purged')}</span>;
  const overlap = 'overlap' in c ? c.overlap : [];
  const excerpt = c.excerpt.split(PATH_TOKEN).join(t('ui:docs-health.judge.card.path-word'));
  return (
    <>
      <span className={DH_MASK_CLASS}><PrivacyGuard kind="input">{highlight(excerpt, overlap)}</PrivacyGuard></span>
      {c.excerpt_source === 'summary' ? (
        <> <span className="dhd-tag" data-tip={t('ui:docs-health.judge.card.summary-tip')}>{t('ui:docs-health.judge.card.summary-tag')}</span></>
      ) : null}
    </>
  );
}

/** 글 안에서 words 를 앞에서부터 찾아 <mark> 로 감싼다(겹치면 먼저 나온 것, 같은 자리면 긴 것). */
export function highlight(text: string, words: string[]): ReactNode[] {
  const ws = words.filter((w) => w.length > 0);
  const out: ReactNode[] = [];
  let pos = 0;
  while (pos < text.length && ws.length) {
    let best: { at: number; w: string } | null = null;
    for (const w of ws) {
      const at = text.indexOf(w, pos);
      if (at < 0) continue;
      if (!best || at < best.at || (at === best.at && w.length > best.w.length)) best = { at, w };
    }
    if (!best) break;
    if (best.at > pos) out.push(text.slice(pos, best.at));
    out.push(<mark key={`${best.at}:${best.w}`} className="dhd-hit">{best.w}</mark>);
    pos = best.at + best.w.length;
  }
  if (pos < text.length) out.push(text.slice(pos));
  return out;
}

/**
 * 개발자 칸 — 겹침 점수·겹친 말(이름 그대로면 표지)·대신 한 일(도구 3개), 분모에서 뺀 수(문서 단위).
 * 넓은 규칙 사례는 매칭을 하지 않아 점수 대신 '찾은 곳: 넓은 규칙' 을 보인다.
 */
function DevDetails({ c, excluded }: { c: PendingCase; excluded: CaseExcluded | null }): ReactElement {
  const { t } = useTranslation();
  const masked = usePrivacyAlias().masked;
  return (
    <dl className="dhd-dev">
      {c.score === null ? (
        <>
          <dt>{t('ui:docs-health.judge.card.source')}</dt>
          <dd><BroadRuleTag /></dd>
        </>
      ) : (
        <>
          <dt data-tip={t('ui:docs-health.judge.card.score-tip')}>{t('ui:docs-health.judge.card.score')}</dt>
          <dd className="data-num">{c.score.toFixed(2)}{c.name_hit ? <> <span className="dhd-tag">{t('ui:docs-health.judge.card.name-hit')}</span></> : null}</dd>
        </>
      )}
      <dt>{t('ui:docs-health.judge.card.overlap')}</dt>
      <dd className={DH_MASK_CLASS}>
        {masked ? <PrivacyGuard kind="input">{null}</PrivacyGuard> : c.overlap.map((w) => <mark key={w} className="dhd-hit">{w}</mark>)}
      </dd>
      {c.instead_tools.length ? (
        <>
          <dt>{t('ui:docs-health.judge.card.instead')}</dt>
          <dd>
            <ol className="dhd-did">
              {c.instead_tools.map((x, k) => <li key={k} className={DH_MASK_CLASS}><PrivacyGuard kind="input">{x}</PrivacyGuard></li>)}
            </ol>
          </dd>
        </>
      ) : null}
      {excluded ? (
        <>
          <dt data-tip={t('ui:docs-health.judge.card.excluded-auto-tip')}>{t('ui:docs-health.judge.card.excluded-auto')}</dt>
          <dd className="data-num">{excluded.auto_turns.toLocaleString()}</dd>
          <dt data-tip={t('ui:docs-health.judge.card.excluded-recall-tip')}>{t('ui:docs-health.judge.card.excluded-recall')}</dt>
          <dd className="data-num">{excluded.recall_no_overlap.toLocaleString()}</dd>
        </>
      ) : null}
    </dl>
  );
}

/** 판정 기록(접힘) — 바꾸기로 다시 판정. open 은 호출처가 쥔다(빈 줄의 [판정 기록 보기]가 연다). */
export function JudgedLog({ cases, judge, open, onToggle }: {
  cases: DocCases;
  judge: DocCasesState['judge'];
  open: boolean;
  onToggle: (open: boolean) => void;
}): ReactElement | null {
  const { t } = useTranslation();
  const masked = usePrivacyAlias().masked;
  const [editing, setEditing] = useState<string | null>(null);
  if (!cases.auto_invocable || cases.judged.length === 0) return null;
  return (
    <section className="dhd-sec" id="dhd-log" data-dh51="log">
      <details className="dhd-fold" open={open} onToggle={(e) => onToggle((e.currentTarget as HTMLDetailsElement).open)}>
        <summary><ShellIcon name="chevron-down" className="dhd-icon" /> {t('ui:docs-health.judge.log.title', { count: cases.judged.length })}</summary>
        <ol className="dhd-turns">
          {cases.judged.map((j) => (
            <li key={j.turn_id} data-turn={j.turn_id} {...copyTarget({ id: j.turn_id }, masked)}>
              <div className="dhd-turn dhd-log-row">
                <span className="dhd-turn-cmd"><Excerpt c={j} /></span>
                <span className="dhd-turn-meta">
                  <span className="data-num">{fmtDayTime(j.judged_at)}</span>
                  <span className="dhd-tag" data-verdict={j.verdict}>{t(VERDICT_KEY[j.verdict])}</span>
                </span>
                <span className="dhd-turn-side">
                  {editing === j.turn_id ? (
                    <span className="dhd-answers dhd-answers-inline" role="group" aria-label={t('ui:docs-health.judge.card.answers')}>
                      {VERDICTS.map(({ v, icon }) => (
                        <button key={v} type="button" className="dhd-answer" data-action="rejudge" data-value={v} aria-pressed={v === j.verdict}
                          onClick={() => { setEditing(null); if (v !== j.verdict) judge(j.turn_id, v); }}>
                          <ShellIcon name={icon} className="dhd-icon" /><span>{t(VERDICT_KEY[v])}</span>
                        </button>
                      ))}
                    </span>
                  ) : (
                    <button type="button" className="dhd-more" data-action="change" onClick={() => setEditing(j.turn_id)}>
                      <ShellIcon name="refresh" className="dhd-icon" />{t('ui:docs-health.judge.log.change')}
                    </button>
                  )}
                </span>
              </div>
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}
