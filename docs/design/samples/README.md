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

## 다시 만들기

```bash
bun tools/design-samples/design-samples.mjs
bun tools/design-samples/design-samples.mjs --check
```

값 파일을 고치면 첫 줄로 다시 만든다. 둘째 줄은 견본이 옛것이면 0 이 아닌 값으로 끝난다.
