/**
 * lib/plain-field.ts — 글을 찾거나 적는 칸에 다는 표시. 로그인 칸이 아니라고 알린다
 *
 * 비밀번호 관리자는 글 칸 밑에 제 상자를 끼워 목록을 가린다. 저마다 보는 이름이 달라 함께 단다.
 * 차례대로 1Password, LastPass, Bitwarden(쓰는 사람이 허락했을 때만), Dashlane, Proton Pass 다.
 */
export const PLAIN_FIELD = {
  autoComplete: 'off',
  'data-1p-ignore': 'true',
  'data-lpignore': 'true',
  'data-bwignore': 'true',
  'data-form-type': 'other',
  'data-protonpass-ignore': 'true',
} as const;
