/** 지금 열어 둔 문서의 번호. 문서 하나를 연 화면이 아니면 null. */
export const openDoc = (pathname: string): number | null => {
  const id = /^\/docs\/(\d+)\/?$/.exec(pathname)?.[1];
  return id === undefined ? null : Number(id);
};
