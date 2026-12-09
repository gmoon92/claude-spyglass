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

set -euo pipefail

# =============================================================================
# 설정
# =============================================================================

# 설정: 사람이 고치는 설정은 ~/.spyglass/config/application.yml 하나지만, 이 훅은 YAML 을 읽지 않는다.
#   포트는 서버가 listen 직후 쓰는 실행 정보 ${SPYGLASS_HOME:-~/.spyglass}/run/server.json 에서 얻는다
#   (서버 runtime/runtime-info.ts). 순서: run/server.json → 환경변수 → 아래 기본값.
#   나머지 값은 환경변수(새 이름 SPYGLASS_<도메인>_<키> > 옛 이름) > 기본값.
#   기본값은 @spyglass/types 설정 선언과 같아야 한다(collect-script-settings.test.ts 가 대조).
SPYGLASS_RUN_INFO="${SPYGLASS_PATHS_HOME:-${SPYGLASS_HOME:-${HOME}/.spyglass}}/run/server.json"

# run/server.json 의 port 숫자 — jq 없이 sed 한 줄. 파일이 없거나 깨졌으면 빈 값.
run_info_port() {
    [[ -f "$SPYGLASS_RUN_INFO" ]] || return 0
    sed -n 's/.*"port"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p' "$SPYGLASS_RUN_INFO" 2>/dev/null | head -1 || true
}

SPYGLASS_HOST="${SPYGLASS_SERVER_HOST:-${SPYGLASS_HOST:-127.0.0.1}}"
SPYGLASS_PORT="${SPYGLASS_SERVER_PORT:-${SPYGLASS_PORT:-45277}}"
SPYGLASS_RUN_PORT="$(run_info_port)"
# 포트를 바꾸는 동안 서버가 함께 받는 옛 포트(설정 spyglass.server.legacy-ports, 기본 없음) —
#   새 포트에 연결이 거부되면(서버가 아직 옛 포트만 들음) 여기로 다시 보낸다.
SPYGLASS_LEGACY_PORTS="${SPYGLASS_SERVER_LEGACY_PORTS-${SPYGLASS_LEGACY_PORTS-}}"
SPYGLASS_COLLECT_PATH="/collect"
SPYGLASS_EVENTS_PATH="/events"
SPYGLASS_TIMEOUT="${SPYGLASS_HOOK_TIMEOUT:-${SPYGLASS_TIMEOUT:-1}}"

# 로그 설정 — collect 운영 로그·raw 원장 모두 일자별 버킷으로 분리(무한 단일 파일 증가 방지).
#   TS log-paths.ts 가 SSoT 이며, 디렉토리명(collect/·hook-raw/)·날짜포맷(%Y-%m-%d)·7일 보존
#   규약을 양쪽이 공유한다. 7일 지난 버킷은 서버 maintenance(runCleanupNow)가 자동 삭제.
SPYGLASS_LOG_DIR="${HOME}/.spyglass/logs"
SPYGLASS_COLLECT_LOG_DIR="${SPYGLASS_LOG_DIR}/collect"
SPYGLASS_COLLECT_LOG="${SPYGLASS_COLLECT_LOG_DIR}/$(date '+%Y-%m-%d').log"
SPYGLASS_RAW_LOG_DIR="${SPYGLASS_LOG_DIR}/hook-raw"
SPYGLASS_RAW_LOG="${SPYGLASS_RAW_LOG_DIR}/$(date '+%Y-%m-%d').jsonl"

# 허브 환경 태그 — 세션 환경에서 읽어 payload 의 hub_env 로 서버에 보내는 환경변수 허용 목록.
#   이 두 개만 보낸다(목록 밖 변수는 읽지도 보내지도 않는다). 서버 hook/hub-env.ts 의 허용 목록과 같아야 한다.
#   ORCA_TERMINAL_HANDLE    : 세션 ↔ Orca 터미널 연결 키
#   CLAUDE_HUB_SESSION_ROLE : 허브 세션 역할(main | worker)
SPYGLASS_HUB_ENV_KEYS="ORCA_TERMINAL_HANDLE CLAUDE_HUB_SESSION_ROLE"

# DIAG 게이트 — server diag-log.ts 와 동일 판정('1'|'true'만 활성, 기본 off).
#   ON: collect 로그·raw 원장을 일자 버킷 파일에 기록. OFF: 파일 적재 없이 콘솔(stderr)로만.
SPYGLASS_DIAG_ENABLED_NORM="$(printf '%s' "${SPYGLASS_LOGGING_DIAG_ENABLED:-${SPYGLASS_DIAG_ENABLED:-}}" | tr '[:upper:]' '[:lower:]')"
# 디스크 critical 임계(MB) — server disk-space SSoT 기본값(200)과 일치.
SPYGLASS_DISK_MIN_FREE_MB="${SPYGLASS_STORAGE_DISK_MIN_FREE_MB:-${SPYGLASS_DISK_MIN_FREE_MB:-200}}"

# =============================================================================
# 유틸리티 함수
# =============================================================================

# DIAG 게이트 판정 — '1'|'true' 면 0(성공). raw 원장·collect 로그가 공유하는 단일 판정.
diag_on() {
    [[ "$SPYGLASS_DIAG_ENABLED_NORM" == "1" || "$SPYGLASS_DIAG_ENABLED_NORM" == "true" ]]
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
    echo "$1" >> "$SPYGLASS_RAW_LOG"
}

