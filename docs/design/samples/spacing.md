# 간격과 모서리

이 글이 답하는 물음: 어느 간격과 모서리를 어디에 쓰고 있나?

<!-- design-samples 가 만든다. 손으로 고치지 않는다 -->

간격과 모서리는 값 이름이 있다. 눈으로 보는 견본은 [부품 견본](parts.md)에 있다.

## 간격

| 이름 | 값 | 안쪽(padding) | 바깥(margin) | 사이(gap) |
|---|---|---|---|---|
| `--space-1` | `4px` | <!--n-->23<!--/n--> | <!--n-->34<!--/n--> | <!--n-->29<!--/n--> |
| `--space-2` | `8px` | <!--n-->65<!--/n--> | <!--n-->56<!--/n--> | <!--n-->58<!--/n--> |
| `--space-3` | `12px` | <!--n-->65<!--/n--> | <!--n-->38<!--/n--> | <!--n-->49<!--/n--> |
| `--space-4` | `16px` | <!--n-->33<!--/n--> | <!--n-->20<!--/n--> | <!--n-->19<!--/n--> |
| `--space-5` | `24px` | <!--n-->20<!--/n--> | <!--n-->11<!--/n--> | <!--n-->10<!--/n--> |
| `--space-6` | `32px` | <!--n-->9<!--/n--> | <!--n-->3<!--/n--> | <!--n-->4<!--/n--> |
| `--space-7` | `48px` | <!--n-->4<!--/n--> | <!--n-->0<!--/n--> | <!--n-->0<!--/n--> |

## 모서리

| 이름 | 값 | 수 | 쓰는 곳의 보기 |
|---|---|---|---|
| `--radius-panel` | `18px` | <!--n-->4<!--/n--> | <!--n-->`.menubar` `.panel` `.talks-life` `.win-side`<!--/n--> |
| `--radius-card` | `14px` | <!--n-->12<!--/n--> | <!--n-->`.code-diff` `.docs .docs-flow-wait` `.kit-card` `.mac-board .mac-held` `.notice-card`<!--/n--> |
| `--radius-ctl` | `10px` | <!--n-->43<!--/n--> | <!--n-->`.docs .again-hit pre` `.docs .again-pick > button:not(.kit-btn)` `.docs-flow-open` `.kit .kit-btn` `.kit-field`<!--/n--> |
| `--radius-tag` | `6px` | <!--n-->13<!--/n--> | <!--n-->`.docs .again-answer .kit-btn` `.docs .docs-flow-mid` `.docs .docs-flow-n` `.docs .hook-turn` `.look .look-modes > button`<!--/n--> |
| `--radius-bar` | `4px` | <!--n-->26<!--/n--> | <!--n-->`.axis b` `.axis b::before` `.detail-ask > button > i` `.detail-shares i` `.docs mark`<!--/n--> |

## 이름을 쓰지 않은 모서리

| 값 | 속성 | 수 | 파일 |
|---|---|---|---|
| `18px` | border-radius | <!--n-->2<!--/n--> | <!--n-->app/window/frame.css<!--/n--> |
| `50%` | border-radius | <!--n-->8<!--/n--> | <!--n-->app/window/frame.css, docs/trim/trim.css, panels/hook-tools/hook-tools.css, panels/panels.css, picture/picture.css, talks/talks.css, today/today.css<!--/n--> |
| `80% 0` | border-radius | <!--n-->1<!--/n--> | <!--n-->docs/trim/trim.css<!--/n--> |
| `inherit` | border-radius | <!--n-->3<!--/n--> | <!--n-->app/window/frame.css, menubar/menubar.css<!--/n--> |
| `initial` | border-radius | <!--n-->1<!--/n--> | <!--n-->app/window/frame.css<!--/n--> |

## 이름을 쓰지 않은 간격(흩어져 있다)

| 값 | 속성 | 수 | 파일 |
|---|---|---|---|
| `-2px` | margin-top | <!--n-->1<!--/n--> | <!--n-->panels/hook-tools/hook-tools.css<!--/n--> |
| `-4px` | margin | <!--n-->1<!--/n--> | <!--n-->panels/hook-tools/hook-tools.css<!--/n--> |
| `-9px` | margin-top | <!--n-->1<!--/n--> | <!--n-->notice/notice.css<!--/n--> |
| `0 0 var(--space-4) calc(var(--space-3) + 8px)` | padding | <!--n-->1<!--/n--> | <!--n-->today/detail/detail.css<!--/n--> |
| `0 8px 8px 16px` | margin | <!--n-->1<!--/n--> | <!--n-->app/window/frame.css<!--/n--> |
| `0 calc(var(--space-2) + 24px) 0 calc(var(--space-3) + 28px)` | padding | <!--n-->1<!--/n--> | <!--n-->app/window/frame.css<!--/n--> |
| `1px` | gap | <!--n-->1<!--/n--> | <!--n-->panels/savings/savings.css<!--/n--> |
| `2.4px` | padding-block | <!--n-->1<!--/n--> | <!--n-->settings/look-sheet.css<!--/n--> |
| `2px` | gap, margin-top, row-gap | <!--n-->7<!--/n--> | <!--n-->app/window/frame.css, docs/docs.css, panels/hook-tools/hook-tools.css, panels/panels.css, panels/savings/savings.css<!--/n--> |
| `2px var(--space-2)` | gap | <!--n-->1<!--/n--> | <!--n-->app/window/frame.css<!--/n--> |
| `3px` | margin-top | <!--n-->1<!--/n--> | <!--n-->talks/talks.css<!--/n--> |
| `8px` | margin-left | <!--n-->1<!--/n--> | <!--n-->app/window/frame.css<!--/n--> |
| `24px` | margin-top | <!--n-->1<!--/n--> | <!--n-->docs/docs-flow.css<!--/n--> |
| `28px` | padding-inline-start | <!--n-->1<!--/n--> | <!--n-->docs/docs.css<!--/n--> |
| `40px` | padding-inline-end | <!--n-->1<!--/n--> | <!--n-->panels/made-files/made-files.css<!--/n--> |
| `80px` | margin-inline-start | <!--n-->1<!--/n--> | <!--n-->app/window/frame.css<!--/n--> |

지금의 앱이 쓰는 css 만 센다(`app`, `components`, `features`, `menubar`, `themes`). 수와 파일은 다시 만들 때 새로 센다.
