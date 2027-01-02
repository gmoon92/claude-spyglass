# 누를 것의 크기와 상태

이 글이 답하는 물음: 누를 것은 얼마나 크고, 올림·누름·고름·못 누름을 어디까지 그리나?

<!-- design-samples 가 만든다. 손으로 고치지 않는다 -->

단추의 높이는 `--ctl-h`(`36px`) 하나다. 그보다 작은 것은 아래 표에서 높이를 따로 적은 것이다. 단추의 상태를 눈으로 보려면 [부품 견본](parts.md)을 연다.

● 는 그 상태의 모양을 css 가 따로 그린다는 뜻이다. `—` 는 따로 그리지 않는다. 키보드 테는 `.kit :focus-visible` 하나가 `.kit` 안의 모든 것에 두른다.

누름은 표와 따로 모든 단추에 `--press` 가 한 겹 깔린다(`packages/web/assets/css/app-feel.css`). 「누름」 칸은 그 위에 더 그리는 것이고, 배수는 줄어드는 크기다.

여기는 지금의 css 에서 뽑은 크기다. 새것의 가장 작은 크기는 [새로 만들 때의 기준](../components.md#새로-만들-때의-기준)에 있다.

## 누를 것(올림이나 누름을 그리는 것)

| css 의 이름 | 파일 | 크기 | 올림 | 누름 | 고름 | 키보드 | 못 누름 |
|---|---|---|---|---|---|---|---|
| `.again-row` | `docs/docs.css` | 높이≥ `64px` | ● | — | — | — | — |
| `.btn` | `menubar/menubar.css` | 높이 `32px` | ● | ● | — | — | — |
| `.btn.text` | `menubar/menubar.css` | — | ● | — | — | — | — |
| `.code-lines button` | `code-history/code.css` | — | ● | — | — | — | — |
| `.detail button` | `today/detail/detail.css` | — | ● | — | — | — | — |
| `.detail-ask > button` | `today/detail/detail.css` | 너비 `calc(100% + 2 * var(--space-2))` | ● | — | — | — | — |
| `.detail-shares button` | `today/detail/detail.css` | 너비 `calc(100% + 2 * var(--space-2))` | ● | — | — | — | — |
| `.docs .again-pick > button:not(.kit-btn)` | `docs/docs.css` | — | ● | — | — | — | — |
| `.docs .docs-band` | `docs/docs.css` | — | ● | — | — | — | — |
| `.docs .docs-flow-line` | `docs/docs-flow.css` | — | ● | — | — | — | — |
| `.docs .docs-flow-n` | `docs/docs-flow.css` | — | ● | — | ● | — | — |
| `.docs .docs-fold` | `docs/docs.css` | 높이≥ `44px` | ● | — | — | — | — |
| `.docs .docs-open` | `docs/docs.css` | — | ● | — | — | — | — |
| `.docs .hook-turn` | `panels/hook-tools/hook-tools.css` | 높이≥ `28px` | ● | — | — | — | — |
| `.docs button.hook-row` | `panels/hook-tools/hook-tools.css` | — | ● | — | — | — | — |
| `.docs-flow li` | `docs/docs-flow.css` | — | ● | — | ● | ● | — |
| `.docs-row` | `docs/docs.css` | 높이≥ `26px` | ● | — | — | — | — |
| `.hook-go` | `panels/hook-tools/hook-tools.css` | 높이≥ `var(--ctl-h)` | ● | — | — | — | — |
| `.kit-btn` | `kit/kit.css` | 높이 `var(--ctl-h)` | ● | ● `.97`배 | — | — | ● |
| `.kit-btn.text` | `kit/kit.css` | — | ● | — | — | — | — |
| `.look .look-langs > button` | `settings/look-sheet.css` | 높이 `var(--ctl-h)` | ● | — | — | — | — |
| `.look .look-modes > button` | `settings/look-sheet.css` | 높이≥ `28px` | ● | — | — | — | — |
| `.mac-board .mac-do` | `panels/this-computer/this-computer.css` | 높이≥ `var(--ctl-h)` | ● | — | — | — | — |
| `.mac-board .mac-held` | `panels/this-computer/this-computer.css` | — | ● | — | ● | — | — |
| `.mac-board > header button` | `panels/this-computer/this-computer.css` | 높이≥ `var(--ctl-h)` | ● | — | — | — | — |
| `.mac-hour > i` | `panels/this-computer/this-computer.css` | 너비 `calc(100% / 60)` | ● | — | — | — | — |
| `.mac-line` | `panels/this-computer/this-computer.css` | 높이≥ `56px` | ● | — | — | — | — |
| `.mac-row` | `panels/this-computer/this-computer.css` | — | ● | — | — | — | — |
| `.mac-sum` | `panels/this-computer/this-computer.css` | — | ● | — | — | — | — |
| `.made footer button` | `panels/made-files/made-files.css` | 너비 `24px` 높이 `24px` | ● | — | — | — | — |
| `.made-history` | `panels/made-files/made-files.css` | 너비 `28px` 높이 `28px` | ● | — | — | — | — |
| `.made-row` | `panels/made-files/made-files.css` | 높이≥ `52px` | ● | — | ● | — | ● |
| `.menubar-asked` | `menubar/menubar.css` | — | ● | — | — | — | — |
| `.menubar-day` | `menubar/menubar.css` | 높이 `168px` | ● | — | — | — | — |
| `.menubar-limits` | `menubar/menubar.css` | — | ● | — | — | — | — |
| `.menubar-talks button` | `menubar/menubar.css` | — | ● | — | — | — | — |
| `.menubar-update` | `menubar/menubar.css` | — | ● | — | — | — | — |
| `.notice-news` | `notice/notice.css` | — | ● | — | — | — | — |
| `.panel h2 button` | `panels/panels.css` | — | ● | — | — | ● | — |
| `.panel-close` | `panels/panels.css` | 너비 `28px` 높이 `28px` | ● | — | — | — | — |
| `.panel-in a` | `panels/panels.css` | — | ● | — | — | — | — |
| `.panel-menu button` | `panels/panels.css` | — | ● | — | — | ● | — |
| `.panel-move` | `panels/panels.css` | 너비 `28px` 높이 `28px` | ● | — | — | — | — |
| `.panel-pair a` | `panels/panels.css` | — | ● | — | — | — | — |
| `.panel-pair button` | `panels/panels.css` | — | ● | — | — | — | — |
| `.panel-turns a` | `panels/panels.css` | — | ● | — | — | — | — |
| `.panels-button` | `panels/panels.css` | 너비 `var(--ctl-h)` 높이 `var(--ctl-h)` | ● | — | — | ● | — |
| `.picture-grip` | `picture/picture.css` | — | ● | — | — | ● | — |
| `.picture-grip[data-ring]` | `picture/picture.css` | 너비 `36px` 높이 `36px` | ● | — | — | ● | — |
| `.savings-row` | `panels/savings/savings.css` | 높이≥ `var(--ctl-h)` | ● | — | — | — | — |
| `.talks .savings-turns button` | `panels/savings/savings.css` | — | ● | — | — | — | — |
| `.talks .talks-asks button` | `talks/talks.css` | — | ● | — | ● | — | — |
| `.talks .talks-fold` | `talks/talks.css` | 높이 `40px` | ● | — | — | — | — |
| `.talks .talks-found` | `talks/talks.css` | — | ● | — | ● | — | — |
| `.talks .talks-row` | `talks/talks.css` | 높이 `58px` | ● | — | ● | — | — |
| `.talks button.savings-item` | `panels/savings/savings.css` | — | ● | — | — | — | — |
| `.talks-facts button` | `talks/talks.css` | — | ● | — | — | — | — |
| `.talks-way .below` | `talks/talks.css` | — | ● | — | — | — | — |
| `.talks-way .notices button` | `talks/talks.css` | — | ● | — | — | — | — |
| `.talks-way button.talks-did` | `talks/talks.css` | — | ● | — | ● | — | — |
| `.today .detail-group` | `today/detail/detail.css` | 너비 `calc(100% + 2 * var(--space-2))` | ● | — | — | — | — |
| `.today .detail-plain` | `today/detail/detail.css` | 높이 `var(--ctl-h)` | ● | — | — | — | — |
| `.today .detail-text` | `today/detail/detail.css` | 높이 `var(--ctl-h)` | ● | — | — | — | — |
| `.today .today-cards button` | `today/today.css` | — | ● | ● `.99`배 | — | — | — |
| `.today .today-limits` | `today/today.css` | — | ● | — | — | — | — |
| `.today .today-main` | `app/window/frame.css` | 높이 `var(--ctl-h)` | ● | ● `.97`배 | — | — | — |
| `.today .today-quiet` | `today/today.css` | — | ● | — | — | — | — |
| `.today .today-strip` | `today/today.css` | 높이≥ `56px` | ● | ● `.99`배 | — | — | — |
| `.today-asks button` | `today/today.css` | — | ● | — | — | — | — |
| `.today-round > .today-used > button` | `today/today.css` | — | ● | — | — | — | — |
| `.today-used > button` | `today/today.css` | — | ● | — | — | — | — |
| `.tool-groups button` | `panels/panels.css` | — | ● | — | ● | — | ● |
| `.tool-rows > li > a` | `panels/panels.css` | — | ● | — | — | — | — |
| `.tool-rows > li > button` | `panels/panels.css` | — | ● | — | — | — | — |
| `.tool-slow` | `panels/panels.css` | — | ● | — | — | — | — |
| `.top-talks .top-open` | `app/window/frame.css` | 높이 `28px` | ● | — | — | — | — |
| `.top-talks .top-talk` | `app/window/frame.css` | 높이 `32px` | ● | — | ● | — | — |
| `.trim .trim-mark` | `docs/trim/trim.css` | — | ● | — | — | — | — |
| `.trim-link` | `docs/trim/trim.css` | — | ● | — | — | — | — |
| `.trim-list summary` | `docs/trim/trim.css` | — | ● | — | — | — | — |
| `.trim-row` | `docs/trim/trim.css` | — | ● | — | — | — | — |
| `.win-head .panels-button` | `app/window/frame.css` | — | — | ● `.97`배 | — | — | — |
| `.win-head .win-masked` | `app/window/frame.css` | 높이 `var(--ctl-h)` | ● | ● `.97`배 | — | — | — |
| `.win-head .win-project` | `app/window/frame.css` | 높이 `var(--ctl-h)` | ● | ● `.97`배 | — | — | — |
| `.win-head .win-project-all` | `app/window/frame.css` | — | ● | — | ● | — | — |
| `.win-head .win-rewind` | `app/window/frame.css` | 높이 `var(--ctl-h)` | ● | ● `.97`배 | — | — | — |
| `.win-head .win-seg button` | `app/window/frame.css` | 높이 `28px` | ● | — | ● | — | — |
| `.win-lang` | `app/window/frame.css` | 높이 `var(--ctl-h)` | ● | — | — | — | — |
| `.win-note` | `app/window/frame.css` | — | ● | — | — | — | ● |
| `.win-side .win-nav` | `app/window/frame.css` | 높이 `40px` | ● | — | ● | — | — |

## 입력칸

| css 의 이름 | 파일 | 크기 | 올림 | 누름 | 고름 | 키보드 | 못 누름 |
|---|---|---|---|---|---|---|---|
| `.kit-field` | `kit/kit.css` | 높이 `var(--ctl-h)` | — | — | — | ● | — |
| `.win-lang select` | `app/window/frame.css` | 높이 `var(--ctl-h)` | — | — | — | ● | — |

지금의 앱이 쓰는 css 만 센다(`app`, `components`, `features`, `menubar`, `themes`). 수와 파일은 다시 만들 때 새로 센다.
