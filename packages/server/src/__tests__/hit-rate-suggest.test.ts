/**
 * hit-rate/suggest — 설명에 넣을 말·반례(HR3b 5.1, 기획 2절) 단위 명세
 *
 * 판정된 사례만 쓴다. 넣을 말 = 맞음 3개 이상에 나오고 설명에 없는 말(최대 5). 반례 = 아님 2개 이상(최대 5).
 * 말은 어절 표면형(조사·어미 하나 뗌) — 두 글자 조각이 아니다. 복사용 발췌는 맞음 3·아님 2.
 */

import { describe, it, expect } from 'bun:test';
import { buildSuggest, wordsOf } from '../hit-rate/suggest';

describe('wordsOf', () => {
  it('조사·어미를 하나 떼어 같은 말로 모은다', () => {
    expect(wordsOf('푸시해줘')).toEqual(['푸시']);
    expect(wordsOf('원격에 푸시를 올려줘')).toEqual(['원격', '푸시', '올려']);
  });
  it('영어는 소문자, 흔한 말·한 글자는 뺀다', () => {
    expect(wordsOf('Push the branch 좀 그냥')).toEqual(['push', 'branch']);
  });
  it('가린 자리는 말이 아니다', () => {
    expect(wordsOf('배포 token=[가림]')).toEqual(['배포', 'token']);
  });
});

describe('buildSuggest', () => {
  const yes = (text: string) => ({ verdict: 'yes' as const, text });
  const no = (text: string) => ({ verdict: 'no' as const, text });

  it('맞음 3개 이상에 나오고 설명에 없는 말 — 많이 나온 순', () => {
    const s = buildSuggest(
      [yes('원격에 푸시해줘'), yes('푸시 올려 원격 브랜치'), yes('브랜치 원격 푸시'), yes('커밋 하고 올려')],
      '로컬 커밋을 원격 저장소에 보냅니다.',
    );
    // 원격은 설명에 있음 → 뺌. 푸시 3, 브랜치 2, 올려 2 → 3개 이상인 푸시만.
    expect(s.add_words).toEqual(['푸시']);
    expect(s.missed_excerpts).toEqual(['원격에 푸시해줘', '푸시 올려 원격 브랜치', '브랜치 원격 푸시']);
  });

  it('판정 부족(맞음 3개 미만)이면 넣을 말이 없다 — 후보만으로 만들지 않는다', () => {
    const s = buildSuggest([yes('푸시해줘'), yes('푸시')], null);
    expect(s.add_words).toEqual([]);
    expect(s.missed_excerpts).toEqual(['푸시해줘', '푸시']);
  });

  it('아님 2개 이상에 나오는 말은 반례 — 넣을 말과 겹치면 뺀다, 모름·발췌 없음은 세지 않는다', () => {
    const s = buildSuggest(
      [no('강제로 덮어쓰기 푸시'), no('강제로 되돌려'), no('세 번째 아님'), { verdict: 'unknown', text: '강제로' }, { verdict: 'no', text: null }],
      null,
    );
    expect(s.counter_words).toEqual(['강제']); // '강제로' → 조사 '로' 를 뗀 표면형
    expect(s.counter_excerpts).toEqual(['강제로 덮어쓰기 푸시', '강제로 되돌려']);
  });

  it('넣을 말·반례는 최대 5개', () => {
    const words = '가가 나나 다다 라라 마마 바바 사사';
    const s = buildSuggest([yes(words), yes(words), yes(words)], null);
    expect(s.add_words).toHaveLength(5);
  });
});
