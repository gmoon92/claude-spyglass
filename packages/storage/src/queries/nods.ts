/**
 * 「응」, 「sounds good」 같은 짧은 맞장구. 건너뛸 낱말은 여기에만 둔다.
 *
 * 호출 흐름: repeats.ts(대답을 뺀 글로 되풀이를 찾는다), server domain/session-title.ts(대화를 가르는 이름) → 여기
 */

/** 대답에 쓰는 낱말 하나. */
export const ASSENT = new RegExp(`^(${[
  '응+|ㅇ+|어+|네+|넵|예|그래|좋아요?|오케이|ㅇㅋ|맞아|그렇게|그대로|이대로|그걸로|이걸로|그거|이거|추천(대로|안|안대로)?|둘|다|모두|전부|바로|일단|계속|이어서|진행',
  '(추천대로|그렇게|그대로|이대로|진행|계속)?(하자|해|해라|해줘|해봐|해놔|해둬|해주세요|하세요|하렴|줘)|진행시켜',
  'y|yes|yep|ok|okay|sure|go|ahead|do|it|that|this|them|both|all|please|continue|proceed|keep|going|sounds|good|great|fine|right|as|you|recommend(ed)?|suggest(ed)?|the|with|and',
  'はい|うん|それで|その(まま|通り)|お願いします|進めて(ください)?|続けて(ください)?|好的?|可以|继续|就这样|按(你的)?推荐(来|做)?|行|是的?',
].join('|')})$`);

/** 혼자 오면 맞장구지만 다른 말과 함께 오면 그 일의 이름이 되는 낱말. 되풀이를 찾을 때는 빼지 않는다. */
const NOD_ONLY = /^(좋습니다|주세요|시작(하자|해|해줘|해주세요)?|고마워요?|감사합니다|ㄱ+|k|yeah|yup|cool|perfect|lgtm|thanks?|let|s|on|ありがとう|谢谢)$/;

/** 「응 바로 해줘」처럼 맞장구뿐인 말인가. */
export const isNod = (text: string): boolean =>
  text.normalize('NFC').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).every((w) => ASSENT.test(w) || NOD_ONLY.test(w));
