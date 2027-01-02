# 값 이름으로 찾기

이 글이 답하는 물음: css 에서 본 이 이름은 무슨 값이고 어디를 보나?

<!-- design-samples 가 만든다. 손으로 고치지 않는다 -->

## 뼈대의 값(모든 테마가 같다)

| 이름 | 값 | 보는 곳 |
|---|---|---|
| `--bar-h` | `52px` | [배치](../layout.md) |
| `--bar-min` | `2px` | [그래프](../charts.md) |
| `--chosen` | `color-mix(in oklab, var(--ink) 14%, transparent)` | [색](../color.md) |
| `--ctl-h` | `36px` | [누를 것의 크기](states.md) |
| `--ease` | `cubic-bezier(.2, .8, .2, 1)` | [움직임의 길이](durations.md) |
| `--font` | `-apple-system, 'Apple SD Gothic Neo', 'Hiragino Sans', 'PingFang SC', sans-serif` | [글자](type.md) |
| `--glass` | `color-mix(in oklab, var(--bg) 62%, transparent)` | [색](../color.md) |
| `--glass-blur` | `blur(28px) saturate(1.5)` | [색](../color.md) |
| `--glass-on` | `color-mix(in oklab, var(--bg) 74%, transparent)` | [색](../color.md) |
| `--grow` | `.6s` | [움직임의 길이](durations.md) |
| `--mono` | `ui-monospace, Menlo, monospace` | [글자](type.md) |
| `--move` | `.32s` | [움직임의 길이](durations.md) |
| `--nav-slim` | `84px` | [배치](../layout.md) |
| `--nav-w` | `200px` | [배치](../layout.md) |
| `--panel-w` | `280px` | [배치](../layout.md) |
| `--quick` | `.16s` | [움직임의 길이](durations.md) |
| `--radius-bar` | `4px` | [간격과 모서리](spacing.md) |
| `--radius-card` | `14px` | [간격과 모서리](spacing.md) |
| `--radius-ctl` | `10px` | [간격과 모서리](spacing.md) |
| `--radius-panel` | `18px` | [간격과 모서리](spacing.md) |
| `--radius-tag` | `6px` | [간격과 모서리](spacing.md) |
| `--settle` | `.14s` | [움직임의 길이](durations.md) |
| `--shut` | `.22s` | [움직임의 길이](durations.md) |
| `--slim-at` | `1100px` | [창 너비](widths.md) |
| `--space-1` | `4px` | [간격과 모서리](spacing.md) |
| `--space-2` | `8px` | [간격과 모서리](spacing.md) |
| `--space-3` | `12px` | [간격과 모서리](spacing.md) |
| `--space-4` | `16px` | [간격과 모서리](spacing.md) |
| `--space-5` | `24px` | [간격과 모서리](spacing.md) |
| `--space-6` | `32px` | [간격과 모서리](spacing.md) |
| `--space-7` | `48px` | [간격과 모서리](spacing.md) |
| `--stretch` | `1.15` | [움직임의 길이](durations.md) |
| `--text-big` | `40px` | [글자](type.md) |
| `--text-body` | `15px` | [글자](type.md) |
| `--text-head` | `18px` | [글자](type.md) |
| `--text-small` | `13px` | [글자](type.md) |
| `--text-tick` | `12px` | [글자](type.md) |
| `--text-title` | `24px` | [글자](type.md) |
| `--tick-line` | `1px` | [그래프](../charts.md) |
| `--w` | `500` | [글자](type.md) |
| `--w-big` | `750` | [글자](type.md) |
| `--w-mid` | `650` | [글자](type.md) |
| `--wash` | `radial-gradient(90% 70% at 0 100%, color-mix(in oklab, var(--water) 34%, transparent), transparent), radial-gradient(70% 60% at 100% 0, color-mix(in oklab, var(--brand) 20%, transparent), transparent), radial-gradient(60% 60% at 30% 0, color-mix(in oklab, var(--t1) 16%, transparent), transparent), var(--bg)` | [색](../color.md) |
| `--win-min-h` | `600px` | [창 너비](widths.md) |
| `--win-min-w` | `720px` | [창 너비](widths.md) |

