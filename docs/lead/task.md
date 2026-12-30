# 작업 파일과 검사

**읽을 때:** 작업을 만들거나, 시작·검증이 거절됐거나, 기존 승인으로 완료 판정을 다시 확인할 때.

`HFGS`는 설치 디렉터리, `REPO`는 게임 저장소다. 예시의 `taskFile`은 작업 JSON 경로다.

## 시작 기록과 검증본을 이어 쓰는 법

- 실행 계약이 없는 작업도 시작 시 총괄 모델과 작업 입력, 검사 기준을 고정한다. 모델을 감지하지 못하면 실제 모델 ID로 `HFGS_HOST_MODEL`을 지정한다. `LEAD_MODEL_BELOW_MINIMUM`이면 총괄 자격을 갖춘 모델로 인계한다. [모델 비교 오류 복구](hosts.md#시작-또는-검증이-멈췄을-때)를 참고한다.
- 범위는 개별 파일 경로로 적는다. 와일드카드는 허용하지 않는다. 이름 변경은 원본 삭제와 새 파일 추가를 모두 범위에 넣는다. 시작 뒤 커밋도 검사한다. 작업 변경을 제외하는 `--base`는 거절한다.
- 작업 ID가 하나뿐이어도 게임 루트나 같은 Git 저장소의 작업트리에서 실행한다. 다른 폴더에서는 `studio.mjs plan ID --repo GAME` 또는 `consult.mjs preflight --task ID --repo GAME`처럼 프로젝트를 지정한다. 프로젝트 선택은 원래 검증한 작업트리를 변경하지 않는다. 첫 작업의 기존 위치를 유지하고 다른 프로젝트는 Git 공통 디렉터리로 구분한다. 이전 형식에 시작 입력 해시가 없으면 저장한 계획과 비교한다.
- 다시 검증하거나 재시작할 때 이전 상태를 `HFGS_HOME/task-history/<task_id>/`에 보존한다. CLI `finish` 성공 시 완료 판정도 보존한다. `reconcile`은 읽기 전용이다. 커밋으로 HEAD가 바뀌면 기존 승인을 새 검증본의 판정으로 간주하지 않는다.

동시에 실행한 명령이 늦게 끝나면 먼저 저장된 보류·증거·승인을 보호한다. `TASK_STATE_BUSY`는 저장 중이라는 뜻이다. `TASK_STATE_CHANGED`가 나오면 현재 상태와 보류 사유를 확인하고 필요한 명령만 다시 실행한다. `TASK_STATE_INVALID`가 나오면 표시된 파일을 보존하고 이전 기록과 대조한다. 자동으로 재시작하지 않는다.

새 작업에서 정적 검사나 수용 명령에 `tools/hfgs/`가 있으면 이 폴더의 JS·PowerShell 도구와 보조 스크립트 해시를 시작 시점에 고정한다. CRLF와 LF는 동일하게 취급하며 node_modules는 제외한다. `CHECK_TOOLS_CHANGED`가 나오면 기존 도구를 복원하고 다시 확인한다. 기존 작업의 검증 ID에는 소급 적용하지 않는다.

### 보류한 작업 재개

보류 사유가 해소됐으면 같은 저장소와 담당 세션에서 원래 작업 파일로 실행한다.

```bash
node "$HFGS/scripts/task.mjs" resume "$taskFile" --repo "$REPO" --json
```

`resume`은 보류 직전 상태를 보관하고 보류 사유와 재개 시각을 `hold_history`에 남긴다. 기준선, 예산, 승인, 검증 기록은 유지한다. 작업 계약·검사 기준·담당 권한을 다시 확인하며 변경된 파일을 되돌리지 않는다. 기존 검증본이 있으면 먼저 `reconcile`로 판정을 확인한다. 구현을 바꿨다면 `verify`가 필요하다. `start --restart`는 처음부터 다시 시작할 때만 사용한다.

### 검증 후 커밋한 작업 확인

단독 계약 작업의 검증본을 그대로 커밋했다면 `verify`를 반복하기 전에 `finish`를 실행한다. 성공하면 원래 검증 ID와 함께 `publication.verified_head`와 `publication.head`가 표시된다. 이 판정은 본 트리 선행 작업 확인에도 쓰인다.

- 시작 전과 커밋 후 작업 트리가 깨끗하고, 검증 당시 HEAD를 유일한 부모로 둔 일반 커밋 한 개만 허용한다. 이전 기록에 검증 시점 HEAD가 없으면 시작 커밋으로만 대조한다.
- 파일 범위와 내용, 검사 기준, 도구 및 승인 근거를 다시 확인한다. Git 저장 형태를 기록한 검증본은 커밋의 모드와 객체까지 대조한다. 심볼릭 링크는 모드 120000과 링크 대상 문자열이 일치해야 한다. 추가 커밋, 검증 후 모드 변경, 캠페인·작업표 통합에는 이 예외가 적용되지 않는다.
- 미결 승인과 검토 의무는 유지된다. 새 증거 등록·전송에는 이전 검증 ID를 사용할 수 없다. 새로 검증하면 변경된 HEAD에 따라 새 ID가 발급될 수 있다.

### 팀 실행과 위임이 남은 경우

STUDIO 작업에서 검사를 먼저 마쳤다면 `finish`의 `studio_command`를 확인하고 승인한 예산 안에서 팀을 실행한다. 보고서 처리 후 구현이 바뀌었다면 다시 검증한다. HYBRID의 `DELEGATION_MISSING`에는 기존 `delegate` 지시가 함께 나온다. 실제 위임·통합을 완료하고 해당 검증본에 증거를 기록해야 한다. 총괄이 직접 구현한 사실만으로 위임을 대신할 수 없다.

## 작업 파일 작성

검토자가 변경되지 않은 파일을 읽어야 하면 [읽기 전용 관련 파일](consult.md#읽기-전용-관련-파일과-바이너리)을 작업 파일의 `review_context`에 별도로 지정한다. 쓰기 범위는 늘어나지 않는다.

`kind`를 고르고([SKILL.md](../../SKILL.md)의 작업 종류 표) `task_id`, `objective`, `scope.paths`, `success_criteria`(AC1, AC2…), 종류별 검사 입력(`schema`, `assets_manifest`, `screenshot`, `asset_pipeline`), `acceptance_map`(`"@auto"`는 자동 검사 전부), 읽을 문서 섹션(`context_sections`)을 적는다. 타입 검사·린트처럼 작업과 상관없이 언제나 통과해야 하는 검사는 `acceptance_commands`가 아니라 `static_commands`에 적는다(아래 "시작"). 화면을 바꾸는 작업(web-prototype, godot-scene)은 화면 검사가 있어야 한다: web-prototype은 `screenshot`, godot-scene은 `acceptance_commands`의 `godot-playtest.mjs`나 `godot-check.mjs shot`. 없으면 plan이 `VISUAL_CHECK_REQUIRED`로 거절한다. 화면이 바뀌지 않는 작업(규칙 함수만 고침)은 `no_visual_check`에 이유를 적는다. 이유는 리뷰어에게 넘어간다. 다른 작업의 결과를 읽는 작업은 `after`에 그 작업의 `task_id`를 적는다(웨이브를 나눌 때 쓴다, [waves.md](waves.md)). 예시는 `$HFGS/examples/tasks/`. 작업 파일과 작업 중 메모는 게임 저장소 밖(예: `~/.hf-game-studio/` 아래)이나 `.gitignore`된 곳에 둔다(저장소 안 문서에 적으면 범위 밖 변경이 된다). 범위 안 파일 곁에 Godot이 만드는 `.uid`·`.import`는 따로 적지 않아도 범위로 본다. Godot 작업이 데이터도 고치면 `schema`와 `expect`를 적는다. 데이터 검사(`validate-data.mjs --expect`)가 자동으로 만들어진다. 글자 값의 `--expect`를 `acceptance_commands`에 손으로 쓰면 따옴표가 셸에서 벗겨진다.

## 시작(start)이 하는 일과 거절 코드

`node $HFGS/scripts/task.mjs start TASK.json --repo $REPO`. 작업 파일을 검증하고, 읽을 문서·규칙·검사 명령을 보여 주고, 먼저 **정적 검사**를 돌린다: 손대기 전 트리에서 모두 통과해야 하고, exit 1이면 `STATIC_BASELINE_FAILING`, 0·1이 아니면 `STATIC_BROKEN`, 검사가 파일을 바꾸면(`--fix` 등) `STATIC_DIRTY`로 거절한다. 원래 있던 위반은 먼저 고치는 작업을 따로 하거나 검사 대상을 좁힌다. 정적 검사는 작업 종류에 따라 자동으로도 생긴다: `design/structure.json`이 있으면 web-prototype·code·godot-code·godot-scene에 구조 검사(`check-structure.mjs`), `prototype/package.json`에 `typecheck` 스크립트가 있으면 web-prototype에 타입 검사. 끄려면 `"static_commands": []`와 `static_off`에 이유. 정적 검사의 설정 파일(`design/structure.json`, `prototype/tsconfig.json`, 작업 파일의 `static_config`)은 검사 기준 파일이다. 그다음 **red-first**를 한다: 손대기 전 트리에서 수용 검사를 돌려 적어도 하나는 실패해야 한다. 모두 통과하면 `ACCEPTANCE_ALREADY_GREEN`으로 거절한다(그 검사는 맞는 결과와 엉터리 결과를 가르지 못한다). 검사가 exit 0·1이 아니게 끝나면(2: 인자·경로 오류나 Godot·에디터를 못 찾음, 시간 초과, 실행 파일 없음) 실패로 치지 않고 `ACCEPTANCE_BROKEN`으로 거절한다. 검사를 고치거나 필요한 것(GODOT_BIN, 플레이테스트면 godot-ai와 함께 띄운 에디터)을 준비하고 다시 start한다. 이미 있는 데이터를 고치는 작업은 `expect`에 바뀔 값을 적고, Godot에서 새 테스트를 만드는 작업은 그 파일을 `godot_tests`에 적고([godot.md](godot.md)), 처음부터 통과하는 게 맞으면(리팩터) `baseline_green`에 이유를 적는다. 작업 전 트리 상태와 검사 기준 파일의 해시가 `~/.hf-game-studio/tasks/`에 기록된다.

## 위험도 기반 하이브리드 실행

컨셉 생성기가 만든 새 규칙 카드(`design_context.routing_version: 2`)는 지정된 구현·테스트 두 파일과 검사 명령이 맞을 때 재고 모듈 파일명, 거래 메커닉 제목, 선행 재고 모듈 경로를 위험 신호에서 제외한다. 저장·결제 등 실제 요구사항, 추가 변경 경로, 프로젝트 최소 검토와 명시적 고위험 지정은 계속 검사한다. 이전 카드에는 이 표시를 추가하지 않는다.

새 Codex 게임 작업에는 기존 작업 카드의 `execution`에 `{"version":1,"mode":"HYBRID"}`를 넣는다. 모든 AC를 `acceptance_map` 또는 `execution.evidence`에 연결한다. 사용자가 다른 모드나 외부 호출 제한을 정했으면 그 조건을 우선한다. 기존 승인 작업은 그대로 유지한다.

`task.mjs plan TASK.json --json`의 `execution.hybrid`에서 등급, 구현 담당, 리뷰 방식, 외부 호출 상한과 근거를 확인한다. 등급은 기존 실행 계약과 별개다. HYBRID의 STUDIO 등급은 별도 유료 전문가 팀을 생성하지 않는다. 명시한 팀이 필요하면 기존 STUDIO 모드를 쓴다.

| 등급 | 기본 판단 기준 | 구현 담당 | 기본 검토와 외부 호출 상한 |
|---|---|---|---|
| FAST | 한 경로, 단일 기준의 작은 수정 | 총괄 | 자체 검토, 0회 |
| STANDARD | FEATURE, 중간 난도, 여러 경로나 기준 | 호스트 서브에이전트 1명 | 자체 검토, 0회 |
| STUDIO | ARCHITECTURE, 저장·결제·경제 등 핵심 시스템, 높은 난도, 4개 이상 경로, 기준 5개 이상 또는 재귀 범위 | 호스트 서브에이전트 1명 | 다른 모델 계열, 최대 2회 |
| RELEASE | 출시·배포·최종 통합 검증 | 호스트 서브에이전트 1명 | 다른 모델 계열, 최대 3회 |
| EXPERIMENT | 명시한 실험 카드 | 총괄 | 자체 검토, 0회 |

- 작업 목표와 기준, 변경 경로, 종류, 난도, 변경 프로필로 결정한다. 한글·영문 키워드는 맥락을 놓칠 수 있다. 민감한 변경은 `execution.risk`에 `high` 또는 `release`를 지정해 상향한다. 실험도 핵심 시스템·출시 위험이 있으면 외부 검토를 적용한다. 이미지·효과음 파이프라인은 총괄이 처리하고 기존 사용자 승인을 지킨다.
- 프로젝트 `minimum_review`와 명시한 `execution.review`는 하한이다. 일반 작업에도 독립 검토가 필요하면 `independent` 또는 `cross_family`로 올린다. 이런 경우 기본 외부 호출 한도는 1회다. 검토가 필요한데 예산이 없으면 승인 전 중단한다. 최초 PASS로 종료할 수 있으면 남은 횟수를 쓰지 않는다.
- 단독 작업은 외부 검토가 필요할 때만 사용자 승인 후 `execution.budget.calls`를 1부터 등급 상한까지 지정한다. 예시는 `{"version":1,"mode":"HYBRID","risk":"high","budget":{"calls":1}}`이다. 퍼시스턴스에서는 단계별 calls 생략 시 이 작업의 한도를 배정하며, 명시한 단계별 한도로 줄일 수 있다. 전체 승인 예산을 넘으면 시작하지 않는다. 교차 검토는 실제 작성 모델 계열을 확인할 수 있어야 한다.

### 호스트 실행 절차

1. 계획은 미리보기다. 승인된 start 또는 퍼시스턴스의 새 작업 배정에서만 실행한다. `implementation: lead`면 직접 구현한다. `delegate.action: spawn_agent`면 호스트의 네이티브 서브에이전트 도구로 같은 모델 계열의 구현 담당 한 명을 시작한다. 작업 ID, 저장소, 목표, 경로, 규칙, 수용 기준, 검사 명령을 전달한다. 외부 호출·커밋·재위임은 금지한다. 총괄은 같은 파일을 동시에 편집하지 않는다.
2. Parallel Studio에서 이미 배정된 구현 워커가 있으면 그 워커가 해당 역할을 맡는다. 재개 시 같은 ID의 기존 워커와 결과를 먼저 확인하고 중복 생성하지 않는다. 위임 도구가 없거나 허용되지 않으면 배정이 필요한 작업을 보류하고 이유를 알린다.
3. 총괄이 결과를 확인하고 통합한 뒤 verify한다. 위임 작업이면 `task.mjs evidence TASK.json --record RECORD.json`으로 아래 형식의 실제 통합 기록을 남긴다. 검증본 변경 시 다시 확인한다. 직접 수행한 작업을 위임으로 기록하지 않는다.

```json
{"type":"delegation","by":"lead","agent_id":"<실제 워커 ID>","observation":"<결과와 검사>","integration":"<검토하고 반영한 내용>"}
```

4. 자체 검토이면 self_review를 남긴다. 외부 검토이면 승인된 범위에서 verify의 `review_command`를 즉시 실행한다. `--reviewer auto`가 독립성 조건에 맞는 설치·설정된 리뷰어를 선택한다. 검증본이 바뀌어도 M18 전결 범위 안에서는 전송을 다시 묻지 않는다. 자동 검토와 [자료 재사용 결과](review-policy.md#검증본-변경과-자료-재사용)를 먼저 확인한다. 리뷰어가 없거나 예산 소진 시 자체 검토로 낮추지 않는다. `HYBRID_RISK_CHANGED`는 실제 변경 경로에 고위험 파일이 추가된 경우다. 새 고위험 작업으로 재계획한다. finish의 기존 승인·증거·구조 검사도 모두 충족해야 한다.

## 실행 계약 v1

기존 작업 JSON에 `execution: {"version":1,"mode":"DIRECT","review":"self","evidence":{"AC2":["visual"]}}`을 추가하면 단독 실행을 선택한다. STANDARD도 지원한다. 작업별 팀 계획과 별도 writer 생성은 생략된다. 프로젝트의 선택 파일 `design/execution.json`에 `{"minimum_review":"independent"}`처럼 최소 검토 수준을 정할 수 있다. 명시적인 모델 허용 목록은 운영 환경의 `HFGS_DIRECTOR_ALLOWLIST`에 실제 모델 ID를 쉼표로 지정한다.

- 수용 기준은 자동 검사 연결 또는 증거 유형이 있어야 한다. start 이후 계약이나 보호 기준 파일이 변경되면 원래 작업 기록을 유지하며 검사 전에 차이를 보고한다.
- `task.mjs verify TASK.json --repo GAME`으로 자동 검사와 변경 범위를 검증한다. 검사 전후의 HEAD, 브랜치, 변경 파일 내용·모드 또는 검사 기준이 달라지면 `VERIFICATION_INPUT_CHANGED`로 중단하고 기존 기록을 보존한다. 생성 파일은 검증 전에 준비하고 변경을 확인한 뒤 다시 검증한다. 새 검증 ID에는 파일 모드가 포함된다. 이전 기록은 원래 ID와 기록된 모드를 대조한다.
- `task.mjs evidence TASK.json --repo GAME --record OBSERVATION.json`으로 현재 검증본에 관찰을 연결한다. visual은 ac, type, by(lead), build, scene, inputs, viewport, file, observation, decision(confirmed/rejected)을 적는다. playtest는 viewport 대신 expected와 actual도 적는다. human은 by(user), decision(confirmed/rejected), observation과 실제 응답을 기록한다. self_review는 by(lead), observation, boundaries, risks를 적는다.
- `task.mjs finish TASK.json --repo GAME`이 DONE(0), FAILED(1), BLOCKED(2), PENDING(3)을 계산한다. 결과가 바뀌면 다시 verify하고 오래된 관찰을 갱신한다. independent/cross_family 검토는 명시적으로 승인된 별도 경로를 통해 `consult.mjs review --task TASK_ID --reviewer ...`로 진행한다.
- v1 작업 계약이나 검사 기준을 바꿔야 하면 변경 사유를 남기고 새 task_id를 사용한다. 동일 계약의 --restart는 시작 시점의 커밋과 변경 파일, 검사 기준 상태가 복원된 경우에 허용된다.
- EXPERIMENT는 `execution.experiment`에 저장소 기준 실험 카드 경로를 지정한다. lint를 통과한 열린 카드, 정본 절, 파일 불변 항목을 보호한다. `type: "experiment_result"` 증거에는 by(lead), result(supported/rejected/inconclusive), observation, measurements(각 id, by, expected, actual, evidence)를 기록한다. 사람 측정은 by=user를 사용한다. 실험 결과와 작업 완료는 별도다.
- PATCH는 신규 의존성·테이블·프로시저를 finish에서 차단한다. 시작 전 사용자 변경은 제외한다. 구조 분류가 불완전하면 structure_review(by=lead, observation, boundaries, decision)로 근거를 기록하거나 BLOCKED로 남는다.
- 정본에는 `execution.sources` 배열을 사용한다. 각 항목은 source, version, section, checked_at, status(verified/unavailable), required, 선택적인 로컬 발췌 path와 allow_review(true)를 기록한다. verified는 실제 확인한 로컬 Markdown 절을 요구한다. 필수 정본이 미확인이면 검사는 계속할 수 있으나 완료는 BLOCKED다. 외부 검토에서 발췌를 제공하려면 allow_review=true가 필요하다.
- STUDIO는 명시적인 team.pool, team.specialists와 `execution.budget: {"calls": 4}`가 필요하다. 팀 보고서를 해결하고 verify·finish까지 수행한다. 추가 호출은 팀·부책임자·재시도·별도 리뷰에 공유된다. 실행 계약 v1은 선택 적용 상태다.

[인벤토리 검증 예제](../../examples/vnext-inventory/README.md)는 10개에서 12개로 상한을 바꾸고 경고를 관찰하는 흐름이다.

## 승인과 재판정

`plan --json`의 `authorities`에는 수용 기준별 자동 검사 연결, 직접 관찰, 사용자 판단, 파일 동일성 확인, 기술 검토 방식이 표시된다. 이 값은 `acceptance_map`, `execution.evidence`, `execution.approvals`, `execution.review`에서 계산한다. 한 기준에 여러 조건이 있으면 모두 충족해야 한다. 사용자가 디자인을 선택해도 구현 결함과 필수 검사는 남는다.

### 기존 작업 이어받기

검증 뒤 사용자 결정을 이미 기록했다면 먼저 다음 명령으로 현재 상태를 확인한다.

```powershell
$task = Join-Path $HFGS 'scripts/task.mjs'
node $task reconcile $taskFile --repo $repo --json
```

```bash
task="$HFGS/scripts/task.mjs"
node "$task" reconcile "$taskFile" --repo "$REPO" --json
```

- `reconcile`은 원 계약과 현재 파일을 대조하고 `finish`와 같은 판정 엔진을 실행한다. 새 검사, 외부 호출, 예산 차감, 기록 수정, 커밋은 하지 않는다. `reconciliation`에 기존 검증 ID, 검토 내용의 정규화 해시, 원판정, 근거와 남은 조건이 나온다.
- `DONE`이면 기존 증거로 완료 조건을 충족했다. `PENDING`은 추가 관찰이나 처분, `BLOCKED`는 검증본 변경·자료 누락·모호한 분류 등 차단 사유 확인, `FAILED`는 검사 실패·거부·미해결 중대 결함 등 실패 원인 처리가 필요하다. 종료 코드는 각각 0, 3, 2, 1이다.
- 이전 자유 서술 보고서는 기존에 지원한 명시적 확인 요청과 엄격한 화면 대조 형식만 해석한다. 임의 문구를 승인으로 간주하지 않는다. 기존 단건 승인을 프로젝트 승인으로 자동 승격하지 않는다. 진행 중인 카드에 새 계약 필드를 덧붙이지 않는다.

### 새 작업에서 프로젝트 승인 재사용

다음은 작업에 포함할 실행 계약 예시다. `AC4`는 사용자 선택 기준이며, 별도 AC에 기술 검사를 연결한다.

```json
{
  "execution": {
    "version": 1,
    "mode": "STANDARD",
    "review": "cross_family",
    "evidence": {"AC4": ["human"]},
    "approvals": {
      "AC4": {
        "kind": "screen",
        "scope": "전투 HUD 1280×720 및 1920×1080",
        "files": ["proof/hud-720.png", "proof/hud-1080.png"],
        "context": ["ui/battle-layout.json", "ui/battle-theme.json"]
      }
    }
  }
}
```

- `approvals`는 선택 사항이다. 등록할 AC에는 `human`이 필요하다. 일반 단건 확인은 기존 `task.mjs evidence`로 남긴다. 프로젝트 승인 대상으로 지정한 AC에는 활성 장부 기록이 필요하며 단건 확인이나 리뷰 처분으로 철회를 우회할 수 없다.
- `kind`는 `asset`, `screen`, `audio`, `design`, `decision` 중 하나다. `scope`에 승인받을 실제 사용 범위를 쓴다. `files`와 `context`는 검증 전에 존재하는 저장소 상대 경로이며 합계 64개 이내다. 심볼릭 링크, 상위 디렉터리 이동, 중복은 허용하지 않는다.
- 화면은 표현 맥락을 결정하는 `context` 파일이 필수다. 도구는 명시한 경로만 비교한다. 배치·테마·언어·카메라처럼 승인에 영향을 주는 입력을 빠짐없이 포함한다. 범위를 확정할 수 없으면 재사용을 설정하지 않는다.
- 같은 Git 공통 디렉터리와 원격 주소, 같은 스튜디오 홈에서 연결된 작업트리와 세션이 장부를 공유한다. 종류·사용 범위·수용 기준 본문·대상/맥락 경로와 SHA-256이 일치하면 새 카드에서도 재사용한다. 파일이나 맥락이 달라지면 기존 검증본으로 완료할 수 없다. 검증 후 새 대상에 필요한 승인만 요청한다.
- 작업이 검증된 뒤 아래 순서로 진행한다. 사용자에게 범위와 파일 목록을 보여 주고 실제 승인한 요청 ID만 사용한다. `--reason`에는 사용자 판단의 근거를 간단히 남긴다.

```powershell
$task = Join-Path $HFGS 'scripts/task.mjs'
node $task approval-request $taskFile --repo $repo --ac AC4
# 사용자가 이 요청을 승인한 뒤 실행
node $task approval-approve $taskFile --repo $repo --ac AC4 --id $requestId --reason "두 해상도 모두 채택"
node $task approval-history $taskFile --repo $repo
node $task reconcile $taskFile --repo $repo --json
# 사용자가 철회하면 이력에서 해당 승인 이벤트의 id를 사용
# node $task approval-revoke $taskFile --repo $repo --id $approvalId --reason "배치 변경으로 재검수"
```

```bash
task="$HFGS/scripts/task.mjs"
node "$task" approval-request "$taskFile" --repo "$REPO" --ac AC4
# 사용자가 이 요청을 승인한 뒤 실행
node "$task" approval-approve "$taskFile" --repo "$REPO" --ac AC4 --id "$requestId" --reason "두 해상도 모두 채택"
node "$task" approval-history "$taskFile" --repo "$REPO"
node "$task" reconcile "$taskFile" --repo "$REPO" --json
# 사용자가 철회하면 이력에서 해당 승인 이벤트의 id를 사용
# node "$task" approval-revoke "$taskFile" --repo "$REPO" --id "$approvalId" --reason "배치 변경으로 재검수"
```

승인과 철회는 스튜디오 홈의 `approvals/<project>/history.sqlite`에 순서대로 추가된다. 최초 승인 검증본, 대상 지문, 근거와 철회 이력은 유지한다. 이 장부는 로컬 사용자 판단만 처리한다. PNG 반입·기술 검사·원본 전송 제한·검토용 목록 승인·외부 리뷰 전결과 예산·통합 권한은 각각 기존 규칙을 따른다.

## 외부 정본 관리

같은 기획 문서를 여러 카드가 참조하면 게임 저장소에 `design/sources.json`을 만든다. 기존 카드별 직접 기록도 계속 사용할 수 있다. 등록한 원본과 생성된 발췌본은 반드시 `ref`로 지정한다.

```json
{
  "version": 1,
  "sources": [
    {"id":"combat","provider":"markdown","file":"rules.md","section":"Combat"},
    {"id":"game","provider":"drive","file_id":"YOUR_GOOGLE_DOC_ID","section":"Design","required":false,"max_age_hours":24}
  ]
}
```

- ID는 영문 소문자로 시작하는 1~64자다. 소문자, 숫자, 밑줄, 하이픈을 쓴다. Markdown 경로는 저장소 기준이며 심볼릭 링크와 상위 경로는 허용하지 않는다.
- `section`은 Markdown의 # 제목과 정확히 일치해야 한다. 같은 제목이 둘이거나 본문이 비어 있으면 중단한다. 하위 절도 포함하므로 공유 전에 내용을 확인한다.
- 게임 저장소 루트에서 다음 명령을 실행한다. PowerShell의 `$HFGS`는 스킬 설치 디렉터리다.

```powershell
node "$HFGS/scripts/sources.mjs" sync combat
node "$HFGS/scripts/sources.mjs" status
node "$HFGS/scripts/sources.mjs" check
```

```bash
node "$HFGS/scripts/sources.mjs" sync combat
node "$HFGS/scripts/sources.mjs" status
node "$HFGS/scripts/sources.mjs" check
```

`sync`는 ID를 생략하면 로컬 Markdown만 갱신한다. `status`는 현황을 출력하고 `check`는 필수 정본이 최신이 아니거나 읽기 오류가 있으면 실패한다. 기본값은 필수다. 선택 정본이 없으면 미확인으로 남긴다. 카드는 선택 항목을 필수로 강화할 수 있다.

### Google 문서 확인

사용자가 연결한 문서에 읽기 권한이 있는 단기 OAuth 액세스 토큰을 표준 입력으로만 전달한다. 다음은 PowerShell SecretManagement에 토큰을 저장해 둔 경우의 예다. 토큰을 명령 인수, 작업 카드, 저장소에 적지 않는다.

```powershell
Get-Secret DriveReadToken -AsPlainText | node "$HFGS/scripts/sources.mjs" sync game --drive
Get-Secret DriveReadToken -AsPlainText | node "$HFGS/scripts/sources.mjs" check game --drive
```

```bash
read -rs -p "Drive token: " driveToken
printf %s "$driveToken" | node "$HFGS/scripts/sources.mjs" sync game --drive
unset driveToken
read -rs -p "Drive token: " driveToken
printf %s "$driveToken" | node "$HFGS/scripts/sources.mjs" check game --drive
unset driveToken
```

`--drive`와 정본 ID를 함께 지정한 경우에만 네트워크를 쓴다. `check`는 [Drive 버전](https://developers.google.com/workspace/drive/api/reference/rest/v3/files)을 조회한다. `sync`는 [Google 문서를 Markdown으로 내보내고](https://developers.google.com/workspace/drive/api/guides/ref-export-formats) 전후 버전이 같은 경우에만 발췌를 저장한다. [내보내기 한도는 10MB다.](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/export)

오프라인의 CURRENT는 마지막 확인 기준이다. 원격 확인에 실패하면 이번 조회는 실패하며 이전 확인 기록은 보존된다. 마일스톤 시작 전과 통합 전에 원격 확인을 실행한다. 같은 Git 공통 디렉터리를 쓰는 작업트리는 마지막으로 확인한 버전을 공유한다. 별도 복제본에서는 다시 확인한다. 유효 시간은 기본 24시간이며 1~8760시간 사이에서 설정할 수 있다.

### 진행 중인 작업에서 Drive 확인 기한이 지난 경우

기존 작업의 정본 확인 기한만 지나면 `SOT_REVALIDATION_REQUIRED`와 `EXPIRED`가 표시된다. 위의 `sources.mjs check <id> --drive`로 해당 정본의 버전을 다시 확인한다. 로컬 조회나 실패한 원격 요청으로는 기한이 갱신되지 않는다. Studio는 자동으로 Drive에 접속하지 않는다.

버전과 발췌가 그대로이고 상태가 `CURRENT`로 돌아오면 중단된 명령부터 재시도한다. 기존 검증본이 유효하면 `finish`만 다시 실행하면 된다. 작업 재시작이나 재승인은 필요 없다. 검사 도중 기한이 만료되어 검증 결과를 저장하지 못했다면 `verify`부터 재시도한다. 버전·정의·발췌가 바뀐 경우는 아래 절차를 따른다.

### 작업과 외부 검토

1. 발췌본 `design/sources/<id>-<sha256>.md`와 `<id>.lock.json`을 검토한다. 프로젝트 구성원에게 공유할 수 있는지 확인하고 등록 파일과 함께 웨이브 시작 전에 커밋한다. 이전 발췌본은 자동 삭제되지 않는다. SHA-256 계산 시 UTF-8 BOM은 제거하고 CRLF는 LF로 통일한다. 작업 검증은 기존 파일 바이트 검사도 유지한다.
2. 카드의 `execution.sources`에 `[{"ref":"combat"}]`을 넣는다. STALE은 원본 변경, EXPIRED는 확인 기한 만료다. 만료 시 먼저 원격 버전을 확인한다. 정의나 버전이 바뀌면 다시 동기화하고 새 기준으로 작업을 계획해 검증한다. EXCERPT_CHANGED라면 변조 또는 누락을 확인하고 신뢰하는 사본에서 복구한다.
3. 외부 전송을 승인받은 경우에만 `{"ref":"combat","allow_review":true,"version":"원본 버전","sha256":"발췌 SHA-256"}`으로 바꾼다. 두 값은 `status`에서 복사한다. 원본 버전이나 발췌 해시가 달라지면 다시 승인받는다. 검토 예산과 증거 전송 동의는 별도다.
4. 등록 파일이 있는 프로젝트의 작업 카드 리뷰는 임시 디렉터리에서 검토 묶음을 사용한다. 등록 파일, 원본, 과거 발췌본은 일반 변경 목록에서 제외한다. 필수 발췌를 제공하지 못하면 검토 범위는 PARTIAL이다. 작업 설명이나 코드에 직접 복사한 원문까지 자동으로 식별하지는 않는다.

## 작업 도중

구현은 담당(`owner`)에 따라 다르다. `lead`면 총괄이 직접 구현하거나 HYBRID의 배정에 따라 위임하고 결과를 검증한다. [전문가 팀 실행](studio.md)은 STUDIO 계약에서만 다음 단계로 안내한다. plan의 읽기 지시대로 문서 섹션만 읽고, 규칙을 따른다. 글 담당은 [consult.md](consult.md), `asset-pipeline` 담당은 [assets.md](assets.md)를 따른다.

- 작업 도중 검사만 돌려 보려면 `task.mjs check TASK.json --repo $REPO`(정적 검사와 수용 검사를 나눠 보여 준다).
- 검사 하나의 시간 제한은 기본 10분이다. 원래 더 걸리는 검사(긴 플레이테스트, 내보내기)가 있으면 작업 파일에 `check_timeout_minutes`(1~120)를 적는다. `check`·`verify`·`consult`가 출력 끝에 붙이는 `사용량:` 줄은 쓴 시간·토큰·비용을 알려 주기만 한다(못 잰 값은 "미측정").
- 외부 도구 고장이나 사용자 결정 대기로 막혔으면 `task.mjs hold TASK.json --reason "이유"`로 보류를 남긴다. 보류 사유를 해소한 뒤 같은 작업 파일로 `task.mjs resume TASK.json`을 실행한다.

## 검증(verify)

`node $HFGS/scripts/task.mjs verify TASK.json --repo $REPO`. 정적 검사와 수용 검사가 모두 통과하고(정적 검사가 실패하면 리뷰 명령을 내지 않는다), 변경이 `scope.paths`(또는 `allow_out_of_scope`) 안에 있고, 검사 기준 파일(스키마·매니페스트·용어집·참조 이미지)이 바뀌지 않았으면 통과한다. 명령이 걸리지 않은 수용 기준은 "직접 확인"으로 표시되니 리드가 눈으로 보고 리뷰어에게도 맡긴다. 화면 검사가 남긴 스크린샷·프레임의 경로와 SHA-256은 작업 기록(`verify.evidence`)에 남고 출력 끝에 보이니, 보이는 모양은 그 파일을 열어 사람이 확인한다.

준비 변경을 작업 시작 후 커밋했다면 `verify TASK.json --base <준비 커밋>`으로 범위 검사와 리뷰의 기준을 함께 옮긴다. 시작 커밋에서 이어져 현재 HEAD에 포함된 커밋만 가능하다. 건너뛰는 차이에 작업 범위·추가 허용 경로·검사 기준·읽기 전용 관련 파일이 있으면 거절한다. 준비 커밋 이후 범위 밖 변경은 그대로 검사한다.

### Git에서 보이지 않는 변경

작업을 시작할 때와 검증본을 확인할 때 Git 인덱스와 로컬 제외 파일을 함께 검사한다. 계약이 없는 작업에도 적용한다. Git 설정, 파일, 기존 승인·검증 기록은 자동으로 변경하지 않는다.

- `GIT_INDEX_VISIBILITY`가 나오면 `git ls-files -v`로 `S`(skip-worktree)와 소문자(assume-unchanged)를 확인한다. 실제로 변경하지 않았어도 해당 표시가 있으면 중단한다. 의도한 sparse checkout은 그대로 두고 전체 체크아웃에서 작업한다. 실수로 표시했다면 작업 내용을 보존하고 해당 경로에만 `git update-index --no-skip-worktree -- PATH` 또는 `git update-index --no-assume-unchanged -- PATH`를 적용한 뒤 변경 내용을 확인한다.
- `.git/info/exclude`나 전역 제외 규칙으로만 숨은 파일은 시작할 때 경로·모드·내용의 합산 SHA-256만 기록한다. 숨김 파일 중 루트의 `.claude/settings.local.json`과 각 폴더의 `.DS_Store` 일반 파일은 제외한다. 추적 중인 파일이나 심볼릭 링크에는 이 예외를 적용하지 않는다. 이전 합산 지문에 호스트 파일이 포함돼 있다면 원래 지문과도 대조한다. 이미 바뀐 파일을 분리해 검증할 수 없는 옛 지문은 원상복구가 필요하다. 프로젝트의 `.gitignore`로 제외한 빌드 산출물은 이 비교에서 제외한다. `LOCAL_EXCLUDES_CHANGED`는 추가·수정·삭제가 감지됐다는 뜻이다. `git check-ignore -v -- PATH`로 적용 규칙을 확인하고 변경분을 별도 보관한 뒤 시작 상태를 복원한다. `LOCAL_EXCLUDES_UNREADABLE`이면 읽기 권한이나 중첩 저장소를 확인한다.
- 이 지문이 없는 이전 기록은 로컬 제외 파일이 없을 때 그대로 이어 쓴다. 파일이 있으면 기존 기록만으로 당시 상태를 증명할 수 없어 중단한다. 파일을 임의로 삭제하거나 기록을 고치지 않는다. 원래 검증 상태를 확인하고 복원했다면 중단된 명령부터 재시도한다.

## 검사 규칙

- **검사 기준은 범위 밖에.** `schema`, `assets_manifest`, 정적 검사의 설정 파일, `glossary`, 화면 시나리오(`screenshot.steps`), `asset_pipeline.reference_image`와 `reference_images`의 각 경로는 `scope.paths`에 둘 수 없고, verify에서 바뀌었으면 실패한다. 기준을 고쳐야 하면 사용자와 상의해 별도 작업으로 한다.
- **규칙 코드는 구조 검사가 본다.** `setup`이 까는 `design/structure.json`대로 `tools/hfgs/check-structure.mjs`가 규칙 폴더(`prototype/src/rules/`, `scripts/rules/`)의 화면 코드·`phaser` import, 난수·시계 직접 사용, `@ts-ignore`, Godot 장면 노드 상속·장면 트리 읽기를 줄 번호와 함께 잡는다. 난수와 시각은 인자로 받는다. 정규식 검사라 실수를 잡는 장치이지 리뷰를 대신하지 않는다.
- **문서 읽기.** 작업에 필요한 GDD·세계관 섹션을 `context_sections`에 적는다(`{"design/gdd.md": ["수치와 공식"]}`). plan이 줄 범위를 찾아 그 범위만 읽게 하고, 작가 brief에도 같은 지시가 들어간다. 40KB가 넘는 문서는 섹션을 안 적어도 통째로 읽지 않는다. 리드도 `grep -n '^#'`로 제목을 보고 필요한 섹션만 읽는다.
- **수용 검사는 셸 없이 돈다.** 명령 문자열을 bash 따옴표 규칙대로 인자로 나눠 바로 실행하므로 Windows에서도 `&`·`%`·`"`가 든 기대값이 그대로 넘어간다. 앞에 붙인 `NAME=값`은 환경변수가 된다(`GODOT_AI_PORT=8001 node tools/hfgs/godot-playtest.mjs ...`). 셸로 도는 것은 셸 문법이 있는 명령(따옴표 밖의 파이프·리다이렉트·`&&`·줄바꿈·글롭·`$`, 큰따옴표 안이라도 이스케이프되지 않은 `$`·백틱, 따옴표 밖의 `#` 주석, 따옴표 밖 역슬래시 뒤의 공백·따옴표처럼 bash 이스케이프로 읽히는 것)과 실행 파일을 못 찾는 명령(셸 내장 명령, 진입점을 풀 수 없는 배치 래퍼)뿐이다. 상대 경로 실행 파일과 PATH의 상대 항목은 게임 저장소 기준이다. `node`·`npm`·`npx`는 지금 도는 node로 실행한다.
- **로컬 서버 스크린샷은 `serve`.** 검사는 아무 때나 돌 수 있어야 하므로 떠 있는 서버에 기대지 않는다. `screenshot.serve`에 서버 실행 명령을 적어 검사 도구가 띄우고 종료하게 한다(없으면 plan이 거절). 빌드 결과물을 바로 열 수 있으면 `file`이 더 단순하다.
