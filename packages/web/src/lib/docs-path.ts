/** lib/docs-path.ts — 「문서」의 주소와, 경로 여럿을 서로 갈리는 짧은 이름으로 줄이기. */
export const DOCS_BASE = '/docs';
export const docsPath = (id: number): string => `${DOCS_BASE}/${id}`;

/** 서로 갈릴 때까지 위 폴더를 붙인다. CLAUDE.md 는 프로젝트마다 있다. */
export function shortNames(paths: readonly string[]): string[] {
  const parts = paths.map((p) => p.split('/').filter(Boolean));
  return parts.map((own, i) => {
    for (let n = 1; n < own.length; n += 1) {
      const name = own.slice(-n).join('/');
      if (!parts.some((other, j) => j !== i && other.slice(-n).join('/') === name)) return name;
    }
    return own.join('/');
  });
}
