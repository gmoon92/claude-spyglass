# 바탕과 면

이 글이 답하는 물음: 새 화면에 바탕과 면을 어느 차례로 고르나?

<!-- design-samples 가 만든다. 손으로 고치지 않는다 -->

뒤에서 앞으로 고른다.

![창의 맨 뒤부터 입력칸까지의 차례](surfaces.svg)

「오늘」처럼 화면 하나가 그림 한 장이면 그림이 창 끝까지 가고 틀만 비치는 판으로 얹는다. 「대화」처럼 목록과 글 사이에 그림이 들면 읽는 면(둥근 면 하나) 안에 놓는다.

## 차례

| 차례 | 이름 | 놓이는 것 |
|---|---|---|
| 1 | `--wash` | 창의 맨 뒤. 그림이 창 전체인 화면에서는 그림이 대신한다 |
| 2 | `--glass` | 바탕이나 그림 위에 얹는 틀: 메뉴, 창 안에 놓인 패널, 창 머리의 단추 |
| 3 | `--glass-on` | 비치는 판에 올렸을 때 |
| 4 | `--face` | 읽는 화면의 둥근 면, 좁은 창에서 위에 뜬 패널 |
| 5 | `--lift` | 면 위에 올라온 것: 보통 단추, 카드, 메뉴, 고른 칸 |
| 6 | `--bg` | 면 안으로 들어간 것: 입력칸, 코드 칸 |

## 지금 쓰는 곳

| 이름 | css 의 이름 |
|---|---|
| `--wash` | <!--n-->`.win-wash`<!--/n--> |
| `--glass` | <!--n-->`.today :is(.today-strip, .today-cards button)` `.today-lead code` `.trim-keys` `.win :is(.win-side, .panel, .win-seg, .win-project, .win-lang, .win-masked, .win-rewind, .panels-button)` `.win-head :is(.win-project, .win-masked, .win-rewind)`<!--/n--> |
| `--glass-on` | <!--n-->`.picture .picture-grip` `.today :is(.today-strip, .today-cards button):hover`<!--/n--> |
| `--face` | <!--n-->`.docs` `.mac-board` `.menubar` `.menubar-limit[data-near] .meter i:last-child` `.panels[data-over] .panel` `.talks` `.talks-way .none::after` `.talks-way .notices::after` `.theme-thumb` `.today[data-opened]` `.today[data-opened] .today-pic` `.trim .trim-mark` `.trim-under > section`<!--/n--> |
| `--lift` | <!--n-->`.kit .kit-btn.plain` `.kit-card` `.look .look-langs > button` `.look .look-modes > [aria-pressed=true]` `.mac-board .mac-held` `.menubar .btn.plain` `.menubar-ask` `.menubar-stop` `.notice-card` `.panel-do` `.panel-menu` `.panel-say button` `.picture-failed button` `.picture-grip:hover` `.picture-note` `.talks :is(.talks-row, .talks-found)[aria-current]` `.talks .talks-kinds button[aria-pressed=true]` `.today-kinds` `.tool-groups button[aria-pressed=true]` `.trim .trim-mark:hover` `.trim-tip` `.win-head .win-seg button[aria-pressed=true]` `.win-note-alone`<!--/n--> |
| `--bg` | <!--n-->`.code-diff` `.docs .again-hit pre` `.docs-flow-open` `.kit-field` `.look-modes` `.menubar-asked :is(code, .choice)` `.panel-text` `.talks code` `.trim-list details ul` `.trim-list pre`<!--/n--> |

지금의 앱이 쓰는 css 만 센다(`app`, `components`, `features`, `menubar`, `themes`). 수와 파일은 다시 만들 때 새로 센다.
