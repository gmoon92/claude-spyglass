/** 겹쳤는지 견줄 문장을 고르는 법. 글은 모두 지어낸 것이다. */
import { describe, expect, it } from 'bun:test';
import { sentencesOf } from '../sentences';

const LONG = '물을 주기 전에 흙이 말랐는지 손가락 한 마디 깊이까지 먼저 확인합니다.';
const ENGLISH = 'Check that the soil is dry before you water any of the plants.';

describe('sentencesOf', () => {
  it('목록의 표시와 빈칸이 달라도 같은 문장이다', () => {
    expect(sentencesOf(`- ${LONG}`)).toEqual([LONG]);
    expect(sentencesOf(`1.   ${LONG.replace('흙이 ', '흙이   ')}`)).toEqual([LONG]);
    expect(sentencesOf(`> ${LONG}`)).toEqual([LONG]);
  });

  it('여러 줄로 접어 쓴 문장을 잇고, 한 줄의 두 문장을 가른다', () => {
    expect(sentencesOf('Check that the soil is dry\nbefore you water any of the plants.')).toEqual([ENGLISH]);
    expect(sentencesOf(`${LONG} ${ENGLISH}`)).toEqual([LONG, ENGLISH]);
  });

  it('제목, 표의 머리, 코드, 앞머리, 주소만 있는 줄은 빼고 표의 줄은 본다', () => {
    const words = '이 줄은 서른 글자가 넘지만 문장으로 세지 않아야 하는 자리에 있습니다';
    expect(sentencesOf(`---\ndescription: ${words}\n---\n# ${words}\n\`\`\`\n${words}\n\`\`\`\n| ${words} | 둘 |\n|---|---|\n| ${LONG} | 값 |\n`)).toEqual([LONG]);
    expect(sentencesOf('- https://example.test/a/very/long/address/that/goes/on/and/on')).toEqual([]);
    expect(sentencesOf('- `/work/garden/tools/scripts/water-the-plants.sh --all --now`')).toEqual([]);
  });

  it('30자까지는 세지 않는다', () => {
    expect(sentencesOf('가'.repeat(30))).toEqual([]);
    expect(sentencesOf('가'.repeat(31))).toEqual(['가'.repeat(31)]);
  });
});
