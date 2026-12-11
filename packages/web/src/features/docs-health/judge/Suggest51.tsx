/**
 * features/docs-health/judge/Suggest51.tsx — 설명에 넣을 말·반례·[개선 요청문 복사](hitrate-plan 2절 HR3b·D7, 시안 suggest51)
 *
 * 책임:
 *  - 넣을 말(맞음 판정 3개 이상에 나오고 설명에 없는 말, 최대 5)과 쓰지 않을 때 후보(오발 판정 2개 이상, 최대 5)를 보인다.
 *    판정이 부족해 서버가 빈 값을 주면 '판정이 더 쌓이면 보입니다' + [판정하러 가기](대기 사례가 있을 때).
 *  - [개선 요청문 복사]: buildImproveRequest 로 만든 글을 클립보드에 넣는다. spyglass 는 밖으로 보내지 않는다.
 *    복사될 글은 접힌 칸에서 미리 본다.
 *  - 가리기 켜짐이면 낱말·발췌는 별칭, 경로는 경로 별칭, 규칙 문장은 '규칙 문장 숨김'(5.0.1 기획 결정, 복사 글에도).
 *  - 설명 없음·자동 호출 대상 아님이면 그리지 않는다(판정 카드가 설명 쓰기 요청문을 맡는다).
 *
 * 의존성: react, react-i18next, lib/docs-health-cases-api, lib/privacy-alias, components/PrivacyGuard, ../parts.
 */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { PATH_TOKEN, type DocCases } from '../../../lib/docs-health-cases-api';
import { usePrivacyAlias } from '../../../lib/privacy-alias';
import { PrivacyGuard } from '../../../components/PrivacyGuard';
import { ShellIcon } from '../../../app/shell/ShellIcon';
import { DH_MASK_CLASS } from '../parts';

/** 복사함 표시를 보이는 시간. */
const COPIED_MS = 2000;

export interface ImproveRequestInput {
  path: string | null;
  description: string;
  /** 이 문서의 규칙 문장들(없으면 빈 배열). */
  ruleSentences: string[];
  cases: Pick<DocCases, 'suggest'>;
}

/** useTranslation 의 t. i18next 의 TFunction 은 설치본이 두 벌일 때 서로 맞지 않아 이 꼴로 받는다(i18next-type-import-guard). */
type Translate = (key: string, vars?: Record<string, unknown>) => string;

/** 가리기 별칭 함수 묶음 — 꺼져 있으면 원문 그대로. */
interface Masker { masked: boolean; path: (s: string) => string; input: (s: string) => string }

/** [개선 요청문 복사] 글(기획 2절). 사용자가 자기 Claude Code 에 붙여 넣는다. */
export function buildImproveRequest(t: Translate, m: Masker, x: ImproveRequestInput): string {
  const lines: string[] = [];
  lines.push(t('ui:docs-health.judge.copy.doc', { path: x.path ? m.path(x.path) : '-' }));
  lines.push(t('ui:docs-health.judge.copy.desc'));
  lines.push(m.masked ? m.input(x.description) : x.description);
  if (x.ruleSentences.length) {
    lines.push(m.masked ? t('ui:docs-health.judge.copy.rules-hidden') : x.ruleSentences.map((s) => t('ui:docs-health.judge.copy.rule', { sentence: s })).join('\n'));
  }
  const pathWord = t('ui:docs-health.judge.card.path-word');
  const list = (xs: string[]): string => (xs.length
    ? xs.map((s) => `- ${m.input(s.split(PATH_TOKEN).join(pathWord))}`).join('\n')
    : `- ${t('ui:docs-health.judge.copy.none')}`);
  const words = (xs: string[]): string => (xs.length ? xs.map((w) => m.input(w)).join(', ') : t('ui:docs-health.judge.copy.none'));
  const sg = x.cases.suggest;
  lines.push('', t('ui:docs-health.judge.copy.missed'), list(sg.missed_excerpts));
  lines.push('', t('ui:docs-health.judge.copy.counter'), list(sg.counter_excerpts));
  lines.push('', t('ui:docs-health.judge.copy.add', { words: words(sg.add_words) }));
  lines.push(t('ui:docs-health.judge.copy.remove', { words: words(sg.counter_words) }));
  lines.push('', t('ui:docs-health.judge.copy.ask'));
  return lines.join('\n');
}

