/**
 * features/docs-health/DocsHealthCleanup.tsx — 정리 후보 접는 절 (5.0 본 화면)
 *
 * 책임:
 *  - 서버 cleanup(90일 동안 안 불림·옛 이름으로 불림)을 문서·유형·근거·제안 네 칸으로 보인다.
 *  - 파일은 고치지 않는다(문장으로 밝힘). [목록 복사]로 사용자가 직접 정리하게 한다.
 *  - 후보가 없으면 빈 문장. 개요가 없으면(옛 서버) 절을 그리지 않는다.
 * 의존성: lib/docs-health-api, ./parts DocKindTag. 호출 흐름: MetaDocsLayout [문서] 탭 맨 아래.
 */
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { docPathOf, type CleanupCandidate, type DocsHealth } from '../../lib/docs-health-api';
import { copyTarget } from '../../lib/copy-target';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { DocKindTag } from './parts';
import { SkText } from './SkText';
import { Chevron } from '../../components/design-system/icons';

interface Props {
  /** null = 읽는 중(제목 줄만 그린다). */
  data: DocsHealth | null;
  /** 복사 함수(테스트 주입용). 기본은 navigator.clipboard. 성공하면 true. */
  copy?: (text: string) => Promise<boolean>;
}

async function clipboardCopy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

const WHY_KEY: Record<CleanupCandidate['reason'], string> = {
  'unused-90d': 'ui:docs-health.cleanup.why-unused',
  ghost: 'ui:docs-health.cleanup.why-ghost',
};
const ACTION_KEY: Record<CleanupCandidate['reason'], string> = {
  'unused-90d': 'ui:docs-health.cleanup.action-delete',
  ghost: 'ui:docs-health.cleanup.action-rename',
};

export function DocsHealthCleanup({ data, copy = clipboardCopy }: Props): ReactElement | null {
  const { t } = useTranslation();
  const { masked } = usePrivacyAlias();
  const [copied, setCopied] = useState(false);
  // 읽는 동안에도 머리는 같은 요소다 — 수 자리만 비워 둔다.
  const waiting = !data;
  if (data && !data.overview) return null;
  const list = data?.overview?.cleanup ?? [];
  const pathOf = (id: number | null): string | null => {
    const doc = id === null ? undefined : data?.overview?.docs.find((d) => d.id === id);
    return doc ? docPathOf(doc) : null;
  };
  const onCopy = async () => {
    const text = list.map((c) => `${c.name}\t${c.kind}\t${t(WHY_KEY[c.reason])}\t${t(ACTION_KEY[c.reason])}`).join('\n');
    setCopied(await copy(text));
  };
  return (
    <details className="dh-cleanup" aria-busy={waiting || undefined}>
      <summary className="dh-section-head">
        {/* 접힘 표시 — 공용 Chevron, 열리면 아래로(5.0.0 #8 — 예전 CSS 글자 ▸/▾). */}
        <Chevron className="dh-cleanup-chevron" size={12} aria-hidden="true" />
        <h3>{t('ui:docs-health.cleanup.title')}</h3>
        <b className="dh-num">{waiting ? <SkText chars={3} /> : list.length}</b>
        <span className="dh-faint">{t('ui:docs-health.cleanup.basis')}</span>
      </summary>
      {waiting ? null : list.length === 0 ? (
        <p className="dh-note dh-faint">{t('ui:docs-health.cleanup.empty')}</p>
      ) : (
        <>
          <div className="dh-table" role="table">
            <div className="dh-row dh-row-head dh-cleanup-row" role="row">
              <span role="columnheader">{t('ui:docs-health.cleanup.col-doc')}</span>
              <span role="columnheader">{t('ui:docs-health.cleanup.col-kind')}</span>
              <span role="columnheader">{t('ui:docs-health.cleanup.col-why')}</span>
              <span role="columnheader">{t('ui:docs-health.cleanup.col-action')}</span>
            </div>
            {list.map((c) => (
              <div className="dh-row dh-cleanup-row" role="row" key={`${c.reason}:${c.kind}:${c.name}`} data-doc={c.name} {...copyTarget({ path: pathOf(c.id) }, masked)}>
                <span role="cell" className="dh-doc-name">{c.name}</span>
                <span role="cell"><DocKindTag kind={c.reason === 'ghost' ? 'ghost' : c.kind} /></span>
                <span role="cell" className="dh-faint">{t(WHY_KEY[c.reason])}</span>
                <span role="cell"><span className="dh-tag">{t(ACTION_KEY[c.reason])}</span></span>
              </div>
            ))}
          </div>
          <div className="dh-cleanup-foot">
            <span className="dh-faint">{t('ui:docs-health.cleanup.no-edit')}</span>
            <button type="button" className="control quiet" data-action="copy" onClick={() => void onCopy()}>
              {copied ? t('ui:docs-health.cleanup.copied') : t('ui:docs-health.cleanup.copy')}
            </button>
          </div>
        </>
      )}
    </details>
  );
}
