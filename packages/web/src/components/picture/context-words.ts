/**
 * components/picture/context-words.ts — 컨텍스트가 찬 정도의 글. 그림, 목록, 패널, 알림이 모두 이것을 쓴다.
 *
 * 자동 압축 기준을 알면 그것으로 나눈 몫이고, 모르거나 그것을 넘겼으면 모델의 한도로 나눈 몫이다.
 * 99% 다음이 41% 가 될 수 있어, 모델의 한도로 나눴을 때는 무엇으로 나눴는지 함께 적는다.
 */
import type { ContextBasis, ContextWhy } from '@spyglass/types';
import type { PictureText } from '../../themes/types';
import { usedName, type T } from './words';

/** 지난 알림에는 기준이 없다. 그때는 몫만 적는다. */
type Basis = ContextBasis | null | undefined;

export const basisOf = (max: number | null | undefined, why: ContextWhy | null | undefined): ContextBasis | null => (max && why ? { max, why } : null);

const ofModel = (basis: Basis): { n: string } | null => (basis?.why === 'model' || basis?.why === 'unknown' ? { n: usedName(basis.max) } : null);

/** 「컨텍스트 88% 사용」이나 「모델 한도 100만 중 41%」. pct 에 자리 표시를 주면 테마가 채운다. */
export const contextText = (t: T, pct: number | string, basis: Basis): string => {
  const model = ofModel(basis);
  return model ? t('ui:context.of-model', { ...model, pct }) : t('ui:mac.full', { pct });
};

/** 몫이 따로 서는 자리의 이름. */
export const contextName = (t: T, basis: Basis): string => {
  const model = ofModel(basis);
  return model ? t('ui:context.of-model-name', model) : t('ui:talks.fact.full');
};

/** 자동 압축 기준의 이름. 모델의 한도로 나눴으면 null. */
export const autoLine = (t: T, basis: Basis): string | null => (!basis || ofModel(basis) ? null : t('ui:context.auto-at', { n: usedName(basis.max) }));

/** 대화 그림의 글 가운데 나눈 기준에 따라 달라지는 것. */
export const contextTexts = (t: T, basis: Basis): Pick<PictureText, 'full' | 'filled' | 'fill' | 'of'> => ({
  full: autoLine(t, basis) ?? t('ui:picture.full'), filled: contextName(t, basis), fill: contextText(t, '{n}', basis), of: ofModel(basis) ? contextName(t, basis) : undefined,
});
