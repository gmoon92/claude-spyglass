# 창 너비마다 달라지는 것

이 글이 답하는 물음: 몇 px 에서 무엇이 달라지나?

<!-- design-samples 가 만든다. 손으로 고치지 않는다 -->

말로 적은 것은 [창](../window.md)과 [배치](../layout.md)에 있다. 여기는 코드의 값이다.

## 이름이 있는 값

| 이름 | 값 |
|---|---|
| `--slim-at` | `1100px` |
| `--win-min-w` | `720px` |
| `--win-min-h` | `600px` |

## css 의 조건

| 조건 | 바뀌는 것 | 파일 |
|---|---|---|
| `@container (max-width: 359px)` | <!--n-->`.look-langs`<!--/n--> | <!--n-->settings/look-sheet.css<!--/n--> |
| `@container (max-width: 360px)` | <!--n-->`.talks-top > .talks-face` `.talks-top > .talks-face ~ .talks-resume` `.talks-top > .talks-face ~ .talks-who`<!--/n--> | <!--n-->talks/talks.css<!--/n--> |
| `@container (max-width: 640px)` | <!--n-->`.savings-how` `.talks .savings-item` `.talks .savings-item > :first-child`<!--/n--> | <!--n-->panels/savings/savings.css<!--/n--> |
| `@container (max-width: 720px)` | <!--n-->`.again-axis` `.again-axis > div` `.again-end` `.again-road` `.again-row` `.code-two` `.docs .docs-flow-mid` `.docs-cells` `.docs-find > .kit-field` `.docs-find > p` `.docs-flow .docs-flow-side[data-side='after'] .docs-flow-slim` `.docs-flow-map` `.docs-flow-side[data-side]` `.docs-flow-side[data-side] > h3` `.docs-flow-side[data-side] > ul` `.docs-flow-side[data-side] li` `.docs-flow-side[data-side='after'] .docs-flow-n` `.docs-flow-slim` `.docs-flow-wide` `.docs-row` `.docs-row:not(.docs-band)` `.docs-tail`<!--/n--> | <!--n-->code-history/code.css, docs/docs-flow.css, docs/docs.css<!--/n--> |
| `@container (max-width: 760px)` | <!--n-->`.docs .hook-row.times` `.docs .hook-row.tools` `.hook-row.times .axis` `.hook-row.times .when` `.hook-row.times.head .when` `.hook-tool` `.hook-tool > :nth-child(2)`<!--/n--> | <!--n-->panels/hook-tools/hook-tools.css<!--/n--> |
| `@container (max-width: 800px)` | <!--n-->`.docs-cols`<!--/n--> | <!--n-->docs/docs.css<!--/n--> |
| `@container (max-width: 860px)` | <!--n-->`.mac-line` `.mac-line .apps`<!--/n--> | <!--n-->panels/this-computer/this-computer.css<!--/n--> |
| `@container (min-width: 900px)` | <!--n-->`.detail-cols` `.detail-cols .detail-asks`<!--/n--> | <!--n-->today/detail/detail.css<!--/n--> |
| `@media (max-height: 700px)` | <!--n-->`.today-lead[data-ask] :is(code, .today-go, .today-line)` `.today-lead[data-ask] h1`<!--/n--> | <!--n-->today/today.css<!--/n--> |
| `@media (max-width: 799px)` | <!--n-->`.today .today-limits` `.today .today-limits > span + span::before` `.today-lead .today-who`<!--/n--> | <!--n-->today/today.css<!--/n--> |
| `@media (max-width: 959px)` | <!--n-->`.today-limits [data-gone]`<!--/n--> | <!--n-->today/today.css<!--/n--> |
| `@media (max-width: 1099px)` | <!--n-->`.today[data-theme=clock] .today-limits` `.today[data-theme=clock] .today-limits > span + span::before` `.trim` `.trim .trim-under h2` `.trim-stage` `.trim-under` `.trim-under > section`<!--/n--> | <!--n-->docs/trim/trim.css, today/today.css<!--/n--> |

## 코드가 묻는 조건

| 조건 | 파일 |
|---|---|
| `max-height: 679px` | <!--n-->today/AskLead.tsx<!--/n--> |
| `max-width: 1099px` | <!--n-->panels/panels-store.ts<!--/n--> |
| `max-width: 1359px` | <!--n-->panels/panels-store.ts<!--/n--> |

지금의 앱이 쓰는 css 만 센다(`app`, `components`, `features`, `menubar`, `themes`). 수와 파일은 다시 만들 때 새로 센다.
