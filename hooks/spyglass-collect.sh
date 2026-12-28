#!/bin/bash
#
# spyglass-collect.sh
#
# @description Claude Code 훅에서 호출되는 데이터 수집 스크립트
# @usage stdin으로 Claude Code raw hook payload를 받아 서버로 전달
#
# 역할: raw payload 원장 기록 + 서버로 전달
# 정제 로직(token 추출, model 추출, tool_detail, duration_ms)은 서버(collect.ts)가 담당
#
# 도구를 쓸 때마다 두 번 도는 훅이라 외부 프로세스를 아낀다 — curl, bash 5 미만이면 date, 큰 payload 면 cat 뿐이고
# 나머지는 bash 내장으로 한다. macOS 기본 bash 3.2 와 리눅스 bash 5 에서 모두 돌아야 한다.
#

set -euo pipefail

# 문자가 아니라 바이트로 다룬다 — 큰 payload 의 문자열 처리가 빠르고, 깨진 UTF-8 이 섞여도 멈추지 않는다.
LC_ALL=C
# bash 5.2 부터 ${변수//찾기/바꾸기} 가 바꾸기 쪽의 \ 와 & 를 해석한다 — 3.2·5.0 과 같게 끈다(옛 버전에는 없는 옵션).
shopt -u patsub_replacement 2>/dev/null || true
#
# 주의: bash 3.2 의 ${변수//…}·${변수%…*} 는 길이의 제곱보다 느리다(30KB 에 2분). 길이가 정해지지 않은 값(본문·본문에서
#   꺼낸 조각)에는 쓰지 않고, 정규식이나 ${변수:시작:길이} 를 쓴다.

# 이벤트가 난 시각(ms)과 식별자 — 서버가 밀려 늦게 처리해도 시각이 맞고, 같은 이벤트가 두 번 저장되지 않는다
#   (서버 hook/event-stamp.ts). ms 를 얻지 못하는 환경(%N 을 모르는 옛 date)이면 보내지 않는다 — 서버가 받은 시각을 쓴다.
EVENT_HEADERS=()
if [[ -n "${EPOCHREALTIME:-}" ]]; then
    event_ns="${EPOCHREALTIME//[!0-9]/}000"
else
    event_ns="$(date '+%s%N' 2>/dev/null)" || event_ns=""
