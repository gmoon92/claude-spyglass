# 값 이름으로 찾기

이 글이 답하는 물음: css 에서 본 이 이름은 무슨 값이고 어디를 보나?

<!-- design-samples 가 만든다. 손으로 고치지 않는다 -->

## 뼈대의 값(모든 테마가 같다)

| 이름 | 값 | 보는 곳 |
|---|---|---|
| `--bar-h` | `52px` | [틀의 간격](frame.md) |
| `--bar-min` | `2px` | [선 굵기](lines.md) |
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
| `--nav-slim` | `84px` | [틀의 간격](frame.md) |
| `--nav-w` | `200px` | [틀의 간격](frame.md) |
| `--panel-w` | `280px` | [틀의 간격](frame.md) |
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
| `--tick-line` | `1px` | [선 굵기](lines.md) |
| `--w` | `500` | [글자](type.md) |
| `--w-big` | `750` | [글자](type.md) |
| `--w-mid` | `650` | [글자](type.md) |
| `--wash` | `radial-gradient(90% 70% at 0 100%, color-mix(in oklab, var(--water) 34%, transparent), transparent), radial-gradient(70% 60% at 100% 0, color-mix(in oklab, var(--brand) 20%, transparent), transparent), radial-gradient(60% 60% at 30% 0, color-mix(in oklab, var(--t1) 16%, transparent), transparent), var(--bg)` | [색](../color.md) |
| `--win-min-h` | `600px` | [창 너비](widths.md) |
| `--win-min-w` | `720px` | [창 너비](widths.md) |

## 테마마다 다른 값

| 이름 | 있는 테마 | 보는 곳 |
|---|---|---|
| `--air-1` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--air-2` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--autumn` | 돌, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--bark` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--bark-2` | 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--bark-lit` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--bed` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--bed-low` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--bg` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--bloom` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--bloom-autumn` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--bloom-eye` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--bloom-heart` | 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--bloom-spring` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--bloom-summer` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--bloom-winter` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--brand` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--brand-ink` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--brand-mark` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--call` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--call-ink` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--call-text` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--cast` | 돌 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--cut` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--deep` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--dim` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--disc` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--dry` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--dusk` | 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--dusk-2` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--face` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--far` | 돌 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--far-0` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--far-1` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--far-2` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--far-3` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--far-4` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--far-5` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--far-6` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--far-7` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--far-8` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--far-9` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--far-10` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--far-day` | 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--far-night` | 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--fog` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--fruit` | 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--gloom` | 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--glow` | 풍경, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--glow-end` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--grass` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--hand` | 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--hover` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--ink` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--lake` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--lamp` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--lamp-heart` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--lamp-lit` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--lamp-wood` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--lead-call` | 돌 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--lead-sub` | 돌 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--leaf-1` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--leaf-2` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--leaf-3` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--leaf-autumn` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--leaf-shade` | 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--leaf-shine` | 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--leaf-spring` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--lift` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--line` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--live` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--load` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--low` | 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--low-0` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--low-1` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--low-2` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--low-3` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--low-4` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--low-5` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--low-6` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--low-7` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--low-8` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--low-9` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--low-end` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--mist` | 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--mist-end` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--moon` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--now-leaf` | 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--pale` | 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--pebble` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--pool` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--press` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--rain` | 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--range` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--range-now` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--ray` | 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--rest` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--rim` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--rim-0` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--rind` | 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--ring` | 돌, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--rock-shade` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--seam` | 돌 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--season-autumn` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--season-spring` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--season-summer` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--season-winter` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--shadow` | 풍경, 돌, 시계, 나무 | [그림자](shadows.md) |
| `--sky` | 돌 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--sky-0` | 풍경, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--sky-1` | 풍경, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--sky-2` | 풍경, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--sky-3` | 풍경, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--sky-4` | 풍경, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--sky-5` | 풍경, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--sky-6` | 풍경, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--sky-7` | 풍경, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--sky-8` | 풍경, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--sky-9` | 풍경, 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--sky-10` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--sky-hi` | 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--sky-lo` | 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--sky-strong` | 돌 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--snow` | 풍경, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--soil` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--soil-2` | 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--soil-low` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--spring` | 돌, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--sprout` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--sprout-line` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--sub` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--summer` | 돌 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--sun` | 풍경, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--t1` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--t2` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--t3` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--t4` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--t5` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--tangle` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--tree-glow` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--tree-ring` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--trim-hours` | 시계 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--trim-pebbles` | 돌 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--under` | 풍경 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--unripe` | 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--usual` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--view-far` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--view-far-shape` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--view-high` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--view-land` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--view-land-shape` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--view-low` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--water` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--weave-0` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--weave-1` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--weave-2` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--weave-3` | 풍경, 돌, 시계, 나무 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |
| `--winter` | 돌 | [풍경](color-landscape.md) [돌](color-stone.md) [시계](color-clock.md) [나무](color-tree.md) |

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