## 테마마다 다른 값

| 이름 | 있는 테마 | 보는 곳 |
|---|---|---|
| `--autumn` | 돌 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--bed` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--bed-low` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--bg` | 풍경, 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--bloom-autumn` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--bloom-spring` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--bloom-summer` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--bloom-winter` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--brand` | 풍경, 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--brand-ink` | 풍경, 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--brand-mark` | 풍경, 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--call` | 풍경, 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--call-ink` | 풍경, 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--call-text` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--cast` | 돌 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--deep` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--dim` | 풍경, 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--dusk` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--dusk-2` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--face` | 풍경, 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--far` | 돌 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--far-0` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--far-1` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--far-2` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--far-3` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--far-4` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--far-5` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--far-6` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--far-7` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--far-8` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--far-9` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--far-10` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--fog` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--glow` | 풍경, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--glow-end` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--hand` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--hover` | 풍경, 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--ink` | 풍경, 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--lake` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--lamp` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--lamp-heart` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--lamp-lit` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--lamp-wood` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--lead-call` | 돌 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--lead-sub` | 돌 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--leaf-autumn` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--leaf-spring` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--lift` | 풍경, 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--line` | 풍경, 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--live` | 풍경, 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--low` | 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--low-0` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--low-1` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--low-2` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--low-3` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--low-4` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--low-5` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--low-6` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--low-7` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--low-8` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--low-9` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--low-end` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--mist` | 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--mist-end` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--moon` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--pebble` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--pool` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--press` | 풍경, 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--range` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--range-now` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--rest` | 풍경, 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--rim` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--rim-0` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--ring` | 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--rock-shade` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--seam` | 돌 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--season-autumn` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--season-spring` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--season-summer` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--season-winter` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--shadow` | 풍경, 돌, 시계 | [그림자](shadows.md) |
| `--sky` | 돌 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--sky-0` | 풍경, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--sky-1` | 풍경, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--sky-2` | 풍경, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--sky-3` | 풍경, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--sky-4` | 풍경, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--sky-5` | 풍경, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--sky-6` | 풍경, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--sky-7` | 풍경, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--sky-8` | 풍경, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--sky-9` | 풍경, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--sky-10` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--sky-strong` | 돌 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--snow` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--spring` | 돌 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--sub` | 풍경, 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--summer` | 돌 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--sun` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--t1` | 풍경, 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--t2` | 풍경, 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--t3` | 풍경, 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--t4` | 풍경, 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--t5` | 풍경, 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--under` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--usual` | 풍경, 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--water` | 풍경, 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--weave-0` | 풍경, 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--weave-1` | 풍경, 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--weave-2` | 풍경, 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--weave-3` | 풍경, 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |
| `--winter` | 돌 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) |

## 값 파일 밖에서 만드는 이름

부품이 제 안에서만 쓰는 이름이다. 밖에서 쓰지 않는다.

| 이름 | 만드는 파일 |
|---|---|
| `--add` | <!--n-->code-history/code.css<!--/n--> |
| `--band` | <!--n-->today/detail/detail.css<!--/n--> |
| `--cause` | <!--n-->panels/savings/savings.css<!--/n--> |
| `--del` | <!--n-->code-history/code.css<!--/n--> |
| `--kit-fill` | <!--n-->kit/kit.css<!--/n--> |
| `--left` | <!--n-->today/today.css<!--/n--> |
| `--plot` | <!--n-->panels/panels.css<!--/n--> |
| `--right` | <!--n-->today/today.css<!--/n--> |
| `--row` | <!--n-->docs/docs-flow.css<!--/n--> |
| `--water-w` | <!--n-->docs/docs-flow.css<!--/n--> |
| `--when` | <!--n-->panels/savings/savings.css<!--/n--> |
