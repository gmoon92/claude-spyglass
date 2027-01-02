/** trim/print.ts — 경로와 문장, 이름을 key 와 견줄 값으로 줄인 지문. 글은 남지 않는다. */
import { createHash } from 'node:crypto';

export const printOf = (text: string): string => createHash('sha256').update(text).digest('base64url').slice(0, 22);
