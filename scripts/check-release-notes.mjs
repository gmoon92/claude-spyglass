#!/usr/bin/env node
// 배포 노트 하나에 네 언어가 모두, 같은 줄 수로 있는지 본다. 어긋나면 까닭을 적고 1 로 끝난다.
//   사용: node scripts/check-release-notes.mjs <vX.Y.Z> <파일>
//
// 왜 막나: 앱의 「바뀐 내용 보기」가 이 파일의 자기 언어 절을 바로 연다(packages/types/src/release-notes.ts).
//   5.8.2 까지의 앱은 `## 한국어` 와 `## English` 절의 첫 `- ` 줄 셋을 업데이트 창에 보인다.
//   절이 빠지거나 셋이 맨 위에 없으면 이미 나간 앱이 다른 언어나 엉뚱한 줄을 보인다.
//
// 5.9.0 전의 글은 이 모양이 아니고 고치지 않으므로 보지 않는다.
import { existsSync, readFileSync } from 'node:fs';

const SINCE = [5, 9, 0];
const TOP_ITEMS = 3;
/** 처음 열 때 기록을 정리하느라 오래 걸리는 판이면 글의 어디든 둔다(packages/server/src/update/release-notes.ts 가 읽는다). */
const SLOW_MARK = '<!-- slow-first-open -->';
const HANGUL = /[가-힣]/;
const KANA = /[ぁ-んァ-ヶ]/;
const HAN = /[一-龥]/;
const SECTIONS = [
  { title: 'English', never: [HANGUL, KANA, HAN] },
  { title: '한국어', needs: HANGUL, never: [KANA] },
  { title: '日本語', needs: KANA, never: [HANGUL] },
  { title: '简体中文', needs: HAN, never: [HANGUL, KANA] },
];

const [tag, file] = process.argv.slice(2);
const version = /^v(\d+)\.(\d+)\.(\d+)(?=-|$)/.exec(tag ?? '')?.slice(1).map(Number);
if (!version || !file) {
  console.error('사용: node scripts/check-release-notes.mjs <vX.Y.Z> <파일>');
  process.exit(2);
}
const order = version.map((n, i) => n - SINCE[i]).find((d) => d !== 0) ?? 0;
// 시험판은 앱이 새 버전으로 알리지 않아 아무도 이 링크를 누르지 않는다.
if (order < 0 || tag.includes('-')) process.exit(0);

const wrong = [];
if (!existsSync(file)) {
  wrong.push('파일이 없다');
} else {
  const lines = readFileSync(file, 'utf8').replace(/\r\n/g, '\n').split('\n');
  const heads = lines.flatMap((l, i) => (/^##\s/.test(l) ? [{ title: l.replace(/^##\s+/, '').trim(), at: i }] : []));
  const titles = heads.map((h) => h.title).join(', ');
  const wanted = SECTIONS.map((s) => s.title).join(', ');
  if (titles !== wanted) {
    wrong.push(`\`## \` 제목은 ${wanted} 이 차례대로 하나씩이어야 한다. 지금: ${titles || '없음'}`);
  } else {
    const intro = lines.slice(0, heads[0].at).join('\n');
    for (const { title } of SECTIONS) {
      // 배포 페이지는 제목에 주소를 만들지 않는다. 그래서 `#제목` 만으로는 안 되고 파일의 주소까지 적어야 한다.
      const link = `https://github.com/gmoon92/claude-spyglass/blob/${tag}/docs/releases/${tag}.md#${title.toLowerCase()}`;
      if (!intro.includes(`](${link})`)) wrong.push(`첫 제목 앞에 ${title} 로 가는 링크가 없다: ${link}`);
    }
    const counts = SECTIONS.map(({ title, needs, never }, i) => {
      const body = lines.slice(heads[i].at + 1, heads[i + 1]?.at ?? lines.length);
      const items = body.filter((l) => /^- \S/.test(l));
      const firstSub = body.findIndex((l) => /^#{3,}\s/.test(l));
      const top = body.slice(0, firstSub < 0 ? body.length : firstSub).filter((l) => /^- \S/.test(l));
      if (top.length !== TOP_ITEMS) wrong.push(`${title}: 작은 제목 앞에 \`- \` 줄이 꼭 ${TOP_ITEMS}개여야 한다. 지금 ${top.length}개`);
      for (const l of body) {
        const shown = l.replace(/<!--.*?-->/g, '').replace(/\]\([^)]*\)/g, ']');
        if (never.some((re) => re.test(shown))) wrong.push(`${title}: 다른 언어의 글자가 있다: ${l.trim().slice(0, 60)}`);
      }
      for (const l of items) if (needs && !needs.test(l)) wrong.push(`${title}: 이 언어로 적지 않은 줄: ${l.slice(0, 60)}`);
      return { '`- ` 줄': items.length, '작은 제목': body.filter((l) => /^#{3,}\s/.test(l)).length };
    });
    for (const what of Object.keys(counts[0])) {
      if (new Set(counts.map((c) => c[what])).size > 1) wrong.push(`절마다 ${what} 수가 같아야 한다. 지금: ${SECTIONS.map((s, i) => `${s.title} ${counts[i][what]}`).join(', ')}`);
    }
  }
  // 철자가 틀리면 앱이 말없이 넘어간다. 숨긴 글은 이 표시 하나뿐이다.
  for (const mark of lines.join('\n').match(/<!--[\s\S]*?-->/g) ?? []) {
    if (mark !== SLOW_MARK) wrong.push(`모르는 숨긴 글: ${mark.slice(0, 60)} (쓸 수 있는 것은 ${SLOW_MARK})`);
  }
}

if (wrong.length > 0) {
  for (const w of wrong) console.error(`[release-notes] docs/releases/${tag}.md: ${w}`);
  process.exit(1);
}
