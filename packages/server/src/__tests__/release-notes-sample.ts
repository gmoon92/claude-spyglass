/** 네 언어 절이 모두 있는 배포 노트. 글은 지어낸 것이다. */
import { releaseNotesUrl } from '@spyglass/types';

const WORDS = {
  English: ['Word', 'New screen', 'Fixed'],
  한국어: ['낱말', '새 화면', '고친 것'],
  日本語: ['ことば', '新しい画面', '直したこと'],
  简体中文: ['词语', '新的画面', '修复内容'],
} as const;

export const TITLES = Object.keys(WORDS) as Array<keyof typeof WORDS>;
const LANG_OF = { English: 'en', 한국어: 'ko', 日本語: 'ja', 简体中文: 'zh' } as const;

/** 절마다 맨 위에 셋, 작은 제목 아래에 둘. 앞의 링크는 앱이 여는 주소다. 검사가 보는 주소와 다르면 시험이 떨어진다. */
export function releaseNotesIn4(tag: string): string {
  const sections = TITLES.map((title) => {
    const [word, sub, fixed] = WORDS[title];
    return [`## ${title}`, '', ...[1, 2, 3].map((n) => `- **${word} ${n}**`), '', `### ${sub}`, '', `- ${word} 4`, '', `### ${fixed}`, '', `- ${word} 5`, ''].join('\n');
  });
  return [`# Spyglass ${tag.slice(1)}`, '', TITLES.map((t) => `[${t}](${decodeURIComponent(releaseNotesUrl(tag, LANG_OF[t]) ?? '')})`).join(' · '), '', ...sections].join('\n');
}