# 로그 출력 — DIAG ON: collect/YYYY-MM-DD.log 일자 버킷에 append / OFF: 콘솔(stderr)로만.
#   server.log·hook-raw 와 통일된 게이트 — 평상시 파일 적재 0, 진단 시에만 영구 기록.
log() {
    local line="[$(date '+%Y-%m-%d %H:%M:%S')] $*"
    if diag_on; then
        [[ -d "$SPYGLASS_COLLECT_LOG_DIR" ]] || mkdir -p "$SPYGLASS_COLLECT_LOG_DIR"
        echo "$line" >> "$SPYGLASS_COLLECT_LOG"
    else
        echo "$line" >&2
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
    local body
    body=$(curl -fs --max-time 0.5 "http://${SPYGLASS_HOST}:$1/health" 2>/dev/null) || return 1
    body="${body// /}"
    [[ "$body" == *'"service":"spyglass"'* ]] && return 0
    [[ "$body" == *'"status":"ok"'* && "$body" == *'"timestamp":'* && "$body" == *'"version":"0.1.0"'* ]]
}

send_to_spyglass() {
    local json_data="$1"
    local path="${2:-$SPYGLASS_COLLECT_PATH}"

    # 비동기로 전송 (백그라운드)
    (
        local port response http_code rc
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
            response=$(curl -s -w "\n%{http_code}" \
                -X POST \
                -H "Content-Type: application/json" \
                -d "$json_data" \
                --max-time "$SPYGLASS_TIMEOUT" \
                "http://${SPYGLASS_HOST}:${port}${path}" 2>/dev/null) || rc=$?
            [[ $rc -eq 7 ]] && continue   # 연결 거부 — 다음 포트
            break
        done

        http_code=$(echo "${response:-}" | tail -1)
        [[ $rc -ne 0 ]] && http_code="000"

        if [[ "$http_code" != "200" && "$http_code" != "201" && "$http_code" != "000" ]]; then
            error "Failed to send data: HTTP $http_code (path=$path port=$port)"
        fi
    ) &

    echo $!
}

# raw hook payload를 /events로 전송 (SessionStart/Stop/SessionEnd용)
send_raw_event() {
    local payload="$1"
    record_raw_payload "$payload"
    send_to_spyglass "$payload" "$SPYGLASS_EVENTS_PATH"
}

# =============================================================================
# 실행
# =============================================================================

# stdin에서 payload 읽기 (훅에서 전달)
# -p /dev/stdin 은 macOS에서 신뢰할 수 없으므로 TTY 체크 사용
if [[ ! -t 0 ]]; then
    payload=$(cat)

    # 전 이벤트 원장 기록 — DIAG 활성 + 디스크 여유 시에만 (record_raw_payload 가 게이트)
    record_raw_payload "$payload"

    # hook_event_name 필드로 이벤트 유형 판별 + 서버로 보낼 payload 에 부가 정보 부착.
    #   python 한 번으로 처리한다(이벤트마다 도는 훅이라 프로세스를 늘리지 않는다).
    #   출력: 1행 = hook_event_name, 2행~ = 서버로 보낼 payload.
    #   부착하는 것 (둘 다 없으면 payload 를 원문 그대로 돌려준다 — 재직렬화 없음):
    #     - hub_env               : 허용 목록 환경변수(SPYGLASS_HUB_ENV_KEYS) 중 값이 있는 것
    #     - spyglass_project_root : cwd 가 속한 git 저장소의 루트. 워크트리면 원본 저장소 루트
    #                               (git rev-parse --git-common-dir). 서버가 project_name 을 이 이름으로 정한다
    #                               — 하위 폴더·워크트리에서 열어도 같은 프로젝트. git 저장소가 아니면 붙이지 않는다.
    #   python 이 실패하면 parsed 가 비어 hook_event="" 가 되고, 아래 case 가 원본 payload 를 /collect 로 보낸다.
    parsed=$(SPYGLASS_HUB_ENV_KEYS="$SPYGLASS_HUB_ENV_KEYS" python3 -c "
import sys, json, os, subprocess

def git_out(cwd, *args):
    try:
        r = subprocess.run(['git', '-C', cwd, 'rev-parse', *args], capture_output=True, text=True, timeout=1,
                           env=dict(os.environ, GIT_OPTIONAL_LOCKS='0'))
        return r.stdout.strip() if r.returncode == 0 else ''
    except Exception:
        return ''

def project_root(cwd):
    if not isinstance(cwd, str) or not os.path.isabs(cwd) or not os.path.isdir(cwd):
        return ''
    common = git_out(cwd, '--path-format=absolute', '--git-common-dir')  # git 2.31+. 없으면 빈 값 → 아래 폴백
    if common.endswith('/.git'):
        return common[:-len('/.git')]
    return git_out(cwd, '--show-toplevel')

raw = sys.stdin.read()
try:
    d = json.loads(raw)
    event = d.get('hook_event_name', '') if isinstance(d, dict) else ''
    out = raw
    if isinstance(d, dict):
        changed = False
        env = {k: os.environ[k] for k in os.environ.get('SPYGLASS_HUB_ENV_KEYS', '').split() if os.environ.get(k)}
        if env:
            d['hub_env'] = env
            changed = True
        root = project_root(d.get('cwd'))
        if root:
            d['spyglass_project_root'] = root
            changed = True
        if changed:
            out = json.dumps(d)
    print(event)
    sys.stdout.write(out)
except Exception:
    print('')
" 2>/dev/null <<< "$payload" || echo "")
    hook_event="${parsed%%$'\n'*}"
    if [[ -n "$parsed" && "$parsed" == *$'\n'* ]]; then
        payload="${parsed#*$'\n'}"
    fi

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
