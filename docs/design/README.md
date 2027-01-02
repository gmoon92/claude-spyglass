# 디자인

이 글이 답하는 물음: 화면의 무엇을 고치려면 어느 글을 읽고 어느 파일을 여나?

## 한눈에

![테마 넷의 메인 색, 밝은 바탕과 어두운 바탕, 대화의 다섯 색, 글꼴, 대표 기호](samples/overview.svg)

고칠 때의 순서는 셋이다: **① 무엇을 고치나 → ② 어느 글 → ③ 어느 파일.**
파일 경로는 저장소 루트에서 센다. `web/` 은 `packages/web/src/` 를 줄인 것이다.

| ① 무엇을 고치나 | ② 어느 글 | ③ 어느 파일 |
|---|---|---|
| 색, 밝은 바탕과 어두운 바탕 | [color.md](color.md) | `web/themes/<이름>/tokens.css` |
| 새 테마 | [themes/README.md](themes/README.md) | `web/themes/<이름>/` |
| 테마 하나의 그림 | [themes/](themes/README.md) 의 테마 글 | `web/themes/<이름>/pictures.js`, `map.md` |
| 그래프가 그리는 값, 눈금, 누를 것 | [charts.md](charts.md) | `web/components/picture/`, `web/themes/types.ts` |
| 무엇이 어디에 있나, 좁은 창, 패널, 처음 읽는 동안 | [layout.md](layout.md) | `web/app/window/`, `web/components/panels/` |
| 창을 줄이고 키울 때, 여닫을 때의 동작 | [window.md](window.md) | `web/app/window/` |
| 단추, 입력칸, 작은 표, 상태 표시, 큰 판 | [components.md](components.md) | `web/components/kit/`, `web/themes/base.css` |
| 글자 크기와 굵기, 줄바꿈 | [typography.md](typography.md) | `web/themes/base.css` |
| 움직임 | [motion.md](motion.md) | `web/themes/base.css`, `web/lib/reduced-motion.ts` |
| 기호 | [icons.md](icons.md) | `web/components/kit/Icon.tsx`, `web/app/window/icons.tsx` |
| 앱 아이콘, 메뉴 막대의 모양 | [brand.md](brand.md) | `packages/desktop/build/`, `packages/desktop/src/assets/tray/` |
| 키보드, 대비, 동작 줄이기 | [accessibility.md](accessibility.md) | `web/components/picture/Picture.tsx` |
| 이 앱이 보이려는 것 | [concept.md](concept.md) | 없음 |
| 화면의 말 | [기획의 말](../product/5.8/words.md) | `packages/web/locales/{ko,en,ja,zh}/ui.json` |

색 번호, 기호의 그림, 글자와 단추의 본보기를 눈으로 보려면 [견본](samples/README.md)을 연다. 견본은 값 파일에서 뽑아 만든다.

## 정한 것

- 값은 값 파일에만 있다. 이 글들은 값의 이름, 까닭, 쓰는 법을 적는다.
- 뼈대(배치, 간격, 모서리, 단추, 글자, 움직임의 길이)는 한 벌이다.
- 테마는 넷이다: [풍경](themes/landscape.md), [돌](themes/stone.md), [시계](themes/clock.md), [나무](themes/tree.md). 색과 그림만 다르다.

디자인 글의 그림은 앱 창이 아니라 시안을 찍은 것이다. 값은 모두 지어냈다.

![오늘 화면, 풍경 테마의 어두운 바탕. 값은 모두 지어낸 것](images/today-landscape-dark.jpg)

## 까닭

- 값을 글에 베끼면 한쪽만 바뀌고, 어느 쪽이 맞는지 알 수 없게 된다.
- 뼈대와 테마를 가르면 테마를 더해도 누를 것, 누르는 순서, 글의 자리가 같다.
- 견본을 손으로 그리면 값과 어긋난다. 명령이 만들면 어긋난 것을 명령이 알려 준다.

## 이어지는 글

| 알고 싶은 것 | 색인 |
|---|---|
| 무엇을 왜 만드나 | [기획](../product/5.8/README.md) |
| 어떻게 만드나 | [개발](../development/5.8/README.md) |

이 폴더는 판이 바뀌어도 이어지는 기준이다. 기획과 개발의 글은 판마다 따로 둔다.

## 하지 않는 것

- 색 값과 크기를 글에 손으로 적지 않는다. 값이 보여야 하면 [견본](samples/README.md)을 가리킨다.
- 견본 파일을 손으로 고치지 않는다.
- 실제 기록에서 나온 수를 적지 않는다. 그림 속 값은 모두 지어낸 것이다.
