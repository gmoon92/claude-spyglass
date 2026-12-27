# meta_documents / meta_doc_resolutions 테이블

Claude Code Behavior Definitions(에이전트·스킬·슬래시 커맨드) 카탈로그와 cwd별 호출 매핑을 저장하는 두 테이블입니다.

> 연관 문서: [스키마 개요(README)](README.md) · [requests 테이블](requests.md)(`tool_detail`·`slash_command` 집계 소스) · [마이그레이션 목록](../migrations.md)

---

## meta_documents 테이블

### 개요

| 항목 | 내용 |
|------|------|
| 목적 | `.claude/{agents,skills,commands}` 에서 발견된 Behavior Definitions 카탈로그 보존 |
| 관련 스키마 | `${CLAUDE_PROJECT_DIR}/packages/storage/migrations/024-meta-documents.sql` |
| 관련 쿼리 | `${CLAUDE_PROJECT_DIR}/packages/storage/src/queries/meta-document.ts` |

동일 이름의 정의가 userSettings·projectSettings·built-in 등 여러 source에 존재할 수 있으므로 **multi-source row 모델**을 사용합니다. `(type, name, source, source_root)` 조합이 UNIQUE 키이며, cwd별 우선순위 해소 결과는 `meta_doc_resolutions` 테이블이 별도로 관리합니다.

### 컬럼 정의

| 컬럼명 | 타입 | 제약조건 | 설명 |
|--------|------|----------|------|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT | 행 식별자 |
| `type` | TEXT | NOT NULL, CHECK | 정의 종류. `agent` \| `skill` \| `command` |
| `name` | TEXT | NOT NULL | 정의 이름. frontmatter의 `name` 필드 또는 파일명(확장자 제외) |
| `source` | TEXT | NOT NULL, CHECK | 발견 출처. 아래 source 값 목록 참조 |
| `source_root` | TEXT | NULL 허용 | project면 git root realpath, user면 `~/.claude` 절대경로, built-in·bundled면 NULL |
| `file_path` | TEXT | NULL 허용 | `.md` 파일 절대경로. built-in·bundled는 파일이 없으므로 NULL |
| `description` | TEXT | NULL 허용 | frontmatter `description` 필드 또는 본문 첫 줄·첫 헤딩(최대 200자) |
| `user_invocable` | INTEGER | NOT NULL, DEFAULT 0 | 사용자가 직접 호출 가능한 정의 여부. `1` = true. command는 항상 1, 그 외(agent·skill)는 frontmatter `user-invocable` 이 `true`/`"true"` 일 때만 1 |
| `frontmatter_json` | TEXT | NULL 허용 | 파일 frontmatter 원본을 JSON 직렬화한 값. frontmatter가 없으면 NULL |
| `first_seen_at` | INTEGER | NOT NULL | 최초 발견 시각 (Unix timestamp, milliseconds) |
| `last_seen_at` | INTEGER | NOT NULL | 가장 최근 동기화에서 발견된 시각 (Unix timestamp, milliseconds) |
| `deleted_at` | INTEGER | NULL 허용 | soft-delete 시각. NULL = 활성 상태. 아래 soft-delete 설명 참조 |

#### source 값 목록

| 값 | 의미 |
|----|------|
| `projectSettings` | 프로젝트 `.claude/` 에서 발견 |
| `userSettings` | 글로벌 `~/.claude/` 에서 발견 |
| `built-in` | Claude Code 내장 정의 |
| `bundled` | Claude Code 번들 포함 정의 |
| `plugin` | 플러그인 제공 정의 |
| `policySettings` | 관리형(managed) 정책 정의 |
| `unknown` | 출처 불명 |

### soft-delete 동작

`SessionStart` 동기화 완료 후, 이번 스캔에서 등장하지 않은 기존 행에 `deleted_at`을 기록합니다. 파일이 삭제되거나 디렉토리가 이동된 경우 해당 행이 soft-delete됩니다.

- `deleted_at IS NULL` = 현재 활성 정의
- `deleted_at IS NOT NULL` = 더 이상 디스크에 없는 정의 (이력 보존 목적으로 행은 유지)
- upsert 시 `deleted_at`은 NULL로 초기화됩니다 — 파일이 복원되면 자동으로 활성 상태로 돌아옵니다
- soft-delete는 **같은 (source, source_root) 범위 안에서만** 수행됩니다. 다른 source의 row에는 영향을 주지 않습니다

### 인덱스

| 인덱스명 | 컬럼 | 조건 | 용도 |
|----------|------|------|------|
| `idx_meta_docs_type_name` | `(type, name)` | `deleted_at IS NULL` | 활성 정의 이름 검색 |
| `idx_meta_docs_source_root` | `source_root` | `source_root IS NOT NULL` | project 단위 필터링 |

### 집계 뷰 (v_meta_doc_usage)

`requests` 테이블을 세 개의 `UNION ALL` 분기로 집계하여 `(type, name, invocations, total_tokens, total_duration_ms, last_used_at, first_used_at)` 형태로 노출합니다.

