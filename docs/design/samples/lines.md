# 선 굵기

이 글이 답하는 물음: 테두리, 테, 그림의 선은 몇 px 인가?

<!-- design-samples 가 만든다. 손으로 고치지 않는다 -->

선 굵기에는 값 이름이 거의 없다. css 곳곳에 흩어져 있다. 이름이 있는 것은 그래프의 `--tick-line` 하나다.

![지금 쓰이는 선 굵기](lines.svg)

## 테두리와 키보드 테

| 값 | 속성 | 수 | 파일 |
|---|---|---|---|
| `-2px` | outline-offset | <!--n-->6<!--/n--> | <!--n-->app/window/frame.css, menubar/menubar.css, panels/panels.css, panels/this-computer/this-computer.css, picture/picture.css<!--/n--> |
| `1px` | outline-offset | <!--n-->1<!--/n--> | <!--n-->docs/docs.css<!--/n--> |
| `1px dashed var(--line)` | border-top | <!--n-->1<!--/n--> | <!--n-->panels/this-computer/this-computer.css<!--/n--> |
| `1px dashed var(--sub)` | border-top | <!--n-->1<!--/n--> | <!--n-->panels/panels.css<!--/n--> |
| `1px solid var(--brand-mark)` | outline | <!--n-->1<!--/n--> | <!--n-->docs/docs.css<!--/n--> |
| `1px solid var(--line)` | border-bottom, border-inline-end, border-top | <!--n-->29<!--/n--> | <!--n-->code-history/code.css, docs/docs.css, docs/trim/trim.css, menubar/menubar.css, panels/hook-tools/hook-tools.css, panels/made-files/made-files.css, panels/panels.css, panels/savings/savings.css, panels/this-computer/this-computer.css, talks/talks.css, today/detail/detail.css<!--/n--> |
| `1px solid var(--sub)` | border | <!--n-->1<!--/n--> | <!--n-->panels/panels.css<!--/n--> |
| `2px` | outline-offset | <!--n-->5<!--/n--> | <!--n-->kit/kit.css, picture/picture.css, settings/look-sheet.css, themes/theme-picker.css, today/today.css<!--/n--> |
| `2px solid var(--brand-mark)` | outline | <!--n-->1<!--/n--> | <!--n-->settings/look-sheet.css<!--/n--> |
| `2px solid var(--brand)` | outline | <!--n-->11<!--/n--> | <!--n-->app/window/frame.css, kit/kit.css, menubar/menubar.css, panels/panels.css, panels/this-computer/this-computer.css, picture/picture.css, settings/look-sheet.css, themes/theme-picker.css, today/today.css<!--/n--> |
| `2px solid var(--line)` | border-inline-start | <!--n-->1<!--/n--> | <!--n-->docs/docs.css<!--/n--> |
| `4px solid var(--brand-mark)` | border | <!--n-->1<!--/n--> | <!--n-->panels/panels.css<!--/n--> |
| `5px` | outline-offset | <!--n-->1<!--/n--> | <!--n-->settings/look-sheet.css<!--/n--> |

## 기호와 작은 그림의 선(stroke-width)

| 값 | 속성 | 수 | 파일 |
|---|---|---|---|
| `1` | stroke-width | <!--n-->3<!--/n--> | <!--n-->panels/panels.css, today/detail/detail.css<!--/n--> |
| `2` | stroke-width | <!--n-->10<!--/n--> | <!--n-->app/window/frame.css, kit/kit.css, menubar/menubar.css, panels/made-files/made-files.css, panels/panels.css, panels/this-computer/this-computer.css, today/detail/detail.css<!--/n--> |
| `2.5` | stroke-width | <!--n-->1<!--/n--> | <!--n-->today/detail/detail.css<!--/n--> |
| `2.6` | stroke-width | <!--n-->1<!--/n--> | <!--n-->panels/panels.css<!--/n--> |
| `3px` | stroke-width | <!--n-->1<!--/n--> | <!--n-->today/detail/detail.css<!--/n--> |
| `6` | stroke-width | <!--n-->1<!--/n--> | <!--n-->panels/panels.css<!--/n--> |
| `12` | stroke-width | <!--n-->1<!--/n--> | <!--n-->panels/panels.css<!--/n--> |

## 그림 안의 선(canvas 의 lineWidth)

| 파일 | 수로 적은 굵기 | 셈해서 정하는 곳의 수 |
|---|---|---|
| `features/docs/trim/TrimTree.tsx` | 1 | <!--n-->1<!--/n--> |
| `features/docs/trim/draw-tree.ts` | 0.8, 1.6 | <!--n-->4<!--/n--> |
| `themes/clock/pictures.js` | 1, 1.2, 1.5, 2, 3 | <!--n-->2<!--/n--> |
| `themes/landscape/pictures.js` | 1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.8, 2.5 | <!--n-->3<!--/n--> |
| `themes/stone/pictures.js` | 1.5, 2, 3, 5, 6, 10 | <!--n-->3<!--/n--> |
| `themes/tree/pictures.js` | 1, 1.2, 1.3, 1.4, 1.5, 1.6, 2 | <!--n-->8<!--/n--> |

지금의 앱이 쓰는 css 만 센다(`app`, `components`, `features`, `menubar`, `themes`). 수와 파일은 다시 만들 때 새로 센다.