fi
if [[ ${#event_ns} -eq 19 && "$event_ns" != *[!0-9]* ]]; then
    event_ms="${event_ns%??????}"
    EVENT_HEADERS=(-H "X-Spyglass-Event-Time: $event_ms" -H "X-Spyglass-Event-Id: $event_ms-$$-$RANDOM$RANDOM")
fi

# =============================================================================
# 설정
# =============================================================================

# 설정: 사람이 고치는 설정은 ~/.spyglass/config/application.yml 하나지만, 이 훅은 YAML 을 읽지 않는다.
#   포트는 서버가 listen 직후 쓰는 실행 정보 ${SPYGLASS_HOME:-~/.spyglass}/run/server.json 에서 얻는다
#   (서버 runtime/runtime-info.ts). 순서: run/server.json → 환경변수 → 아래 기본값.
#   나머지 값은 환경변수(새 이름 SPYGLASS_<도메인>_<키> > 옛 이름) > 기본값.
#   기본값은 @spyglass/types 설정 선언과 같아야 한다(collect-script-settings.test.ts 가 대조).
SPYGLASS_RUN_INFO="${SPYGLASS_PATHS_HOME:-${SPYGLASS_HOME:-${HOME}/.spyglass}}/run/server.json"

# run/server.json 의 port 숫자. 파일이 없거나 깨졌으면 빈 값.
SPYGLASS_RUN_PORT=""
if [[ -f "$SPYGLASS_RUN_INFO" ]]; then
    { IFS= read -r -d '' run_info < "$SPYGLASS_RUN_INFO"; } 2>/dev/null || true
    port_re='"port"[[:space:]]*:[[:space:]]*([0-9]+)'
    if [[ "${run_info:-}" =~ $port_re ]]; then SPYGLASS_RUN_PORT="${BASH_REMATCH[1]}"; fi
fi

SPYGLASS_HOST="${SPYGLASS_SERVER_HOST:-${SPYGLASS_HOST:-127.0.0.1}}"
SPYGLASS_PORT="${SPYGLASS_SERVER_PORT:-${SPYGLASS_PORT:-45277}}"
# 포트를 바꾸는 동안 서버가 함께 받는 옛 포트(설정 spyglass.server.legacy-ports, 기본 없음) —
#   새 포트에 연결이 거부되면(서버가 아직 옛 포트만 들음) 여기로 다시 보낸다.
SPYGLASS_LEGACY_PORTS="${SPYGLASS_SERVER_LEGACY_PORTS-${SPYGLASS_LEGACY_PORTS-}}"
SPYGLASS_COLLECT_PATH="/collect"
SPYGLASS_EVENTS_PATH="/events"
# 전송 제한(초) — 서버가 쓰기 잠금을 기다리는 한도(busy_timeout 5초)보다 길어야 한다. 짧으면 서버가 막힌 동안 온 큰 본문이
#   다 건너가기 전에 끊겨 기록이 사라진다. 전송은 훅과 떨어져 뒤에서 돌아 도구를 기다리게 하지 않는다(send_to_spyglass).
SPYGLASS_TIMEOUT="${SPYGLASS_HOOK_TIMEOUT:-${SPYGLASS_TIMEOUT:-6}}"

# 로그 설정 — collect 운영 로그·raw 원장 모두 일자별 버킷으로 분리(무한 단일 파일 증가 방지).
#   TS log-paths.ts 가 SSoT 이며, 디렉토리명(collect/·hook-raw/)·날짜포맷(%Y-%m-%d)·7일 보존
#   규약을 양쪽이 공유한다. 7일 지난 버킷은 서버 maintenance(runCleanupNow)가 자동 삭제.
SPYGLASS_LOG_DIR="${HOME}/.spyglass/logs"
SPYGLASS_COLLECT_LOG_DIR="${SPYGLASS_LOG_DIR}/collect"
SPYGLASS_RAW_LOG_DIR="${SPYGLASS_LOG_DIR}/hook-raw"

# 허브 환경 태그 — 세션 환경에서 읽어 payload 의 hub_env 로 서버에 보내는 환경변수 허용 목록.
#   이 두 개만 보낸다(목록 밖 변수는 읽지도 보내지도 않는다). 서버 hook/hub-env.ts 의 허용 목록과 같아야 한다.
#   ORCA_TERMINAL_HANDLE    : 세션 ↔ Orca 터미널 연결 키
#   CLAUDE_HUB_SESSION_ROLE : 허브 세션 역할(main | worker)
SPYGLASS_HUB_ENV_KEYS="ORCA_TERMINAL_HANDLE CLAUDE_HUB_SESSION_ROLE"

# DIAG 게이트 — server diag-log.ts 와 동일 판정('1'|'true'만 활성, 기본 off).
#   ON: collect 로그·raw 원장을 일자 버킷 파일에 기록. OFF: 파일 적재 없이 콘솔(stderr)로만.
SPYGLASS_DIAG="${SPYGLASS_LOGGING_DIAG_ENABLED:-${SPYGLASS_DIAG_ENABLED:-}}"
# 디스크 critical 임계(MB) — server disk-space SSoT 기본값(200)과 일치.
SPYGLASS_DISK_MIN_FREE_MB="${SPYGLASS_STORAGE_DISK_MIN_FREE_MB:-${SPYGLASS_DISK_MIN_FREE_MB:-200}}"

# =============================================================================
# 유틸리티 함수
# =============================================================================

# DIAG 게이트 판정 — '1'|'true' 면 0(성공). raw 원장·collect 로그가 공유하는 단일 판정.
diag_on() {
    [[ "$SPYGLASS_DIAG" == "1" || "$SPYGLASS_DIAG" == [Tt][Rr][Uu][Ee] ]]
}

# raw 원장 기록 — DIAG 활성 + 디스크 여유 시에만 (단일 진입점).
#   판단 로직(DIAG 게이트 + 디스크 가드)을 여기 한 곳에 캡슐화한다 — 호출측은 raw payload 만
#   넘기고 boolean 을 재계산하지 않는다. critical 디스크에서는 raw 폭주가 write I/O hang 의
#   주범이므로 기록을 건너뛴다(측정 실패 시엔 막지 않음).
record_raw_payload() {
    diag_on || return 0
    local avail_mb
    avail_mb=$(df -m "$HOME" 2>/dev/null | awk 'NR==2 {print $4}')
    if [[ -n "$avail_mb" ]] && (( avail_mb < SPYGLASS_DISK_MIN_FREE_MB )); then
        return 0
    fi
    [[ -d "$SPYGLASS_RAW_LOG_DIR" ]] || mkdir -p "$SPYGLASS_RAW_LOG_DIR"
    printf '%s\n' "$1" >> "${SPYGLASS_RAW_LOG_DIR}/$(date '+%Y-%m-%d').jsonl"
}

# 로그 출력 — DIAG ON: collect/YYYY-MM-DD.log 일자 버킷에 append / OFF: 콘솔(stderr)로만.
#   server.log·hook-raw 와 통일된 게이트 — 평상시 파일 적재 0, 진단 시에만 영구 기록.
#   콘솔 줄에는 시각을 붙이지 않는다(이벤트마다 date 프로세스를 띄우지 않으려고).
log() {
    if diag_on; then
        [[ -d "$SPYGLASS_COLLECT_LOG_DIR" ]] || mkdir -p "$SPYGLASS_COLLECT_LOG_DIR"
        echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*" >> "${SPYGLASS_COLLECT_LOG_DIR}/$(date '+%Y-%m-%d').log"
    else
        echo "$*" >&2
    fi
}

# 오류 로그
error() {
    log "[ERROR] $*"
}

# 정보 로그
info() {
    log "[INFO] $*"
}

# =============================================================================
# 데이터 전송
# =============================================================================

# 그 포트에 떠 있는 것이 spyglass 인지 /health 로 확인한다 — 옛 포트에 다른 프로그램이 떠 있으면
#   프롬프트 원문이 담긴 payload 가 그 프로그램으로 가기 때문이다.
#   새 서버는 "service":"spyglass" 를 준다. 옛 코드 서버(옛 포트가 원래 기다리는 대상)는 service 필드가 없는
#   {"status":"ok","timestamp":…,"version":"0.1.0"} 형태라 이것도 인정한다.
#   jq 없이 문자열 비교. 훅 지연을 줄이려 짧은 타임아웃으로 한 번만 묻는다.
is_spyglass_at() {
    local body s='[[:space:]]*'
    local service_re="\"service\"$s:$s\"spyglass\"" status_re="\"status\"$s:$s\"ok\""
    local time_re="\"timestamp\"$s:" version_re="\"version\"$s:$s\"0\.1\.0\""
    body=$(curl -fs --max-time 0.5 "http://${SPYGLASS_HOST}:$1/health" 2>/dev/null) || return 1
    [[ "$body" =~ $service_re ]] && return 0
    [[ "$body" =~ $status_re && "$body" =~ $time_re && "$body" =~ $version_re ]]
}

send_to_spyglass() {
    local json_data="$1"
    local path="${2:-$SPYGLASS_COLLECT_PATH}"

    # 뒤에서 전송한다. 훅의 입출력을 물려받지 않게 끊는다 — 쥐고 있으면 async 로 등록하지 않은 훅은
    #   훅이 끝난 뒤에도 Claude Code 가 출력이 닫히기를 더 기다린다.
    #   여기서 난 오류는 DIAG 를 켠 때 로그 파일에만 남는다.
    (
        local port http_code rc
        local primary_ports=" $SPYGLASS_RUN_PORT $SPYGLASS_PORT "
        # run/server.json 포트 → 환경변수·기본 포트 → 옛 포트 순서(연결 거부일 때만 다음).
        # run 파일이 남은 채 서버가 죽었어도 다음 후보로 간다. 시간 초과는 다시 보내지 않는다 —
        # 서버가 이미 받았을 수 있어 중복 기록이 된다.
        for port in $SPYGLASS_RUN_PORT "$SPYGLASS_PORT" ${SPYGLASS_LEGACY_PORTS//,/ }; do
            # 옛 포트는 spyglass 로 확인된 경우에만 보낸다(기본 포트와 같은 번호면 확인하지 않는다).
            if [[ "$primary_ports" != *" $port "* ]] && ! is_spyglass_at "$port"; then
                info "Skip legacy port $port: not a spyglass server"
                rc=7
                continue
            fi
            rc=0
            # 본문은 인자가 아니라 stdin 으로 넘긴다 — 인자로 넘기면 1MB 안팎에서 실행 자체가 실패해 기록이 사라진다.
            http_code=$(printf '%s' "$json_data" | curl -s -o /dev/null -w "%{http_code}" \
                -X POST \
                -H "Content-Type: application/json" \
                ${EVENT_HEADERS[@]+"${EVENT_HEADERS[@]}"} \
                --data-binary @- \
                --max-time "$SPYGLASS_TIMEOUT" \
                "http://${SPYGLASS_HOST}:${port}${path}" 2>/dev/null) || rc=$?
            [[ $rc -eq 7 ]] && continue   # 연결 거부 — 다음 포트
            break
        done

        [[ $rc -ne 0 ]] && http_code="000"

        if [[ "$http_code" != "200" && "$http_code" != "201" && "$http_code" != "000" ]]; then
            error "Failed to send data: HTTP $http_code (path=$path port=$port)"
        fi
    ) </dev/null >/dev/null 2>&1 &
}

# raw hook payload를 /events로 전송 (SessionStart/Stop/SessionEnd용)
send_raw_event() {
    local payload="$1"
    record_raw_payload "$payload"
    send_to_spyglass "$payload" "$SPYGLASS_EVENTS_PATH"
}

# =============================================================================
# payload 읽기·부가 정보 부착
# =============================================================================

# stdin 을 모두 읽어 PAYLOAD 에 담는다(끝의 줄바꿈은 뺀다).
#   bash 의 read 는 한 바이트씩 읽어 큰 입력에서 느리다. 앞의 READ_BYTES 만 read 로 읽고, 더 있으면 cat 에 맡긴다.
READ_BYTES=4096
read_payload() {
    PAYLOAD=""
    IFS= read -r -d '' -n "$READ_BYTES" PAYLOAD || true
    [[ ${#PAYLOAD} -lt $READ_BYTES ]] || PAYLOAD="$PAYLOAD$(cat)"
    while [[ "$PAYLOAD" == *$'\n' ]]; do PAYLOAD="${PAYLOAD%$'\n'}"; done
}

# 최상위 키를 찾는 범위(바이트). Claude Code 는 cwd·hook_event_name 을 앞쪽 1KB 안팎에 싣는다.
SCAN_BYTES=16384
# 훑는 토큰 수의 한도. 실제 payload 는 스무 개 안에서 끝난다 — 괄호만 수천 개인 입력에서 오래 돌지 않게 한다.
SCAN_TOKENS=300

# payload 앞부분을 JSON 토큰(문자열·괄호)으로 훑어 **최상위** hook_event_name·cwd 를 찾는다.
#   깊이를 세므로 tool_input 안에 같은 이름의 키가 있어도 속지 않는다. 둘 다 찾으면 바로 멈춘다.
#   결과: HOOK_EVENT, HOOK_CWD_JSON(이스케이프를 풀지 않은 값). 객체가 아니거나 없으면 빈 값.
scan_payload() {
    local rest="${1:0:$SCAN_BYTES}" token between depth=0 key="" count=0
    local colon_re='^[[:space:]]*:[[:space:]]*$'
    local object_re='^[[:space:]]*[{]'
    local token_re='^([^]["{}]*)("[^"\\]*(\\.[^"\\]*)*"|[][{}])'
    HOOK_EVENT="" HOOK_CWD_JSON=""
    [[ "$rest" =~ $object_re ]] || return 0
    while [[ $count -lt $SCAN_TOKENS && "$rest" =~ $token_re ]]; do
        count=$((count + 1))
        between="${BASH_REMATCH[1]}"
        token="${BASH_REMATCH[2]}"
        rest="${rest:${#BASH_REMATCH[0]}}"
        case "$token" in
            "{"|"[") depth=$((depth + 1)) ;;
            "}"|"]") depth=$((depth - 1)); [[ $depth -gt 0 ]] || return 0 ;;
            *)
                [[ $depth -eq 1 ]] || continue
                token="${token:1:${#token}-2}"
                if ! [[ "$between" =~ $colon_re ]]; then key="$token"; continue; fi
                case "$key" in
                    hook_event_name) HOOK_EVENT="$token" ;;
                    cwd) HOOK_CWD_JSON="$token" ;;
                esac
                [[ -z "$HOOK_EVENT" || -z "$HOOK_CWD_JSON" ]] || return 0
                ;;
        esac
    done
    # 한도까지 훑고도 못 찾았으면 처음 나오는 것을 쓴다.
    local event_re='"hook_event_name"[[:space:]]*:[[:space:]]*"([^"\\]+)"'
    if [[ -z "$HOOK_EVENT" && ( ${#1} -gt $SCAN_BYTES || $count -ge $SCAN_TOKENS ) && "$1" =~ $event_re ]]; then HOOK_EVENT="${BASH_REMATCH[1]}"; fi
}

# JSON 문자열의 \" \\ \/ 를 풀어 UNESCAPED 에 담는다. 그 밖의 이스케이프(제어문자·\u)가 있으면 실패.
#   서버가 받는 경로 길이(1024, hook/project-root.ts)를 넘으면 풀지 않는다.
json_unescape() {
    local mark=$'\x1f' bs='\' dq='"'   # 제어문자는 JSON 문자열에 그대로 올 수 없어 자리표로 안전하다
    UNESCAPED="$1"
    [[ "$1" == *"$bs"* ]] || return 0
    [[ ${#1} -le 1024 ]] || return 1
    UNESCAPED="${1//"$bs$bs"/$mark}"
    UNESCAPED="${UNESCAPED//"$bs$dq"/$dq}"
    UNESCAPED="${UNESCAPED//"$bs/"//}"
    [[ "$UNESCAPED" != *"$bs"* ]] || return 1
    UNESCAPED="${UNESCAPED//$mark/$bs}"
}

# 폴더 $1 이 속한 git 저장소의 루트를 PROJECT_ROOT 에 담는다. 워크트리면 원본 저장소 루트, 하위 모듈이면 그 모듈의 루트.
#   git rev-parse --git-common-dir(…/.git 이면 그 부모, 아니면 --show-toplevel)와 같은 답을 git 없이 낸다.
#   git 저장소가 아니면 빈 값. 심볼릭 링크는 푼다(cd -P). 이 함수는 현재 폴더를 옮긴다.
find_project_root() {
    local dir gitdir common line
    PROJECT_ROOT=""
    [[ "$1" == /* ]] || return 0
    cd -P -- "$1" 2>/dev/null || return 0
    dir="${PWD%/}"
    while :; do
        gitdir=""
        if [[ -d "$dir/.git" ]]; then
            gitdir="$dir/.git"
        elif [[ -f "$dir/.git" ]]; then   # 워크트리·하위 모듈: "gitdir: <경로>"
            line=""; { IFS= read -r line < "$dir/.git"; } 2>/dev/null || true
            [[ "$line" == "gitdir: "* ]] || return 0
            gitdir="${line#gitdir: }"
            [[ "$gitdir" == /* ]] || gitdir="$dir/$gitdir"
        fi
        if [[ -n "$gitdir" ]]; then
            common="$gitdir"
            if [[ -f "$gitdir/commondir" ]]; then   # 워크트리만 있다
                line=""; { IFS= read -r line < "$gitdir/commondir"; } 2>/dev/null || true
                [[ "$line" == /* ]] && common="$line" || common="$gitdir/$line"
            fi
            if [[ -f "$gitdir/HEAD" && -d "$common/objects" && -d "$common/refs" ]] && cd -P -- "$common" 2>/dev/null; then
                [[ "$PWD" == */.git ]] && PROJECT_ROOT="${PWD%/.git}" || PROJECT_ROOT="$dir"
                return 0
            fi
            [[ -d "$dir/.git" ]] || return 0   # 깨진 .git 파일이면 git 도 여기서 멈춘다. 빈 .git 폴더는 지나친다
        fi
        [[ -n "$dir" ]] || return 0
        dir="${dir%/*}"
    done
}

# 서버로 보낼 payload 를 만들어 OUT_PAYLOAD 에 담는다. 원문은 그대로 두고 마지막 } 앞에만 덧붙인다(재직렬화 없음).
#   붙이는 것 (둘 다 없으면 원문 그대로):
#     - hub_env               : 허용 목록 환경변수(SPYGLASS_HUB_ENV_KEYS) 중 값이 있는 것.
#                               이름표 글자(영문·숫자·_.:-)만 있는 값만 싣는다 — 서버도 그 밖의 값은 버린다(hub-env.ts).
#     - spyglass_project_root : cwd 가 속한 git 저장소의 루트. 서버가 project_name 을 이 이름으로 정한다
#                               — 하위 폴더·워크트리에서 열어도 같은 프로젝트.
attach_context() {
    local key value env_fields="" fields="" body bs='\' dq='"'
    local empty_re='^[[:space:]]*[{][[:space:]]*$'
    OUT_PAYLOAD="$1"

    for key in $SPYGLASS_HUB_ENV_KEYS; do
        value="${!key:-}"
        [[ -n "$value" && "$value" != *[^A-Za-z0-9_.:-]* ]] || continue
        env_fields="${env_fields:+$env_fields, }\"$key\": \"$value\""
    done
    [[ -z "$env_fields" ]] || fields="\"hub_env\": {$env_fields}"

    if [[ -n "$HOOK_CWD_JSON" ]] && json_unescape "$HOOK_CWD_JSON"; then
        find_project_root "$UNESCAPED"
        if [[ -n "$PROJECT_ROOT" && "$PROJECT_ROOT" != *[[:cntrl:]]* ]]; then
            value="${PROJECT_ROOT//"$bs"/$bs$bs}"
            value="${value//"$dq"/$bs$dq}"
            fields="${fields:+$fields, }\"spyglass_project_root\": \"$value\""
        fi
    fi
    [[ -n "$fields" ]] || return 0

    # 객체 모양({ … })이 아니면 손대지 않는다 — 중간에 잘린 본문도 여기서 걸러진다.
    local object_re='^[[:space:]]*[{]'
    [[ "${1:0:64}" =~ $object_re && "${1: -1}" == "}" ]] || return 0
    body="${1:0:${#1}-1}"
    [[ "$body" =~ $empty_re ]] || body="$body, "
    OUT_PAYLOAD="$body$fields}"
}

# =============================================================================
# 실행
# =============================================================================

# stdin에서 payload 읽기 (훅에서 전달)
# -p /dev/stdin 은 macOS에서 신뢰할 수 없으므로 TTY 체크 사용
if [[ ! -t 0 ]]; then
    read_payload
    payload="$PAYLOAD"

    # 전 이벤트 원장 기록 — DIAG 활성 + 디스크 여유 시에만 (record_raw_payload 가 게이트)
    record_raw_payload "$payload"

    # 이벤트 유형 판별 + 서버로 보낼 payload 에 부가 정보 부착.
    #   JSON 객체가 아니면 이벤트 이름이 비어 아래 case 가 원문을 /collect 로 보낸다.
    scan_payload "$payload"
    attach_context "$payload"
    hook_event="$HOOK_EVENT"
    payload="$OUT_PAYLOAD"

    info "Event: $hook_event"

    case "$hook_event" in
      "UserPromptSubmit"|"PreToolUse"|"PostToolUse")
        # 정제 로직은 서버(collect.ts)가 담당 — raw payload를 그대로 전달
        send_to_spyglass "$payload" "$SPYGLASS_COLLECT_PATH"
        ;;
      "")
        # hook_event_name 없음: 레거시 인수 방식 fallback — /collect로 전달
        send_to_spyglass "$payload" "$SPYGLASS_COLLECT_PATH"
        ;;
      *)
        # SessionStart/Stop/SessionEnd 등: /events로 전달 (claude_events 테이블 저장)
        send_to_spyglass "$payload" "$SPYGLASS_EVENTS_PATH"
        ;;
    esac
else
    error "No stdin payload received"
fi
