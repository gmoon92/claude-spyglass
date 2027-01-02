# 견본

이 글이 답하는 물음: 색, 기호, 글자, 부품을 눈으로 보려면 어디를 여나?

<!-- design-samples 가 만든다. 손으로 고치지 않는다 -->

| 보고 싶은 것 | 견본 |
|---|---|
| 풍경 테마의 색 | [color-landscape.md](color-landscape.md) |
| 돌 테마의 색 | [color-stone.md](color-stone.md) |
| 시계 테마의 색 | [color-clock.md](color-clock.md) |
| 나무 테마의 색 | [color-tree.md](color-tree.md) |
| 기호 | [icons.md](icons.md) |
| 글자 | [type.md](type.md) |
| 단추, 칸, 패널, 모서리, 간격 | [parts.md](parts.md) |
| 한 장에 모은 것 | [overview.svg](overview.svg) |
| 간격과 모서리(쓰는 수) | [spacing.md](spacing.md) |
| 선 굵기 | [lines.md](lines.md) |
| 그림자 | [shadows.md](shadows.md) |
| 커서 | [cursors.md](cursors.md) |
| 누를 것의 크기와 상태, 입력칸 | [states.md](states.md) |
| 움직임의 길이 | [durations.md](durations.md) |
| 창 너비마다 달라지는 것 | [widths.md](widths.md) |
| 화살표와 글자 기호 | [symbols.md](symbols.md) |
| 줄 높이와 글자 사이 | [type-detail.md](type-detail.md) |
| 틀의 간격, Mac 창 단추 | [frame.md](frame.md) |
| 목록의 줄, 가로 막대, 고른 것 | [rows.md](rows.md) |
| 바탕과 면을 고르는 차례 | [surfaces.md](surfaces.md) |
| 하지 않는 것의 본보기 | [dont.md](dont.md) |
| 값 이름으로 찾기 | [names.md](names.md) |
| 테마마다 다른 값의 이름 | [names-theme.md](names-theme.md) |

## 읽은 값 파일

- `packages/web/src/themes/base.css`
- `packages/web/src/components/kit/kit.css`
- `packages/web/src/app/window/frame.css`
- `packages/web/src/components/panels/panels.css`
- `packages/web/src/components/panels/this-computer/this-computer.css`
- `packages/web/src/menubar/menubar.css`
- `packages/web/src/themes/landscape/tokens.css`
- `packages/web/src/themes/stone/tokens.css`
- `packages/web/src/themes/clock/tokens.css`
- `packages/web/src/themes/tree/tokens.css`
- `packages/web/src/components/kit/Icon.tsx`
- `packages/web/src/app/window/icons.tsx`
- `packages/web/src/menubar/MenuBar.tsx`
- `packages/web/src/components/panels/PanelButton.tsx`
- `packages/web/src/components/panels/Panels.tsx`
- `packages/web/src/components/panels/this-computer/ComputerPanel.tsx`

값 이름이 없는 것(선, 커서, 상태 같은 것)은 지금의 앱이 쓰는 css 와 코드를 모두 읽어 센다.

## 다시 만들기

```bash
bun tools/design-samples/design-samples.mjs
bun tools/design-samples/design-samples.mjs --check
```

값이나 css 를 고치면 첫 줄로 다시 만든다. 둘째 줄은 값이 새로 생기거나 바뀌거나 없어졌는데 견본이 그대로면 0 이 아닌 값으로 끝난다. 쓰인 수와 파일 목록은 견주지 않는다.