/** 설명 쓰기 요청문(설명 없음 상태의 복사). */
export function buildDescRequest(t: Translate, m: Masker, name: string, path: string | null): string {
  return [t('ui:docs-health.judge.copy.doc', { path: path ? m.path(path) : '-' }), t('ui:docs-health.judge.copy.desc-ask', { name })].join('\n');
}

/** 화면에서 쓰는 가리기 별칭 묶음. */
export function useMasker(): Masker {
  const pa = usePrivacyAlias();
  return { masked: pa.masked, path: (s) => pa.path(s), input: (s) => pa.input(s) };
}

export function Suggest51({ cases, request, onToJudge }: {
  cases: DocCases;
  /** 복사할 글(호출처가 buildImproveRequest 로 만든다 — 규칙·경로를 쥔 쪽). */
  request: string;
  onToJudge: () => void;
}): ReactElement | null {
  const { t } = useTranslation();
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!cases.auto_invocable || cases.description_empty) return null;
  const sg = cases.suggest;
  const head = (
    <h3>{t('ui:docs-health.judge.suggest.title')}<small>{t('ui:docs-health.judge.suggest.hint')}</small></h3>
  );
  if (sg.add_words.length === 0 && sg.counter_words.length === 0) {
    return (
      <section className="dhd-sec" data-dh51="suggest" data-state="wait">
        {head}
        <div className="dhd-state" data-tone="neutral">
          <ShellIcon name="pending" className="dhd-icon" />
          <div>
            <b>{t('ui:docs-health.judge.suggest.wait-title')}</b>
            <p>{t('ui:docs-health.judge.suggest.wait-body')}</p>
            {cases.pending.length ? (
              <button type="button" className="dhd-more" data-action="to-judge" onClick={onToJudge}>
                <ShellIcon name="chevron-right" className="dhd-icon" />{t('ui:docs-health.judge.suggest.to-judge')}
              </button>
            ) : null}
          </div>
        </div>
      </section>
    );
  }
  const copy = (): void => {
    clearTimeout(timer.current);
    void navigator.clipboard.writeText(request).then(() => setCopied('ok'), () => setCopied('fail'));
    timer.current = setTimeout(() => setCopied(null), COPIED_MS);
  };
  return (
    <section className="dhd-sec" data-dh51="suggest">
      {head}
      {sg.add_words.length ? <Words words={sg.add_words} tag={t('ui:docs-health.judge.suggest.not-in-desc')} /> : null}
      {sg.counter_words.length ? (
        <>
          <h3 className="dhd-sub">{t('ui:docs-health.judge.suggest.counter-title')}<small>{t('ui:docs-health.judge.suggest.counter-hint')}</small></h3>
          <Words words={sg.counter_words} tag={t('ui:docs-health.judge.suggest.counter-tag')} />
        </>
      ) : null}
      <div className="dhd-copy-row">
        <button type="button" className="dhd-primary" data-action="copy" onClick={copy}>
          <ShellIcon name="copy" className="dhd-icon" />{t('ui:docs-health.judge.suggest.copy')}
        </button>
        {copied === 'ok' ? (
          <span className="dhd-copied" role="status"><ShellIcon name="ok" className="dhd-icon" />{t('ui:docs-health.judge.suggest.copied')}</span>
        ) : copied === 'fail' ? (
          <span className="dhd-note" role="alert">{t('ui:docs-health.judge.suggest.copy-failed')}</span>
        ) : (
          <span className="dhd-local" data-tip={t('ui:docs-health.judge.suggest.local-tip')}>{t('ui:docs-health.judge.suggest.local')}</span>
        )}
      </div>
      <details className="dhd-fold">
        <summary><ShellIcon name="chevron-down" className="dhd-icon" /> {t('ui:docs-health.judge.suggest.preview')}</summary>
        <pre className="dhd-pre">{request}</pre>
      </details>
    </section>
  );
}

function Words({ words, tag }: { words: string[]; tag: string }): ReactElement {
  return (
    <ol className="dhd-words">
      {words.map((w) => (
        <li key={w}><b className={DH_MASK_CLASS}><PrivacyGuard kind="input">{w}</PrivacyGuard></b><small>{tag}</small></li>
      ))}
    </ol>
  );
}