| 분기 type | 매칭 조건 | name 소스 |
|-----------|-----------|-----------|
| `agent` | `tool_name = 'Agent' AND tool_detail IS NOT NULL` | `tool_detail` |
| `skill` | `tool_name = 'Skill' AND tool_detail IS NOT NULL` | `tool_detail` |
| `command` | `slash_command IS NOT NULL AND slash_command != ''` | `slash_command` |

`listMetaDocsWithUsage`(`meta-document.ts`)가 이 뷰를 `meta_documents`와 `(type, name)` 기준 LEFT JOIN하여 호출 횟수·토큰·duration·최근 사용 시각을 한 표로 반환합니다. `fromTs`/`toTs`(date-range) 또는 `project` 필터가 주어지면 뷰 대신 동일한 컬럼 셰이프의 인라인 `GROUP BY` 서브쿼리로 전환하여 시간 윈도우·project 제약을 적용합니다.

→ 뷰 정의는 `${CLAUDE_PROJECT_DIR}/packages/storage/migrations/024-meta-documents.sql`, 조회 함수는 [requests 테이블의 `tool_detail`·`slash_command` 컬럼](requests.md)을 참조

---

## meta_doc_resolutions 테이블

### 개요

| 항목 | 내용 |
|------|------|
| 목적 | cwd별로 `(type, name)` → `meta_document_id` 우선순위 해소 결과 보존 |
| 관련 스키마 | `${CLAUDE_PROJECT_DIR}/packages/storage/migrations/024-meta-documents.sql` |
| 관련 쿼리 | `${CLAUDE_PROJECT_DIR}/packages/storage/src/queries/meta-document.ts` |

`SessionStart` 동기화가 끝날 때마다 해당 cwd의 매핑 전체를 원자적으로 교체합니다. 매 호출마다 source chain을 다시 계산하는 대신, 미리 계산된 결과를 조회하여 성능을 확보합니다.

### 컬럼 정의

| 컬럼명 | 타입 | 제약조건 | 설명 |
|--------|------|----------|------|
| `cwd` | TEXT | PK (복합) | 작업 디렉토리 realpath 절대경로 |
| `type` | TEXT | PK (복합) | 정의 종류. `agent` \| `skill` \| `command` |
| `name` | TEXT | PK (복합) | 정의 이름 |
| `meta_document_id` | INTEGER | NOT NULL, FK | 우선순위 chain 적용 후 선택된 `meta_documents.id` |
| `resolved_at` | INTEGER | NOT NULL | 해소 계산 시각 (Unix timestamp, milliseconds) |

`(cwd, type, name)` 이 복합 PRIMARY KEY입니다. 하나의 cwd에서 동일 (type, name)은 단 하나의 `meta_document_id`로 해소됩니다.

### 우선순위 chain

동일 (type, name)이 여러 source에 존재할 때 아래 순서로 우선순위를 적용합니다.

1. `projectSettings` — cwd에 가장 가까운 깊이의 project root (deepest first)
2. `projectSettings` — 상위 project root들 (git root 방향)
3. `userSettings` — 글로벌 `~/.claude/`

built-in·bundled·plugin은 resolution 대상에 포함하지 않습니다 — `computeResolutions`가 project chain과 user(`~/.claude`)만 매핑합니다.

`resolver.ts`의 `resolveProjectChain(cwd)`는 cwd를 realpath 정규화한 뒤 git root까지 거슬러 올라가며 `.claude/`가 존재하는 root 목록(deepest first)과 `~/.claude` user_root를 반환합니다. 이 chain을 받아 `(type, name)` → `meta_document_id` 우선순위 매핑을 실제로 계산하는 것은 `synchronizer.ts`의 `computeResolutions`입니다 — chain 순서대로 처음 등장한 `(type, name)`이 winning row가 되고, 마지막으로 user 카탈로그 행을 채웁니다.

→ project root chain 탐색은 `${CLAUDE_PROJECT_DIR}/packages/server/src/meta-docs/resolver.ts`, 우선순위 매핑 계산은 `${CLAUDE_PROJECT_DIR}/packages/server/src/meta-docs/synchronizer.ts`(`computeResolutions`) 참조

### 인덱스

| 인덱스명 | 컬럼 | 용도 |
|----------|------|------|
| `idx_meta_doc_res_doc` | `meta_document_id` | 카탈로그 행 삭제 시 cascade 탐색 |

### 외래키

| 컬럼 | 참조 | 동작 |
|------|------|------|
| `meta_document_id` | `meta_documents(id)` | ON DELETE CASCADE |

---

## 관계

```mermaid
erDiagram
    meta_documents {
        INTEGER id PK
        TEXT type
        TEXT name
        TEXT source
        TEXT source_root
        TEXT file_path
        TEXT description
        INTEGER user_invocable
        TEXT frontmatter_json
        INTEGER first_seen_at
        INTEGER last_seen_at
        INTEGER deleted_at
    }

    meta_doc_resolutions {
        TEXT cwd PK
        TEXT type PK
        TEXT name PK
        INTEGER meta_document_id FK
        INTEGER resolved_at
    }

    meta_documents ||--o{ meta_doc_resolutions : "meta_document_id (ON DELETE CASCADE)"
```

