import { expect, it } from 'bun:test';
import { isNod } from '../queries/nods';

it('네 언어의 짧은 맞장구를 안다', () => {
  for (const text of ['응, 바로 해줘', '그렇게 하자', '좋습니다', 'Sounds good, continue.', "Let's do it", 'LGTM', 'はい、続けてください', '好的，继续']) expect([text, isNod(text)]).toEqual([text, true]);
});
it('할 일이 든 말은 맞장구가 아니다', () => {
  for (const text of ['응 그런데 표는 빼 줘', 'Yes, but drop the table', 'Keep the header', '서버 시작해줘', '好的，把表格删掉']) expect([text, isNod(text)]).toEqual([text, false]);
});
