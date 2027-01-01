/** lib/export-json.ts — 값을 JSON 파일로 내려받는다. 서버가 준 값에는 비밀번호와 키가 이미 가려져 있다(server routes/_shared.ts). */
export function exportJson(name: string, value: unknown): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: `${name}.json` });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