- **meta_documents 1 : meta_doc_resolutions N** — 하나의 카탈로그 행이 여러 cwd에서 winning row로 선택될 수 있습니다.
- `meta_documents` 행이 삭제되면 해당 `meta_document_id`를 참조하는 `meta_doc_resolutions` 행도 CASCADE 삭제됩니다.

### 동기화 흐름 (syncCwd)

```mermaid
flowchart TD
    trigger["SessionStart hook / refresh API / lazy resolve"] --> sync["synchronizer.syncCwd(db, cwd)"]
    sync --> throttle{"5초 내 동일 cwd<br/>재호출?<br/>(force=false)"}
    throttle -- "yes" --> skip["skip (no-op)"]
    throttle -- "no" --> chain["resolver.resolveProjectChain(cwd)<br/>realpath + git root까지 .claude root 수집"]
    chain --> scan["scanner.scanProjectRoot(root)<br/>루트와 바로 아래 폴더의<br/>agents/skills/commands .md 스캔"]
    scan --> upsert["meta_documents upsert<br/>(type,name,source,source_root) ON CONFLICT"]
    upsert --> soft["markMissingAsDeleted<br/>(이번 스캔 미등장 행 soft-delete)"]
    soft --> compute["synchronizer.computeResolutions<br/>chain 우선순위로 (type,name)→id 매핑"]
    compute --> replace["replaceResolutionsForCwd<br/>해당 cwd 매핑 원자적 교체"]
```

- 글로벌 `~/.claude`는 `syncGlobalOnce`(부팅 1회 + 60초 throttle)가 별도로 upsert/soft-delete합니다. resolution은 만들지 않으며, `syncCwd`의 `computeResolutions`가 cwd마다 user 카탈로그를 끌어와 매핑에 합칩니다.
- refresh API는 `syncCwd`와 같은 결과를 이벤트 루프를 막지 않고 내는 `refreshCwd`·`refreshGlobal`을 씁니다. `refreshAllKnownCwds`는 `discoverKnownCwds`로 알려진 모든 cwd를 찾아 각각 `refreshCwd`를 호출하며, 한 cwd 실패가 다른 cwd를 막지 않도록 격리합니다.
- `SessionStart`와 부팅은 같은 일을 이벤트 루프를 막지 않게 뒤에서 나눠 합니다(`syncCwdInBackground`·`syncCwdsInBackground`). 끝날 때까지 조회는 직전 카탈로그를 봅니다.
- 파일·폴더가 없다는 오류가 아닌 이유로 읽지 못한 문서는 지우지 않고 직전 행과 매핑을 둡니다.

→ 동기화 진입점·throttle은 `${CLAUDE_PROJECT_DIR}/packages/server/src/meta-docs/synchronizer.ts`, 스캔 규약은 `${CLAUDE_PROJECT_DIR}/packages/server/src/meta-docs/scanner.ts` 참조

---

## 참고사항

- 스캔 대상 디렉토리 규약(`scanner.ts`):
  - agents: `<root>/.claude/agents/<name>.md` (단일 `.md` 파일)
  - skills: `<root>/.claude/skills/<name>/SKILL.md` (`SKILL.md`를 가진 디렉토리만 인정 — 단일 파일은 무시)
  - commands: `<root>/.claude/commands/<name>.md` (단일 `.md` 파일)
  - 프로젝트는 바로 아래 폴더의 `<root>/<폴더>/.claude/{agents,skills,commands}`도 읽습니다. `source_root`는 프로젝트 루트로 저장하므로 문서가 루트와 폴더 사이에서 자리를 옮겨도 같은 행입니다.
  - 심볼릭 링크 폴더, 자체 `.git`이 있는 폴더, 점으로 시작하는 폴더, `node_modules`는 읽지 않습니다.
  - 종류와 이름이 같은 문서가 여럿이면 하나만 남깁니다. 루트 문서가 먼저이고, 폴더끼리는 폴더 이름순으로 앞선 것입니다.
- frontmatter는 간이 YAML 파서로 `name`/`description`/`user-invocable` 등 단순 `key: value`만 추출하고, 전체 원본은 `frontmatter_json`에 보존합니다. `description`이 frontmatter에 없으면 본문 첫 헤딩(없으면 첫 비어있지 않은 줄)을 최대 200자로 사용합니다.
- 동일 cwd 재동기화는 5초 throttle(`RECENT_SYNC_TTL_MS`)로 skip되며, `POST /api/meta-docs/refresh`(`force: true`)로 throttle을 우회한 강제 재동기화가 가능합니다
- `requests.slash_command` 컬럼은 마이그레이션 024에서 함께 추가되며, `<command-name>` 태그에서 추출한 슬래시 커맨드 이름(선행 `/` 제거)을 보관합니다. `meta_documents.name`(command 타입)과 직접 매칭됩니다 ([requests 테이블](requests.md) 참조)
