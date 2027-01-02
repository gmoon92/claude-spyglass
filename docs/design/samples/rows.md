# 목록의 줄, 가로 막대, 고른 것

이 글이 답하는 물음: 줄 하나와 막대 하나는 어떻게 생겼고, 고른 것은 무슨 색인가?

<!-- design-samples 가 만든다. 손으로 고치지 않는다 -->

함께 쓰는 줄 부품은 아직 없다. 화면마다 제 줄을 갖는다. 새 목록은 [새로 만들 때의 기준](../components.md#새로-만들-때의-기준)을 따른다.

## 목록의 줄

| 줄 | css 의 이름 | 높이 | 안쪽 | 사이 | 모서리 | 올림 | 고름 |
|---|---|---|---|---|---|---|---|
| 왼쪽 메뉴 | `.win-side .win-nav` | `40px` | `0 var(--space-3)` | `var(--space-3)` | `var(--radius-ctl)` | 글 `var(--ink)` | 바탕 `var(--chosen)` 글 `var(--ink)` |
| 사용량이 많은 대화 | `.top-talks .top-talk` | `32px` | `0 var(--space-2)` | `var(--space-2)` | `var(--radius-ctl)` | 바탕 `var(--hover)` | 바탕 `var(--chosen)` |
| 대화 목록 | `.talks .talks-row` | `58px` | `var(--space-2)` | `var(--space-3)` | `var(--radius-ctl)` | 바탕 `var(--hover)` | 바탕 `var(--lift)` 테 `inset 0 0 0 1px var(--line)` |
| 반복되는 문제 | `.again-row` | `64px` | `0` | `var(--space-5)` | — | 바탕 `var(--hover)` 테 `calc(var(--space-3) * -1) 0 var(--hover), var(--space-3) 0 var(--hover)` | — |
| 문서 | `.docs-row` | `26px` | — | `var(--space-5)` | — | 바탕 `var(--hover)` 테 `calc(var(--space-3) * -1) 0 var(--hover), var(--space-3) 0 var(--hover)` | — |
| 고칠 문서 | `.docs-row[data-fix]` | `60px` | — | — | — | — | — |
| 생성·수정한 파일 | `.made-row` | `52px` | `var(--space-2)` | `var(--space-3)` | `var(--radius-ctl)` | 바탕 `var(--hover)` | 바탕 `var(--chosen)` |
| Mac 사용 현황 | `.mac-line` | `56px` | — | `var(--space-4)` | — | 바탕 `var(--hover)` | — |

## 빈 목록

| 목록 | css 의 이름 | 안쪽 | 사이 | 위의 금 |
|---|---|---|---|---|
| 대화 목록 | `.talks-none` | `var(--space-3) var(--space-2)` | `var(--space-2)` | — |
| 문서 | `.docs-empty` | `var(--space-5) 0` | `var(--space-3)` | `1px solid var(--line)` |

## 가로 막대

| 부분 | css 의 이름 | 두께·너비 | 모서리 | 색 | 테 |
|---|---|---|---|---|---|
| 바탕 길 | `.meter` | `8px` | `var(--radius-bar)` | `var(--weave-0)` | `inset 0 0 0 1px var(--line)` |
| 찬 부분 | `.meter b` | — | `var(--radius-bar)` | `var(--water)` | — |
| 기준 금 | `.meter i` | `2px` | — | `var(--ink)` | — |
| 넘친 것 | `.meter[data-long] b` | — | — | `var(--call)` | — |
| 접은 패널 | `.panel-fold .meter` | `4px` | — | — | — |

## 고른 것의 모양

| css 의 이름 | 모양 |
|---|---|
| `.again-hit[data-on]` | 바탕 `var(--hover)` 테 `inset 2px 0 var(--brand-mark)` |
| `.code-lines [aria-current] span` | 글 `var(--ink)` |
| `.detail-shares [aria-pressed=true] i` | 바탕 `var(--brand)` |
| `.docs-cells [data-on]` | 테 `1px solid var(--brand-mark)` |
| `.limit-days [aria-current] small` | 글 `var(--ink)` |
| `.look .look-langs > [aria-pressed=true]` | 테 `2px solid var(--brand)` |
| `.look .look-modes > [aria-pressed=true]` | 바탕 `var(--lift)` 테 `0 0 0 1px var(--line)` 글 `var(--ink)` |
| `.mac-board .mac-held[aria-pressed=true]` | 바탕 `var(--chosen)` |
| `.made-row[aria-current]` | 바탕 `var(--chosen)` |
| `.panel-menu [aria-checked=true]` | 바탕 `var(--chosen)` |
| `.panel-menu [role=group] [aria-checked=true]::before` | 테 `4px solid var(--brand-mark)` |
| `.talks .code-lines [aria-current]` | 바탕 `var(--weave-0)` 테 `inset 0 0 0 1px var(--line)` |
| `.talks .talks-found[aria-current]` | 바탕 `var(--lift)` 테 `inset 0 0 0 1px var(--line)` |
| `.talks .talks-kinds button[aria-pressed=true]` | 바탕 `var(--lift)` 글 `var(--ink)` |
| `.talks .talks-row[aria-current]` | 바탕 `var(--lift)` 테 `inset 0 0 0 1px var(--line)` |
| `.theme-picker > [aria-pressed=true] > .theme-thumb` | 테 `2px solid var(--brand)` |
| `.tool-groups button[aria-pressed=true]` | 바탕 `var(--lift)` 테 `inset 0 0 0 1px var(--line)` 글 `var(--ink)` |
| `.tool-rows [aria-current]` | 바탕 `var(--chosen)` |
| `.tool-rows [aria-pressed=true]` | 바탕 `var(--chosen)` |
| `.top-talks .top-talk[aria-pressed=true]` | 바탕 `var(--chosen)` |
| `.win-head .win-seg button[aria-pressed=true]` | 바탕 `var(--lift)` 테 `0 0 0 1px var(--line)` 글 `var(--ink)` |
| `.win-side .win-nav[aria-current]` | 바탕 `var(--chosen)` 글 `var(--ink)` |

지금의 앱이 쓰는 css 만 센다(`app`, `components`, `features`, `menubar`, `themes`). 수와 파일은 다시 만들 때 새로 센다.
