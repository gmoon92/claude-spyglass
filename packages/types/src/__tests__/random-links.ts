/**
 * random-links.ts — 흔히 붙여 넣는 주소를 무작위 번호로 지어낸다. 비밀이 아니므로 한 글자도 가려지면 안 된다.
 *
 * 번호의 길이와 글자는 그 서비스의 것과 같다. 열리는 주소는 하나도 없다.
 * 쓰는 곳: hide-random.test.ts.
 */
import { chars, DIGIT, HEX, rng, SEED, URL64, WORD } from './random-keys';

const google = (kind: string, tail: (gid: string) => string) => (r: () => number): string =>
  `https://docs.google.com/${kind}/d/1${chars(r, URL64, 43)}${tail(chars(r, DIGIT, 9))}`;
const figma = (kind: string) => (r: () => number): string =>
  `https://www.figma.com/${kind}/${chars(r, WORD, 22)}/Shop-Main?node-id=${chars(r, DIGIT, 4)}-${chars(r, DIGIT, 5)}&t=${chars(r, WORD, 16)}-0`;

const LINKS: Record<string, (r: () => number) => string> = {
  '구글 시트': google('spreadsheets', (gid) => `/edit?gid=${gid}#gid=${gid}`),
  '구글 시트(옛 모양)': google('spreadsheets', (gid) => `/edit#gid=${gid}`),
  '구글 시트(번호까지)': google('spreadsheets', () => ''),
  '구글 문서': google('document', () => '/edit?tab=t.0'),
  '구글 슬라이드': google('presentation', (gid) => `/edit#slide=id.g${gid}_0_1`),
  '구글 설문': (r) => `https://docs.google.com/forms/d/e/1FAIpQLS${chars(r, URL64, 49)}/viewform`,
  '드라이브 파일': (r) => `https://drive.google.com/file/d/1${chars(r, URL64, 32)}/view?usp=sharing`,
  '드라이브 폴더': (r) => `https://drive.google.com/drive/folders/1${chars(r, URL64, 32)}`,
  '깃허브 파일': (r) => `https://github.com/example/shop/blob/${chars(r, HEX, 40)}/packages/server/src/main.ts#L10-L24`,
  '깃허브 커밋': (r) => `https://github.com/example/shop/commit/${chars(r, HEX, 40)}`,
  '깃허브 실행': (r) => `https://github.com/example/shop/actions/runs/${chars(r, DIGIT, 11)}/job/${chars(r, DIGIT, 11)}`,
  '깃허브 조각 글': (r) => `https://gist.github.com/example/${chars(r, HEX, 32)}`,
  '노션': (r) => `https://www.notion.so/shop/Weekly-Plan-${chars(r, HEX, 32)}?pvs=4`,
  '노션 표': (r) => `https://www.notion.so/shop/${chars(r, HEX, 32)}?v=${chars(r, HEX, 32)}`,
  '피그마': figma('design'),
  '피그마(옛 모양)': figma('file'),
  '피그마 시제품': figma('proto'),
  '구글 달력 일정': (r) => `https://calendar.google.com/calendar/event?eid=${chars(r, WORD, 72)}`,
};
export const LINK_KINDS = Object.keys(LINKS);

export function makeLinks(kind: string, n: number): string[] {
  const r = rng(SEED + 1_000_003 + LINK_KINDS.indexOf(kind) * 7919);
  return Array.from({ length: n }, () => LINKS[kind]!(r));
}
