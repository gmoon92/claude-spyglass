# 틀의 간격

이 글이 답하는 물음: 틀 사이와 창 가장자리는 얼마나 띄우고, Mac 의 창 단추는 어디에 앉나?

<!-- design-samples 가 만든다. 손으로 고치지 않는다 -->

창의 뼈대에 적힌 값이다. 좁은 창의 줄은 넓은 창의 값에서 달라지는 것만 적혀 있다. 이름의 값은 [값 이름 모두](names.md)에 있다.

## 틀

| 자리 | css 의 이름 | 너비·높이 | 바깥 | 안쪽 | 사이 | 모서리 |
|---|---|---|---|---|---|---|
| 왼쪽 메뉴 | `.win-side` | `calc(var(--nav-w) - var(--space-2))` | `var(--space-2) 0 var(--space-2) var(--space-2)` | `var(--space-2)` | `var(--space-1)` | `var(--radius-panel)` |
| 좁은 창의 메뉴 | `.win[data-slim] .win-side` | `calc(var(--nav-slim) - var(--space-2))` | — | `var(--space-1)` | — | — |
| 창 머리 | `.win-head` | `var(--bar-h)` | — | `0 var(--space-3) 0 var(--space-5)` | `var(--space-2)` | — |
| 본문의 둥근 면 | `.win > .product-view` | — | `0 8px 8px 16px` | — | — | `18px` |
| 패널이 쌓이는 곳 | `.panels` | `calc(var(--panel-w) + var(--space-3))` | — | `0 var(--space-3) var(--space-2) 0` | `var(--space-3)` | — |
| 패널 하나 | `.panel` | — | — | `var(--space-4)` | — | `var(--radius-panel)` |

## 메뉴의 항목

| 창 | css 의 이름 | 높이 | 글자 크기 | 글자 사이 | 사이 |
|---|---|---|---|---|---|
| 넓은 창 | `.win-side .win-nav` | `40px` | — | — | `var(--space-3)` |
| 좁은 창 | `.win[data-slim] .win-nav` | `56px` | `var(--text-tick)` | `-.045em` | `2px` |

## Mac 의 창 단추

| 무엇 | 값 |
|---|---|
| 단추 셋의 자리(창 왼쪽 위에서) | 가로 `18px`, 세로 `19px` |
| 단추가 앉게 비우는 메뉴 위쪽 | `var(--space-7)` |
| 메뉴를 접었을 때 창 머리의 왼쪽 | `calc(var(--space-7) + var(--space-6))` |

지금의 앱이 쓰는 css 만 센다(`app`, `components`, `features`, `menubar`, `themes`). 수와 파일은 다시 만들 때 새로 센다.
