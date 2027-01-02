# 화살표와 글자 기호

이 글이 답하는 물음: 화살표는 어떤 모양이고 어디에 쓰나?

<!-- design-samples 가 만든다. 손으로 고치지 않는다 -->

화살표는 두 가지다. 단추와 이름 곁의 것은 직접 그린 기호이고([기호 견본](icons.md)의 `go`, `go-2`), 글 안의 것은 글자다. 글자의 모양은 글꼴이 정한다.

## 글자로 적는 것

| 글자 | 수 | 보기(언어 파일의 키나 코드 파일) |
|---|---|---|
| ‹ | <!--n-->1<!--/n--> | <!--n-->`talks/TalkBody.tsx`<!--/n--> |
| ← | <!--n-->1<!--/n--> | <!--n-->`lib/summon.ts`<!--/n--> |
| → | <!--n-->6<!--/n--> | <!--n-->`app/compute-range.ts` `app/MetaDocsLayout.tsx` `lib/summon.ts` `panels/savings/savings-words.ts`<!--/n--> |
| ↑ | <!--n-->2<!--/n--> | <!--n-->`app/keys.ts` `lib/summon.ts`<!--/n--> |
| ↓ | <!--n-->3<!--/n--> | <!--n-->`app/keys.ts` `lib/summon.ts` `llm-input.chat.new-requests`<!--/n--> |
| ⇧ | <!--n-->1<!--/n--> | <!--n-->`lib/summon.ts`<!--/n--> |
| × | <!--n-->1<!--/n--> | <!--n-->`app/KeyboardHelpModal.tsx`<!--/n--> |
| ▦ | <!--n-->1<!--/n--> | <!--n-->`anomaly.context-saturation.awaiting.label`<!--/n--> |
| ✓ | <!--n-->1<!--/n--> | <!--n-->`main.expand.copied`<!--/n--> |

지금의 앱이 쓰는 css 만 센다(`app`, `components`, `features`, `menubar`, `themes`). 수와 파일은 다시 만들 때 새로 센다.
