/** themes/folders.ts — 테마 폴더를 찾는다. 폴더를 더하면 목록에 든다. 고르기 전에는 읽지 않는다. */
type Load = () => Promise<unknown>;

export const folders: { pictures: Record<string, Load>; tokens: Record<string, Load> } = {
  pictures: import.meta.glob('./*/pictures.js'),
  tokens: import.meta.glob('./*/tokens.css'),
};
