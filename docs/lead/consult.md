# 리뷰와 글쓰기

**읽을 때:** 검증 후 외부 검토가 필요하거나, 검토를 재개하거나, 글을 위임할 때.

## 작업 리뷰 시작

게임 저장소 루트에서 실행한다. `HFGS`는 스킬 디렉터리, `REPO`는 게임 저장소다. Claude Code에서 긴 `verify`, `review`, `studio run`은 [백그라운드로 실행](hosts.md)하고 종료 코드까지 확인한다.

1. `task.mjs verify` 결과를 확인한다. 자체 검토는 계약의 증거를 기록한다. `project_review`가 이미 실행됐다면 같은 검증본을 다시 보내지 않는다. `AWAITING_HOST_REVIEW`는 [Codex 심사 절차](review-policy.md#codex-전결-심사용-증명서)를 따른다.
2. 외부 검토가 남아 있으면 출력된 `preflight_command`로 [수신처·증거·동의](#전송-전에-확인)를 대조한다. [프로젝트 전결](review-policy.md)이 없으면 실제 전송 범위를 먼저 승인받는다. 전송에 비용이 들 수 있다.
3. 사전 확인을 통과한 동일 인자로 검토를 요청한다. 아래는 별도 첨부가 없는 예시다. `taskId`는 검증한 작업 ID다.
4. 보고서의 지적을 처분한다. 수정했다면 다시 검증하고 필요한 검토를 받는다. 사용자 판단은 같은 검증본에 실제로 확인한 내용만 기록한다. 실행 계약은 `task.mjs finish`의 DONE까지 확인한다. `task.mjs reconcile`로 미결 항목을 먼저 조회할 수 있다.

```sh
node "$HFGS/scripts/consult.mjs" preflight --task "$taskId"
# 수신처와 전송 범위를 확인하고 승인받은 뒤 실행
node "$HFGS/scripts/consult.mjs" review --task "$taskId"
```

실행 계약이 없는 작업도 `verify`가 남긴 작업 해시와 검증 ID가 있으면 같은 `preflight --task` 명령을 쓴다. 전결 없는 수동 검토에서는 `--reviewer`를 생략하거나 구체적인 수신처를 지정한다. 검사 대응표와 묶음 준비 상태를 확인하며 사전 확인 자체는 외부 호출이나 전송 승인이 아니다. 프로젝트 전결이 활성화된 저장소의 자동 검토·증거 첨부·전결 발송은 기존대로 실행 계약이 필요하다.

### 읽기 전용 관련 파일과 바이너리

작업 시작 전에 작업 JSON의 최상위에 `"review_context": ["src/rules.ts", "docs/controls.md"]`를 지정할 수 있다. 각 경로는 저장소 기준이며 Git이 추적하는 변경 없는 일반 파일이어야 한다. 쓰기 범위와 겹치는 파일, 비공개 경로, 등록 정본, 링크와 와일드카드는 허용하지 않는다. 정본은 `execution.sources`를 사용한다. 목록과 파일의 SHA-256을 검증에 묶으며, 다른 파일이 필요해지면 새 계약으로 다시 시작한다. 검토자에게는 가림 처리한 본문과 `read_only: true`만 제공하고 패치는 보내지 않는다. 전송 전에 이 파일까지 승인 범위에 포함되는지 확인한다.

전결 검토에서 변경 없는 PNG는 `review_context`로 받지 않는다. 새 작업은 `REVIEW_CONTEXT_PNG_UNSUPPORTED`로 시작을 보류한다. 기존 검증본에 `png-read-only-context`가 표시되면 원본 계약과 승인을 보존하고 해당 PNG를 제외한 새 작업을 계획한다. 필요한 게임 화면은 별도로 승인된 화면 증거로 지정한다. `bind-png`는 변경된 PNG의 채택 확인에만 사용한다.

바이너리는 경로·바이트 수·SHA-256만 보내며 보고서에 **내용 미검토**로 표시한다. 삭제한 파일은 검증 기준 커밋의 바이트를 사용한다. `FULL`은 요구한 묶음 항목이 다 있다는 뜻이다. 픽셀·소리·모델의 품질이나 실행 동작까지 확인했다는 뜻으로 해석하지 않는다. 별도 시각 증거와 사람 확인 조건은 유지한다. 전결 없는 PNG도 이 규칙을 따른다. 전결로 PNG를 보낼 때는 기존 채택 확인과 기술 검사에 연결한 메타데이터가 필요하다. 비공개 경로, 해시 불일치, 읽을 수 없는 파일이나 크기 한도를 넘긴 묶음은 계속 차단한다.

다른 계열 모델을 읽기 전용 전문가로 부른다. 전문가는 파일을 고치지 않고 결과를 JSON으로 돌려주며, 파일은 리드가 쓴다. 호출 전후로 작업 트리(추적되지 않은 파일 내용 포함)를 비교해 바뀌었으면 답을 버린다. 보고서는 `~/.hf-game-studio/reviews/`(HFGS_HOME으로 변경)에 남는다.

- **리뷰:** `node $HFGS/scripts/consult.mjs review --task <task_id>`. verify가 이 명령을 출력하고, 리뷰는 verify를 통과한 작업 기록(그때의 plan과 `--base`)을 읽는다. 다른 폴더에서는 `--task`와 함께 `--repo $REPO`로 등록된 게임을 선택할 수 있다. 작업 밖에서 리뷰할 때만 `--repo $REPO --base <커밋> --criteria "AC1: ..." --check "<검사 명령>"`을 직접 쓴다. 기본 리뷰어는 작성자와 계열이 다른 첫 전문가다(Claude·Google 계열 리드면 Codex(Sol), Codex 리드면 Claude(Opus)). `--reviewer codex|claude|agy|gemini-api`로 바꾼다. `cross_family`는 작성자와 다른 계열을 요구한다. `independent`는 같은 계열의 독립 검토도 허용한다. Gemini API는 검증본이 있는 작업에만 쓴다. 리드가 아닌 모델이 쓴 변경이면 `--author codex|claude|agy|gemini`, agy가 썼으면 `--author-model`까지 적는다. 검토 판정이 pass면 종료 코드 0, decision 또는 redo면 1이다. 발송 전 호스트 심사 보류는 2다. 근거가 부족한 redo는 별도로 표시하며 실행 계약의 완료 판정은 계속 차단한다. 용량 초과(`at capacity`)·과부하 같은 일시 오류는 한 번 다시 부르고, 또 실패하면 다른 계열로 바꾸라고 알린다(글쓰기도 같다).
- **처분:** `consult.mjs dispose <보고서> F1=act "F2=dismissed:이유"`(act, consider, noted, dismissed, contract_misread). 기각과 계약 오독에는 이유가 필요하다. `consult.mjs stats`가 리뷰어별로 쓸모 있는 지적 비율과 쓴 토큰·비용·시간을 보여 준다. 큰 변경의 리뷰나 긴 글은 `--timeout-minutes N`(1~120, 기본 리뷰 20·글 30)으로 호출 시간 제한을 늘린다.

기존 보고서에서 시각 관찰만 요구한 기준에 검토자가 `AC3: HUMAN_CONFIRMATION_REQUIRED`처럼 정확한 코드로 사용자 확인을 요청했다면, 같은 검증본의 해당 기준에 리드의 유효한 PNG 관찰과 사용자의 명시적 확인 처분이 모두 있어야 한다. 두 기록이 이미 있으면 원본 보고서를 유지하고 `task.mjs finish`부터 다시 실행한다. 기술적 차단이나 미해결 중대 지적은 별도로 해결한다.

## 작업 리뷰의 전송 범위와 복구

전결 여부와 관계없이 `review --task`는 검증된 작업의 파일과 패치, 허용된 정본 발췌, 수용 기준과 검사 결과만 격리된 환경에 제공한다. 승인된 첨부만 추가한다. 전결이 없는 경우에도 필수 자료가 빠지면 실제 호출 전에 멈춘다. 검증 ID가 없는 이전 작업은 기존 기록을 보존하고 원 작업 파일로 verify를 실행한다.

- `preflight`의 `redaction_count`와 `redaction_files`에서 가림 범위를 확인한다. 보고서에는 `bundle_manifest.redaction_count`와 `bundle_manifest.included[].redaction`으로 남는다. 본문과 패치는 별도로 집계하므로 두 곳에 나온 값은 각각 센다. 비율은 대체 표식을 제외하고 가려진 원문 문자 수를 전체 문자 수로 나눈 값이다.
- 텍스트 본문이나 정본 발췌에서 가려진 원문(`masked_characters`)이 한 파일에서 200자 이상이고 비율도 30% 이상이면 `PARTIAL`과 `excessive-redaction`으로 전송을 중단한다. 삭제 파일은 패치로 판단한다. 200자 미만을 가린 경우에는 비율이 높아도 통계만 남긴다. 로컬에서 가려진 위치를 확인하고 비밀값을 코드에서 분리한 뒤 다시 검증한다. 원문을 별도로 보내지 않는다.
- 비밀 이름 뒤에 대입 기호 또는 여는 괄호만 남으면 바로 다음 줄의 첫 문자열만 가린다. 코드나 빈 줄을 건너뛰지 않는다. YAML 블록은 더 깊게 들여쓴 값만 가리며 패치에서는 삭제본과 추가본의 들여쓰기를 각각 추적한다.
- `bundle-size-limit`이면 검토 범위를 줄이거나 `HFGS_DIFF_MAX`(기본 200000, 최대 700000)를 조정하고 같은 환경에서 사전 확인을 다시 실행한다.
- `log/`, `profile/`, `secret/` 안의 소스 파일은 검토할 수 있다. 이 경로의 일반 데이터와 `secrets/`, 인증 파일은 계속 제외한다.
- `private-input`이나 `source-not-approved`가 나오면 비공개 자료를 전송 대상에서 분리하고 필요한 정본 부분만 전송 허용 여부와 버전을 확인한다. 필요한 범위가 달라지면 새 계획으로 검증한다. 저장 데이터와 인증 정보는 계속 제외한다.
- 독립된 STANDARD 작업에 카드 한도가 없으면 프로젝트 한도 안에서 원판정당 보완 한 번만 허용한다. 보완 자료 목록의 명시적 승인이 필요하다.
- 호스트가 요구한 답변은 담당자가 기록한 참조다. 답변의 진위를 인증하거나 호스트 심사를 대체하지 않는다. UTC 날짜나 프로젝트 잔량만 바뀌면 새 증명서에서 미사용 답변을 연결할 수 있다. 발송 시 새 증명서와 현재 한도를 다시 검사한다.
- 새 작업의 완료 판정은 로컬 리뷰 영수증과 전결 발송 장부를 대조한다. 지적 처분과 사용자 확인은 원판정과 별도로 기록한다. 이전 작업에는 새 영수증을 소급 요구하지 않는다.

### 수용 기준별 검사 확인

`consult.mjs preflight --task` 결과의 `external.check_map`에서 검사 번호와 수용 기준을 대조한다. 전결 증명서의 `scope.checks`, 실제 리뷰 요청의 `checks`와 `controller_checks`도 같은 표를 사용한다. 다음은 4번 검사가 두 기준을 함께 확인하는 예다. 지문은 표시용으로 줄였다.

```json
{"check":4,"type":"acceptance","criteria":["AC1","AC3"],"label":".NET test","command_sha256":"…","exit_code":0}
```

- 번호는 정적 검사부터 1로 시작한다. `static`은 특정 AC에 배정하지 않는다. `acceptance`는 작업 계획의 `acceptance_map`에 명시한 AC만 연결한다. 빈 배열은 해당 검사로 입증할 기준을 따로 지정하지 않았다는 뜻이다.
- 이름은 도구 종류를 나타내는 고정 문구다. 명령 표시 문자열의 SHA-256으로 동일한 검사를 구분한다. 인자·경로·출력 원문은 검사 표에 싣지 않는다. 종료 코드 0은 실행 성공을 뜻한다. 실제로 요구사항을 검사하는지는 테스트 코드와 승인된 증거로 확인한다.
- 검사 개수·순서·명령이 검증 기록과 맞지 않으면 `REVIEW_CHECK_MISMATCH`로 발송 전에 멈춘다. 원래 작업 파일과 검증 기록을 대조한다. 승인된 검증본과 검사 결과가 남아 있으면 기존 기록으로 새 표를 만들 수 있다. 전송 내용이 달라진 이전 증명서는 재사용하지 않고 사전 확인부터 다시 한다.
- 화면 쌍 보완 검토에는 이 표를 보내지 않는다. 이미 끝난 외부 검토의 판정이나 발송 한도는 바뀌지 않는다.

## 검증 재사용과 리뷰 종료

실행 계약이 있는 작업의 `review --task`는 최근 60분 이내 통과한 `task verify`의 정적·수용 검사 결과를 재사용한다. 검증 전후 작업 트리가 같고 현재 검증 ID, 계획, 명령, 결과 해시, 런타임·환경, 루트와 하위 프로젝트의 의존성 잠금 파일과 설치 메타데이터가 일치해야 한다. 보고서의 `checks_reused`를 확인한다. 검증본 자체가 달라졌으면 새로 verify한다. 환경 변경, 만료 또는 이전 기록이면 전체 명령을 실행한다. `task verify` 자체는 항상 전체 검사를 실행한다. 예를 들어 `prototype/node_modules/.package-lock.json`의 생성·변경·삭제도 재검사를 유발한다. 디렉터리 링크와 설치된 개별 패키지 내부는 순회하지 않는다. 외부 서비스, 설치 폴더 내부 수동 편집 같은 미추적 입력에 의존하는 작업은 `HFGS_VERIFY_TTL_MINUTES=0`으로 재사용을 끈다.

리뷰 CLI의 준비 시간은 기본 30초이며 `HFGS_PROBE_TIMEOUT_SECONDS`로 1~60초를 지정한다. 설정값이 없으면 Codex MCP 목록 조회만 최초 조회와 비활성화 후 재확인에 각각 최대 90초를 허용한다. 어느 쪽이든 시간 초과 시 리뷰를 시작하지 않는다. 준비·인증 사전 검사와 요청 파일 작성 실패는 예산을 쓰지 않는다. CLI가 시작된 뒤 원격 전송 여부를 알 수 없으면 실패도 한 번으로 센다. 자동 재시도 역시 별도 시도다.

새 리뷰 응답은 판정, 요약, 확신도, 차단 항목과 지적 목록을 요청한 형식과 대조한다. 검토자가 지적에 처분을 미리 붙이거나 필수 항목을 누락하면 `INVALID_REVIEW_RESULT` 또는 `INVALID_REVIEW_BLOCKERS`로 중단한다. 기존에 저장한 보고서에 새 응답 형식 검사를 소급 적용하지 않는다.

카드와 프로젝트의 호출 장부는 유효한 보고서를 저장한 뒤에만 `completed`로 집계한다. 검토 중 저장소 변경, 잘못된 응답, 보고서 저장 오류는 전송 후 실패로 집계한다. 저장 오류로 자동 재전송하지 않는다. 먼저 저장 공간과 보고서 경로, 쓰기 권한을 확인하고, 기존 검증본에 대해 `finish`와 `preflight`로 남은 조건을 확인한다. 추가 시도는 기존 승인 범위와 잔여 예산 안에서만 가능하다. 일회성 발송 동의와 보완 한도는 자동 복구되지 않는다.

- `blocker`(Critical)와 `major`는 수정 후 verify와 독립 리뷰를 다시 실행한다. 오탐은 재현 근거와 함께 `dismissed` 또는 `contract_misread`를 기록한다. 차단된 수용 기준이 남으면 완료할 수 없다.
- `minor`는 리드가 판단한다. 수정하면 `act`, 후속 작업이면 `noted` 또는 근거가 있는 `consider`를 쓴다. `nit`는 미처분이어도 후속 목록에 자동 등록한다. PASS라도 기존 증거·승인 조건이 모두 충족되어야 finish가 DONE을 반환한다.

## 실행 증거를 첨부하는 리뷰

게임 저장소 **밖**에 전용 폴더를 준비한다. 저장 데이터, 사용자 입력, 비밀값이 화면에 보이지 않는지 사람이 먼저 확인한다. 자동으로 화면 속 글자를 지우지 않는다. 개별 전송은 파일과 수신 경로를 제시하고 승인받은 매니페스트의 SHA-256을 사용한다. 파일이나 수신 경로가 바뀌면 이전 목록의 개별 동의를 재사용하지 않는다. 전결은 [허용 범위와 지문 재검사](review-policy.md#검증본-변경과-자료-재사용)를 따른다.

```json
{
  "verification_id": "<현재 verify ID>",
  "reviewer": "gemini-api",
  "sanitized": true,
  "files": [
    {"path":"screenshots/desk.png","sha256":"<파일 SHA-256>"},
    {"path":"performance.json","sha256":"<파일 SHA-256>"}
  ]
}
```

### 전송 전에 확인

`task.mjs verify`가 실행 계약의 외부 리뷰에 대해 출력하는 `preflight_command`로 먼저 점검한다. 프로젝트 전결이 없고 자동 선택을 썼다면 실제로 표시된 수신처와 모델을 확인하고 동일한 수신처로 전송 동의를 받는다. 이 단계는 모델을 호출하거나 호출 예산을 차감하지 않는다.

```sh
node "$HFGS/scripts/consult.mjs" preflight --task M0-28 --reviewer gemini-api --evidence /external/review-evidence/manifest.json
```

- `local`은 검증 ID가 일치하는 관찰과 사용자 결정이다. 사용자 확인 원문, 로컬 경로와 검사 로그를 검토 증거로 보내지 않는다. `external`에서 자동 검사 수와 통과 수, 첨부 이미지 수, 총 파일 수와 바이트, 목록 해시를 확인한다.
- 필수 `visual`은 기록한 PNG와 SHA-256이 일치하는 첨부가 필요하다. 필수 `human`은 사용자가 확인한 관찰, `playtest`는 변경되지 않은 관찰 파일이 있어야 한다. 확인되지 않은 항목은 `missing`에 표시된다.
- 화면 채택과 외부 전송 동의는 별개다. 목록의 해시를 계산하는 것만으로 동의가 기록되지 않는다. 전결이나 개별 승인 전에는 `TRANSFER_APPROVAL_REQUIRED`와 종료 코드 1이 정상이다. 개별 동의 경로에서는 사용자가 승인한 해시만 `--approve-evidence`에 넣는다. 사전 확인을 건너뛰어도 실제 리뷰가 전송 직전에 다시 검사한다.

```sh
node "$HFGS/scripts/consult.mjs" review --task M0-28 --reviewer gemini-api --evidence /external/review-evidence/manifest.json --approve-evidence "$approvedSha256"
```

- 파일은 최대 12개다. `screenshots/`와 `gameplay/`의 RGB·RGBA PNG 프레임 합계는 15 MB 이하다. Claude Code, Gemini API 또는 번들·시각 입력을 검증한 조직용 agy에서만 이미지를 전달한다. agy는 최대 3장이며 `HFGS_AGY_BUNDLE_VERIFIED_VERSION`과 `HFGS_AGY_VISION_VERIFIED_VERSION`이 실제 버전과 일치해야 한다. 지원하지 않는 경로는 호출 전에 중단한다.
- Claude를 사용하려면 매니페스트의 `reviewer`와 명령의 `--reviewer`를 모두 `claude`로 지정하고 해당 매니페스트를 승인받는다. 승인한 PNG는 장당 최대 5 MB이며 CLI 표준 입력으로 전달한다. 이미지 리뷰에는 `--input-format stream-json`과 `--no-session-persistence`를 지원하는 Claude Code가 필요하다. 이미지 없이 실행하면 기존 텍스트 경로를 사용한다.
- 모든 리뷰어에게 `performance.json`, `browser-results.json`, `acceptance-results.json`을 전달할 수 있다. 파일별 16 KiB 이내의 평면 객체만 허용한다. 키는 `fps`, `fps_p95`, `frame_ms`, `load_ms`, `memory_mb`, `passed`, `failed`, `skipped`, `AC1` 같은 수용 기준 ID이며 값은 숫자 또는 불리언이다. 예시는 `{"fps":60,"load_ms":830}`이다.
- 첨부 자료는 리뷰를 돕는다. 필수 관찰 기록과 사용자 확인을 별도로 남긴다.

### 구조화 검토

새 검토의 `review_format`은 2다. `blocking_criteria`의 각 항목에 수용 기준 ID, 분류, 쌍 번호, 설명을 기록한다. 설명은 표시용이며 승인과 종료의 근거로 해석하지 않는다.

```json
{"criterion":"AC4","category":"HUMAN_CONFIRMATION","pair":0,"description":"사용자가 선택한 화면 확인"}
```

| 분류 | 처리 |
|---|---|
| `HUMAN_CONFIRMATION` | 계약상 사용자 판단은 유효한 로컬 확인을 조회한다. 시각 전용 기준은 직접 관찰과 동일 검증본의 사용자 확인 처분이 모두 필요하다. |
| `IDENTITY_CHECK` | 해당 AC에 명시한 프로젝트 승인과 실제 파일·맥락의 지문을 대조한다. 계약에 없는 동일성 판정은 허용하지 않는다. |
| `EVIDENCE_MISSING` | 번호가 있는 화면 쌍의 경우 원래 목록과 연결된 현재 화면을 확인한 뒤 기존 보완 절차를 따른다. 그 외 누락은 보류한다. |
| `TECHNICAL_DEFECT` | 기술 결함으로 처리한다. 사용자 확인으로 해제하지 않는다. |
| `UNKNOWN` | 판단 근거를 더 확인할 때까지 보류한다. |
| `ADVISORY` | 일반 개선 제안은 minor·nit 지적에 기록하고 후속 목록에 남긴다. 차단 목록에 권고가 들어오면 판정 모순으로 보류한다. |

쌍 번호는 비교 증거가 누락된 경우에만 양수이며 그 외에는 0이다. `redo`, 미해결 중대 지적, 거절, 서로 다른 검증본은 계속 차단한다. 새 응답에 자유 문장만 담긴 차단 목록은 수용하지 않는다. 기존 보고서는 원본을 보존하고 [재판정](task.md#승인과-재판정)으로 확인한다.

`consult.mjs preflight`의 `ready`는 전송 준비 여부다. `completion`은 현재 증거로 예상한 종료 상태와 남은 조건이다. 외부 검토가 아직 없으면 전송 준비가 끝나도 종료 조건이 남아 있다. 검토 직전에 파일과 승인 상태를 다시 확인한다. 일반 검토 요청에는 AC별 담당 범위와 사용자 판단의 확인 상태만 추가하며 장부·대화·승인 근거·맥락 파일 목록은 추가하지 않는다. 보완 검토는 요청받은 화면 쌍만 보낸다.

### 화면 쌍과 보완 검토

화면을 비교할 때는 아래처럼 `files`에 두 항목을 연속으로 둔다. 역할을 포함한 최종 목록의 SHA-256을 확인한다. 일반 단일 화면 목록도 그대로 사용할 수 있다.

```json
[
  {"path":"screenshots/a.png","sha256":"<첫 촬영 해시>","pair":1,"role":"adopted","scene":"transition","viewport":[1280,720],"ac":["AC3","AC4"]},
  {"path":"screenshots/b.png","sha256":"<두 번째 촬영 해시>","pair":1,"role":"current","scene":"transition","viewport":[1280,720],"ac":["AC3","AC4"]}
]
```

- 첫 화면은 채택본 `adopted` 또는 비교용 대안 `reference`, 두 번째는 현재 촬영본 `current`다. 대안을 채택본으로 취급하지 않는다. 각 쌍은 1~999 사이의 고유 번호를 쓰고 장면·실제 PNG 해상도·기준이 일치해야 한다. `ac`는 visual 또는 human 기준 한 개나 최대 8개의 배열이다.
- `scene`은 battle, transition, hud, menu, results, dialogue, gameplay, dense, late, handoff 중 하나다. 두 촬영이 같은 바이트여도 서로 다른 파일로 기록한다. 같은 파일을 두 번 등록할 수 없다. 외부에는 프레임 번호, 해시와 제한된 분류만 표시한다. 자유 문구나 원본 경로를 라벨에 적지 않는다.
- 기존 형식의 `AC3: PAIR_EVIDENCE_REQUIRED P1`은 비교 증거 누락, `AC3: HUMAN_CONFIRMATION_REQUIRED`는 사용자 판단 요청이다. 결함과 섞인 문장이나 임의의 서술은 보완 대상으로 자동 분류하지 않는다. 구형 보고서에서는 알려진 C안 AC3·AC4 문구 두 개가 정확히 함께 있는 경우에만 쌍 번호를 미지정으로 둔다.
- `finish`가 `PAIR_EVIDENCE_REQUIRED`를 반환하면 `supplement.parent`, `needs`, 표시된 경우 `card_remaining`을 확인한다. 남은 한도가 없으면 발송을 중단한다. 단독 작업은 [단독 작업 예산 절차](#단독-작업의-보완-예산-1회)로 보완 예산을 요청할 수 있다. 기존 사용자 확인, 원 판정 수정, 전체 검토 반복으로 대체하지 않는다.

**보완은 자동 발송하지 않는다.** 유효한 프로젝트 전결과 원래의 검증 ID·모델·프로젝트·카드 예산을 유지한다. 별도 목록 최상위에 `"supplement_of":"<parent 전체 해시>"`를 추가하고 요청받은 채택본과 현재 촬영본만 넣는다. 기존 쌍 번호가 있으면 현재 화면의 해시와 장면·해상도를 그대로 유지한다. 원본 에셋, 지표 JSON, 다른 쌍과 코드 묶음은 보내지 않는다.

```powershell
$consult = "$HFGS/scripts/consult.mjs"
$scope = @("--task", $taskId, "--supplement-of", $parent, "--evidence", $manifest)
node $consult preflight @scope
# 사용자가 새 목록과 보완 1회를 명시적으로 승인한 뒤에만 실행
node $consult supplement @scope --approve-evidence $approvedSha256
node "$HFGS/scripts/task.mjs" finish $taskFile --repo $repo --json
```

```bash
consult="$HFGS/scripts/consult.mjs"
scope=("--task" "$taskId" "--supplement-of" "$parent" "--evidence" "$manifest")
node "$consult" preflight "${scope[@]}"
# 사용자가 새 목록과 보완 1회를 명시적으로 승인한 뒤에만 실행
node "$consult" supplement "${scope[@]}" --approve-evidence "$approvedSha256"
node "$HFGS/scripts/task.mjs" finish "$taskFile" --repo "$REPO" --json
```

사전 검사에서 보완 동의 전에는 `TRANSFER_APPROVAL_REQUIRED`가 정상이다. 보완은 별도 파일과 발송 장부에 기록하며 자동 재시도하지 않는다. 동일 원판정에는 한 번만 발송할 수 있다. 차단 문구와 지적이 없는 보완 PASS만 화면 누락을 해소한다. 기존 지적 처분·기술 검사·사용자 확인 요건은 그대로 적용된다.

### 단독 작업의 보완 예산 1회

작업표와 캠페인이 없는 단독 작업에서 카드 한도를 모두 사용했고 프로젝트 전결에 잔여 한도가 있을 때만 적용한다. 원 계약과 검증본, 원판정, 기존 호출 기록을 유지한다. `$parent`에는 `finish`의 `supplement.parent` 전체 해시를 쓴다.

```powershell
$consult = "$HFGS/scripts/consult.mjs"
$target = @("--task", $taskId, "--supplement-of", $parent)
node $consult budget-request @target
# 검증 ID, 원판정, 대상 AC, 수신 모델, 기존 사용량과 추가 1회를 사용자가 확인하고 승인한 뒤에만 실행한다.
# $requestId는 사용자가 승인한 요청의 id 전체 값이다.
node $consult budget-approve @target --approve-budget $requestId
node $consult budget-status @target
```

```bash
consult="$HFGS/scripts/consult.mjs"
target=("--task" "$taskId" "--supplement-of" "$parent")
node "$consult" budget-request "${target[@]}"
# 검증 ID, 원판정, 대상 AC, 수신 모델, 기존 사용량과 추가 1회를 사용자가 확인하고 승인한 뒤에만 실행한다.
# $requestId는 사용자가 승인한 요청의 id 전체 값이다.
node "$consult" budget-approve "${target[@]}" --approve-budget "$requestId"
node "$consult" budget-status "${target[@]}"
```

요청과 조회는 예산을 변경하지 않는다. 승인은 기존 호출 디렉터리의 `pair-supplement.json`에 한 번만 기록한다. `card_limit`은 원래 한도이고 `card_spent`는 보완을 포함한 사용량이다. `card_remaining`에 반영된 추가 1회는 같은 검증본과 원판정의 지정된 화면 쌍에만 쓴다. 일반 검토와 다른 검증본에 사용할 수 없으며 프로젝트 한도도 늘어나지 않는다.

**예산 승인 후에도 발송에는 별도 동의가 필요하다.** [화면 쌍 보완 절차](#화면-쌍과-보완-검토)에 따라 새 보완 목록으로 사전 검사를 하고 사용자에게 실제 목록과 1회 발송 동의를 받은 뒤 승인한 목록의 SHA-256을 `--approve-evidence`에 넣는다. 로컬 대조 자료나 기존 전송 동의로 대체하지 않는다. 발송 후 실패해도 추가 1회는 소진된다.

## 글쓰기

- 글(`writer: argon`): 리드가 Google 계열(Antigravity, Gemini CLI)이면 plan이 작가 brief를 만들지 않고 리드가 직접 쓴다. 그 밖의 리드는 plan이 보여 주는 작가 brief(수용 기준 `success_criteria` 포함)를 파일로 저장해 `node $HFGS/scripts/consult.mjs write BRIEF.json --repo $REPO`로 Argon에게 맡긴다. 작가는 기준을 지키라는 지시를 받고, 못 지키면 메모에 적는다. 결과 글은 표준 출력으로, 새 용어(`new_terms`)와 작가 메모는 표준 오류로 나온다. 리드가 용어집·세계관과 맞는지 검수한 뒤 범위 안 파일로 쓴다. 새 용어는 사용자에게 물어 용어집에 넣을지 정한다(용어집은 검사 기준이라 이 작업 범위에서 고치지 않는다). 글을 새로 쓰지 않는 글 작업(이미 있는 대사 JSON을 `.dtl`로 변환만 하는 등)은 작업 파일에 `"writer": "none"`을 적어 brief를 뺀다. 대사 작업에 `"dtl_dir": "dialogue"`를 적으면 그 폴더의 `.dtl`이 지금 JSON의 변환 결과와 같은지도 자동 검사한다.
- **글쓰기:** `consult.mjs write <brief.json> --repo $REPO`. 기본 작가는 Gemini이고 `--writer claude|codex|agy|gemini-api`로 바꾼다. 리드가 Google 계열이면 작가를 정하지 않은 호출은 거절한다(리드가 직접 쓴다). brief는 `task`(필수), `kind`, `language`(기본 ko), `format`(markdown|json), `length`, `style`, `structure`, `context_docs`, `context_sections`. `task.mjs plan`이 글 작업의 brief를 만들어 준다. agy는 한 번에 2분 정도 걸린다.
- **대사는 JSON이 원본, Dialogic은 변환물.** 대사는 `design/schemas/dialogue.schema.json` 형식이다. 화자와 등장·퇴장 인물은 용어집 ID(Dialogic 캐릭터 파일 이름과 같음)이고, 화자가 없으면 서술이다. `enter`는 대사 앞, `exit`는 대사 뒤이고 `exit`는 선택지와 함께 쓸 수 없다. 대사에 Dialogic 문법 기호(`[ ] { } < >`, 선택지는 `|`도)를 쓰지 않는다. `.dtl`은 `tools/hfgs/dialogue-to-dtl.mjs`로 만들고 직접 고치지 않는다.

## Gemini 호출 경로

- 팀 배정은 `team.gemini_backend`가 공통 환경변수 `HFGS_GEMINI_BACKEND`보다 우선한다. 값은 `agy` 또는 `api`이고 기본은 `agy`다. 개인 구독 agy 자동 호출은 금지하며 조직의 허용 또는 별도 API 사용 동의를 확인한다. 작업에서 만든 작가 brief에도 선택한 경로와 모델을 전달한다.
- 개별 작가는 `--writer agy` 또는 `--writer gemini-api`로 명시할 수 있다. 생략하거나 `--writer gemini`로 호출하면 brief와 공통 설정을 따른다. Google 계열 리드가 별도 작가를 호출할 때는 writer를 명시한다.
- **agy CLI**는 허용된 인증 환경에서 로컬 agy의 plan 모드와 sandbox를 사용한다. 기본 모델은 Gemini Argon(high)이다. CLI용 ID는 team.models.gemini 또는 --model로 변경한다.
- **Gemini API**는 `GEMINI_API_KEY`와 `HFGS_GEMINI_MODEL`을 환경에 설정한다. team.models.gemini나 --model에 API 모델 ID를 지정해도 된다. 키를 대화, 작업 JSON, 보고서에 기록하지 않는다. 요청은 [generateContent](https://ai.google.dev/api/generate-content)로 보낸다.
- `--effort low|medium|high`는 Gemini 2.5 Pro·Flash에 각각 1024/8192/24576 토큰 예산을 지정한다. Gemini 3 Flash Preview와 3.1 Pro Preview는 LOW/MEDIUM/HIGH, 3 Pro Preview는 LOW/HIGH만 매핑한다. 이는 Studio의 설정값이며 모델 가용성은 별도로 확인한다. 매핑이 없으면 `THINKING_UNSUPPORTED` 경고와 함께 해당 설정을 생략한다.
- `HFGS_GEMINI_THINKING_PROFILES`에 JSON 파일 경로를 지정하면 모델 ID별로 기본 설정을 교체하거나 추가한다. 예를 들어 `{"gemini-example":{"efforts":{"high":{"thinkingLevel":"HIGH"},"xhigh":{"thinkingLevel":"HIGH"}}}}`처럼 적는다. 각 단계에는 thinkingLevel 또는 음이 아닌 정수 thinkingBudget 하나만 지정한다. 잘못된 파일은 `INVALID_THINKING_PROFILE`로 중단한다.
- 검증된 vNext 작업은 `consult.mjs review --task <task_id> --reviewer auto`로 다른 계열의 설치된 Codex, Claude, 설정된 Gemini API 순으로 선택할 수 있다. 모델 계열 확인이 필요한 경우 기본 모델이 불명확한 후보는 건너뛴다. 자동 선택 시 --model을 생략한다. Gemini API는 키와 모델 ID가 모두 필요하며 검토 번들만 받는다. 직접 선택하려면 `--reviewer gemini-api`를 쓴다. agy는 허용된 조직 환경에서 명시적으로 선택한다.
- API 작가는 context_docs의 본문과 context_sections에 지정한 섹션을 전달받는다. 40KB를 넘는 문서는 섹션을 지정한다. 팀의 API 전문가는 team.context를 읽는다. 직접 파일을 열어야 하는 독립 리뷰는 CLI에 맡긴다.
- 경로 사이에 자동 재시도는 없다. 인증 또는 모델 설정이 잘못되면 선택한 경로를 확인한다.

## 한계와 MCP

- **작업 트리 비교의 한계:** 추적 파일은 git status와 diff로만 비교한다. assume-unchanged나 clean 필터로 git이 숨기는 변경은 잡지 못한다. 실수를 잡는 장치이지 의도적 우회를 막는 장치가 아니다.
- **MCP:** Codex는 사용자 설정의 MCP 서버(asset_pipeline 등)를 모두 끄고 부른다. Claude는 읽기 도구(Read, Glob, Grep)만 주고 MCP·셸·편집을 막아 부른다. agy는 발송 전 `agy mcp list`를 실행한다. 시간 초과, 조회 실패, 알 수 없는 출력은 `AGY_MCP_UNVERIFIED` 또는 작업 카드 검토의 `AGY_DELEGATION_UNVERIFIED`로 중단한다. CLI 버전과 터미널에서의 목록 출력을 확인한다. 실행 단위로 서버를 끌 수 없어 작업 카드가 없는 일반 호출에서는 활성 서버를 경고하고 작업 카드 검토에서는 전결 유무와 관계없이 차단한다. 쓰기 도구가 있는 서버는 `agy mcp disable`로 꺼 두는 편이 안전하다.

## 로컬 검증과 발송을 나누기

게임 저장소 루트에서 실행한다. 다음 예시의 TASK.json, proof.json, TASK_ID, CERT_ID는 실제 값으로 바꾼다. 앞 두 명령은 필요한 시점에 따로 실행한다.

```text
node "$HFGS/scripts/task.mjs" verify TASK.json --local-only --json
node "$HFGS/scripts/task.mjs" evidence TASK.json --record proof.json --local-only
node "$HFGS/scripts/consult.mjs" prepare --task TASK_ID
```

- `--local-only`는 해당 명령의 Studio 자동 리뷰를 건너뛴다. 전결 설정, 검증 ID와 후속 교차 검토 의무는 그대로다. 검사 스크립트 자체의 네트워크 동작까지 제한하지는 않는다. 옵션을 생략하면 기존 자동 검토 정책을 따른다.
- 활성 프로젝트 전결과 실행 계약이 있을 때 `prepare`는 파일·수신처·남은 예산·화면 목록을 검사하고 발송 없이 `approval_certificate`와 재개 인자를 반환한다. 필요하면 `--reviewer`, `--model`, `--evidence`, `--approve-evidence`를 준비 단계에서 지정한다. 일반 수동 검토와 보완 검토는 기존 preflight 및 전송 동의 절차를 따른다.
- 호스트 심사에 준비한 증명서와 정확한 전송 범위를 제시한다. 필요한 동의가 확인된 뒤 같은 프로젝트·작업트리와 Studio 홈에서 `node "$HFGS/scripts/consult.mjs" send --certificate CERT_ID`를 실행한다. 별도 파일·모델 인자는 받지 않는다. 증명서 자체에 전송 권한은 없다. 호스트가 보류하면 다른 독립 카드의 로컬 검사를 계속한다.
- 재개용 선택 정보는 Studio 홈의 `prepared-reviews-v1`에 저장한다. 기존 발송 장부에서 사용한 증명서와 권한 철회, 검증본·자료·예산 변경을 재확인한다. 조건이 달라지면 기존 승인 범위를 확인하고 다시 준비한다. 필수 검토가 없을 때는 finish가 완료되지 않는다.
