# 세션 협업

**읽을 때:** Claude Code 또는 Codex에서 역할을 맡거나 작업표를 만들고 인계할 때.

- 이미 연 Claude·Codex 세션이 한 웨이브에서 협업하면 [공유 작업표](#claudecodex-공유-작업표)를 사용한다.
- Codex Persistent에서 총괄이 자리를 비울 때도 이어가려면 [Multi-Session Studio](#multi-session-studio)를 사용한다.
- 작업 디렉터리와 정리 후보는 [저장 공간 관리](#저장-공간-관리)에서 확인한다.

## Claude·Codex 공유 작업표

**읽을 때:** 이미 열려 있는 Claude Code·Codex 세션들이 같은 게임에서 독립 작업을 맡을 때. 앱이 세션을 열고, Studio는 한 웨이브의 역할과 작업트리, 보류·보고를 관리한다. M11의 퍼시스턴스 실행과는 별개다. 아래 명령은 게임 저장소에서 실행한다.

### 새 세션

역할을 지정받으면 `node "$HFGS/scripts/board.mjs" status`로 작업표를 찾는다. 작업표가 있고 역할이 명확하면 `node "$HFGS/scripts/board.mjs" join 스토리`처럼 참여한다. 담당에게는 목표, 범위, 기준 문서, 카드 위치와 실제 작업트리, 기존 검증과 보류 상태가 보인다. 앱에서 고른 초기 폴더가 달라도 소스는 반드시 배정된 `repo`에서 수정한다. `started`가 참이면 기존 기록을 이어간다. `NO_BOARD`이면 자동으로 새 작업표를 만들지 않는다.

- 같은 Git 공통 디렉터리와 같은 `HFGS_HOME`이 필요하다. 별도 클론은 공유되지 않는다. 한 프로젝트에서 M11과 M15 작업표를 동시에 활성화하지 않는다.
- Claude Code는 실제 `CLAUDECODE=1`과 `CLAUDE_CODE_SESSION_ID`, Codex는 `CODEX_THREAD_ID`가 필요하다. 세션 신호를 임의로 만들지 않는다. 앱에서 세션 ID를 제공하지 않으면 M15를 사용할 수 없다. 모델 자동 감지가 안 되면 실제 모델을 `HFGS_HOST_MODEL`에 지정한다. 모델 자격과 호스트 일치 여부를 검사한다.
- 이 기능은 같은 사용자 계정에서 실행하는 협업 도구다. 터미널에서 직접 파일이나 Git을 조작하는 행위를 격리하지 않는다. 세션 생성, 외부 호출, 자동 커밋, 푸시 권한은 부여하지 않는다.

### 총괄이 한 웨이브 등록하기

카드마다 기존 실행 계약 `execution.version: 1`과 `wave_role`을 적는다. 아래 예시의 두 카드 역할은 각각 `스토리`, `시스템`이다. 역할별 호스트를 하나씩 지정한다. `director`와 `all`은 예약어다. 한 역할은 여러 독립 카드를 맡을 수 있다. 작업 간 의존·범위 겹침은 먼저 `wave.mjs plan`으로 나눈다. 범위 예외와 STUDIO 팀 실행은 지원하지 않는다.

```json
{
  "milestone": "첫날 플레이",
  "context": ["design/gdd.md"],
  "tasks": [
    {"card": "story.json", "host": "claude"},
    {"card": "system.json", "host": "codex"}
  ]
}
```

카드 경로는 작업표 파일 기준이고 기준 문서는 게임 저장소 기준이다. 이후 명령은 모두 `node "$HFGS/scripts/board.mjs"` 뒤에 이어 적는다.

1. 총괄은 깨끗한 본 저장소에서 `plan board.json`으로 브랜치·커밋·담당 호스트·범위·검사·리뷰 조건을 확인한다. 사용자에게 실제 실행 범위를 보여 주고 승인받은 뒤 같은 세션에서 `approve board.json DIGEST`를 실행한다. 기존 작업 ID를 재사용하지 않는다.
2. 각 세션은 `join 역할` 후 배정된 카드와 작업트리로 기존 `task.mjs start`, 구현, 검증, 필요한 검토·처분과 증거 등록을 진행한다. 다른 세션이 같은 역할을 맡을 수 없다.
3. 공용 도우미 영향은 `note director "카드 ID / 영향받는 테스트 / 재현 여부 / 수정안"`으로 알린다. 메모만으로는 보류되지 않는다. 대기가 필요하면 `block TASK_ID "이유"`를 사용한다. 다른 카드는 계속한다. 사유가 해결되면 담당이 `resume TASK_ID`로 재개한다. 이 명령은 사용자 승인 증거를 대신하지 않는다.
4. `report TASK_ID`는 담당 작업의 현재 검증본으로 `finish`가 통과한 경우에만 보고한다. 보고 후에는 수정을 멈춘다. 추가 수정이 필요하면 총괄이 `return TASK_ID "이유"`로 돌려주고 담당이 재개한다.
5. 총괄은 `status`에서 확인한 보고만 `integrate TASK_ID ...`로 선택해 본 트리에 옮기고 통합 검사를 실행한다. 보류 건을 기다리지 않고 완료분부터 옮길 수 있다. 통합 실패 시 [웨이브 복구 절차](waves.md)를 따른다. 작업표가 열려 있는 동안 본 브랜치와 HEAD는 유지한다.
6. 모든 카드가 LANDED 상태이면 `archive DIGEST`로 작업표를 닫는다. 사용자 승인 후 커밋하고 기존 `wave.mjs close`로 작업트리를 정리한다. 중단 요청 시에만 총괄이 `cancel DIGEST`로 작업표를 닫는다. 이미 옮긴 변경이나 작업트리는 그대로 남으므로 확인 후 별도로 정리한다.

### 인계

담당이 `leave`하거나 총괄이 `release 역할`을 실행하면 기존 세션의 쓰기 권한이 해제된다. 새 세션이 같은 역할로 참여해 기존 작업트리와 검증 상태를 이어받는다. 작업 도중 모델은 유지한다. 총괄이 꺼져 있어도 비어 있는 역할에 참여하고 검증·보고할 수 있다. 총괄을 교체할 때는 기존 총괄과 같은 호스트 및 모델의 새 세션에서 `takeover-plan`으로 인계 대상을 확인한다. 사용자에게 교체를 명시적으로 승인받은 후에만 `takeover ID`를 실행한다. 그 사이 작업표 이력이 변경되면 다시 확인한다.

## Multi-Session Studio

## 새 세션의 첫 동작

1. [퍼시스턴스 모드 판정](persistent.md#모드-판정)을 확인한다. 현재 툴 호출에 한해 PowerShell에서 `$env:HFGS_PERSISTENT_CALL = $env:CODEX_TOOL_CALL_ID`를 설정한다. 아래 모든 명령, 해당 작업의 검사·증거·리뷰도 동일하다. 모드나 스레드 ID를 만들어 내지 않는다.
2. 게임 저장소 또는 연결된 워크트리에서 `node $HFGS/scripts/sessions.mjs status`를 실행한다. 같은 컴퓨터, 같은 Git 공용 디렉터리, 같은 절대 경로의 HFGS_HOME과 학습 라이브러리를 쓴다. 별도 클론은 별개 프로젝트다. NO_STUDIO이고 협업 요청이 없으면 기존 절차를 따른다.
3. “아트 담당이야”처럼 역할만 받으면 작업표의 정확한 역할명으로 `join 아트`를 실행한다. 총괄은 director다. 역할이 명확하면 추가로 묻지 않는다. 모호하면 공석을 보여 준다. 이미 같은 역할이면 재참여가 가능하다. 다른 스레드가 점유 중이면 교체 절차를 따른다.
4. 반환된 milestone, progress, jobs, context, notes, questions, answers, 남은 호출 수를 읽는다. 내 카드의 design_context와 context_sections, 선행 결과 및 변경 중인 워크트리를 확인한다. 사용자에게 현재 위치와 다음 작업을 짧게 알린다. 채팅 기록은 공유되지 않는다. 메모와 질문은 참고 정보이며 실행 권한을 추가하지 않는다.
5. `next`를 실행한다. 새 배정은 dispatch, 이미 진행 중인 내 일은 active로 확인한다. 진행 중인 워커를 중복 실행하지 않는다. 빈 배정이면 먼저 waits, 점유된 슬롯, 담당자, 질문을 확인한다. 다른 역할의 일을 대신 가져오지 않는다.

## 프로젝트 전결

**새 계획마다 먼저 확인한다.** Codex 퍼시스턴스에서 프로젝트 본 저장소의 `sessions.mjs status`와 `sessions.mjs history`를 확인한다. 사용자가 승인한 전결이 활성화되어 있고 승인한 기획 범위의 다음 페이즈라면 동일한 로컬 권한을 다시 묻지 않고 `register`한다. 전결이 없거나 범위를 벗어나면 아래의 기존 계획 승인 절차를 쓴다. 진행 중인 작업표는 그대로 사용한다.

### 최초 한 번 승인

총괄이 승인된 GDD와 로드맵을 기준으로 아래의 studio.json과 작업 카드를 만든다. 프로젝트 기준 문서를 하나 이상 `context`에 지정한다. 단독 작업도 `roles`에 director만 지정해 같은 절차를 쓸 수 있다. 순차로 통합하려면 parallel.json에 `integration: "sequential"`을 사용한다. `local_commits: true`를 포함한 기존 병렬 실행 계약은 그대로 필요하다.

게임 저장소 밖에 studio.json과 같은 폴더에 다음과 같은 delegation.json을 둔다. 역할 이름은 기준 작업표와 일치시킨다.

```json
{
  "studio": "studio.json",
  "paths": {
    "아트": ["art/portraits/", "art/icons/"],
    "밸런스": ["data/balance.json"],
    "아이템": ["data/items/"],
    "director": ["src/hud/"]
  }
}
```

```powershell
node "$HFGS/scripts/sessions.mjs" delegation-plan $POLICY
# 사용자가 표시한 정책을 확인하고 명시적으로 전결한 뒤에만 같은 세션에서 실행
node "$HFGS/scripts/sessions.mjs" delegate $POLICY $ID
node "$HFGS/scripts/sessions.mjs" register $STUDIO
```

```bash
node "$HFGS/scripts/sessions.mjs" delegation-plan "$POLICY"
# 사용자가 표시한 정책을 확인하고 명시적으로 전결한 뒤에만 같은 세션에서 실행
node "$HFGS/scripts/sessions.mjs" delegate "$POLICY" "$ID"
node "$HFGS/scripts/sessions.mjs" register "$STUDIO"
```

- 파일 경로는 정확히 일치해야 한다. 끝에 `/`가 있는 디렉터리는 하위 경로까지 허용한다. 와일드카드와 상위 경로, 심볼릭 링크는 허용하지 않는다. 기존 카드 한 건에 대한 승인을 프로젝트 전결로 확대 해석하지 않는다.
- 사용자에게 저장소와 브랜치, 시작 커밋, 기준 문서, 역할별 경로, 검사 명령과 증거 조건, HYBRID 배정, 동시 작업 수, 통합 방식, 외부 전송 범위와 총예산을 보여 준다. 총괄 부재 중에도 검증한 작업을 로컬 커밋·통합하며 철회 전까지 유지됨을 설명한다.
- `profiles`는 기준 작업표에서 추출한 역할별 실행 조건이다. 새 카드 ID, 목표 문장과 범위 안의 파일은 달라도 된다. 승인한 검사 명령, 매핑, 검사 기준 파일 해시, 증거 유형, 위험도와 검토 조건 등이 달라지면 보류한다. 새 기획의 의미까지 자동 판별하지 않으므로 설계 변경은 별도로 승인받는다.
- 별도 클론이나 브랜치, 기준 커밋을 포함하지 않는 이력, 변경된 기준 문서, 더 큰 병렬 한도, 다른 통합 방식에는 전결이 적용되지 않는다. 푸시·PR·원격 병합, 데이터 삭제, 그림·소리 채택과 핵심 설계 변경은 포함하지 않는다.

### 다음 페이즈와 예외

1. 새 총괄은 같은 프로젝트에서 `node "$HFGS/scripts/sessions.mjs" register $STUDIO`만 실행한다. 새 작업표의 해시와 원래 전결 ID를 함께 기록한다. 완료된 전결 작업표는 이력을 보관하고 교체한다. 미완료 작업표나 기존 수동 승인 작업표를 자동으로 덮어쓰지 않는다. 역할은 새 작업표에서 다시 join한다.
2. `delegation.held`는 등록 시 보류된 카드와 사유다. 현재 상태는 jobs와 approvals로 확인한다. 독립 카드는 정상적으로 `next`로 진행한다. 모두 범위 밖이면 등록하지 않는다. 다른 기준을 적용하려면 변경 내용을 사용자에게 확인받는다.
3. 전결 범위를 넘는 개별 카드만 사용자가 예외 승인한 경우 총괄이 `authorize DIGEST TASK_ID`로 그 카드만 해제한다. 전결 자체는 확대되지 않는다. 사용자 확인·검토·검사·예산·전송 동의는 별도다. 현재 작업표의 카드 내용이나 승인된 검증본을 바꿔서는 안 된다.

### 외부 검토와 이력

M12와 독립적으로 [M18 외부 리뷰 전결](review-policy.md#프로젝트-외부-리뷰-전결)을 승인할 수 있다. M12에 수신처가 없으면 새 작업표 등록 시 M18 전결 ID를 연결한다. M12에 수신처가 있으면 양쪽 조건을 모두 충족해야 한다. M18 사용량은 review-policy.mjs status에서 본다. 두 권한 모두 없으면 외부 호출은 0회다. 교차 검토가 필요한 카드는 검토를 생략하지 않고 보류한다. 사용자가 별도 전결한 경우에만 delegation.json에 예를 들어 `"review": {"reviewer":"claude","model":"claude-opus-5-6","access":"repository","calls":6}`을 추가한다. Claude Code와 Codex는 저장소 읽기 범위인 repository, Gemini API는 승인된 검토 번들을 사용하는 bundle을 명시한다. 검토할 때 해당 리뷰어와 모델을 직접 지정한다. M18에서 허용하지 않은 이미지와 지표는 [자료 전송 승인](consult.md)을 추가로 받아야 한다. STUDIO 전문가 호출은 전결에서 제외한다.

- `history`는 승인·등록·예외·철회 이력, 카드별 상태 전환, 검증 ID, 통합 커밋, 호출 결과를 보여 준다. `reserved`는 현재 전결에서 등록한 카드에 배정한 호출 합계, `remaining`은 다음 계획에 배정할 수 있는 횟수다. 실제 호출은 각 작업의 `spent`에서 확인한다. 보관한 계획의 미사용 배정량도 자동 반환하지 않는다. 증액은 기존 별도 승인 절차를 따른다.
- 사용자가 철회를 요청하면 `node "$HFGS/scripts/sessions.mjs" revoke $ID`를 실행한다. 다음 작업부터 자동 배정·검증 기록·호출·통합이 차단된다. 이미 실행한 명령이나 제출한 외부 요청을 되돌리지는 않는다. 기존 작업트리와 증거는 보존한다.
- 철회 후 남은 작업표 자체를 사용자가 명시적으로 다시 승인한 경우에만 총괄이 `authorize DIGEST`로 그 작업표에 한해 수동 승인으로 전환한다. 미래 페이즈의 전결은 복구되지 않는다. 전결 변경은 기존 전결을 철회하고 작업표를 종료한 뒤 새 정책으로 다시 승인받는다.
- 전결과 이력은 Git 공용 디렉터리별로 HFGS_HOME의 sessions-v1에 저장한다. 같은 컴퓨터의 신뢰하는 세션들이 공유하며 OS 계정의 직접 파일 변경을 막는 보안 장치는 아니다.

## 처음 등록하는 총괄

예를 들어 “총괄로 멀티 세션을 구성해 줘. 밸런스, 아트, 아이템으로 나눠 줘”라고 하면 총괄이 승인된 기획에서 작업 카드를 만들고 [Parallel Studio](persistent.md)의 parallel.json과 그 옆의 studio.json을 게임 저장소 밖에 작성한다.

```json
{
  "milestone": "M0 첫날 플레이",
  "run": "parallel.json",
  "context": ["design/gdd.md"],
  "roles": {
    "밸런스": ["m0-economy"],
    "아트": ["m0-icons"],
    "아이템": ["m0-items"],
    "director": ["m0-main"]
  }
}
```

- 역할 이름은 글자·숫자·밑줄·하이픈 1~40자다. all은 전체 공지용이다. 총괄이 직접 구현할 일이 없으면 director 항목을 생략한다. 모든 task_id를 한 역할에만 배정한다. HFGS_HOME 내에서 프로젝트별로 고유한 작업 ID를 쓴다.
- 가격 확정처럼 다른 작업의 결과가 필요하면 카드의 after에 선행 ID를 적는다. 독립 작업은 분리한다. 겹치는 파일과 검사 기준, 전용 자원은 기존 웨이브 규칙을 따른다. scope.paths는 저장소 기준의 개별 파일이다. 공유 설정·장면과 기준 문서의 변경은 사전 준비 작업으로 분리한다.
- context는 변경 감시할 기준 문서다. 본 작업 중 수정하지 않는다. 기존 단독 실행이나 다른 캠페인은 검증·정리하고 깨끗한 로컬 브랜치에서 등록한다. 동작 중인 다른 캠페인을 자동으로 가져오지 않는다.

```powershell
node $HFGS/scripts/sessions.mjs plan $STUDIO
node $HFGS/scripts/sessions.mjs approve $STUDIO $DIGEST
```

```bash
node "$HFGS/scripts/sessions.mjs" plan "$STUDIO"
node "$HFGS/scripts/sessions.mjs" approve "$STUDIO" "$DIGEST"
```

총괄은 계획의 기준 커밋·역할·범위·예외·예산·의존성·통합 방식을 사용자에게 보여 준다. **총괄 부재 중 각 역할의 검증 후 로컬 커밋과 통합**까지 사용자가 승인한 경우에만 같은 스레드에서 해당 digest를 등록한다. 푸시 권한은 포함하지 않는다. 등록은 작업을 시작하지 않는다. 승인 이후 담당자는 총괄이 없어도 next로 진행한다. 같은 계획에 persistent.mjs approve를 별도로 호출하지 않는다.

## 작업과 질문

아래 명령은 모두 `node $HFGS/scripts/sessions.mjs` 뒤에 붙인다.

- `next`는 현재 역할의 실행 가능한 일만 시작한다. [작업 절차](task.md)에 따라 반환된 task와 repo를 쓴다. start는 이미 끝났다. 구현과 검사·리뷰·증거 수집은 해당 워크트리에서 한다. 다른 역할의 작업 파일과 본 브랜치를 직접 수정하지 않는다.
- 작업을 중지하고 검증 결과를 제출할 때 `next m0-icons`를 호출한다. 같은 역할의 완료 건은 쉼표로 묶을 수 있다. 검증·리뷰·사용자 증거와 통합 검사를 통과한 작업만 로컬에 반영된다. BLOCKED의 원인을 해결한 뒤 `retry m0-icons`로 재배정한다. 사용자 판단 대기는 hold 대신 ask로 등록한다.
- `note 아이템 "가격 실험 결과는 m0-economy에 기록함"`처럼 전달한다. all로 공지할 수 있다. 단계 전환과 작업 종료 전에는 status로 동기화한다. 사용자 결정과 남은 작업은 자신의 역할 앞으로 메모한다. 비밀이나 원본 입력은 기록하지 않는다.
- [공용 도우미에 영향이 예상되면](waves.md#공용-도우미에-영향을-주는-변경) `note director "카드 ID / 변경 내용 / 도우미 경로와 함수 / 영향받는 테스트 / 재현 여부 / 수정안"`으로 즉시 인계하고 관련 담당에게도 알린다. 총괄이 부재하면 메모를 남기고 독립 작업을 계속한다. 메모만으로 통합이 자동 차단되지는 않으므로 해결 전에는 해당 카드를 통합 대상으로 넘기지 않는다.
- `ask questions.json`의 형식은 `[{"task_id":"m0-icons","id":"palette","text":"어느 색상으로 갈까요?"}]`이다. 해당 작업을 멈추고 next로 독립 작업을 계속한다. 총괄이 질문을 모아 사용자에게 묻고 실제 답변만 `answer answers.json`에 `[{"id":"palette","text":"파랑"}]`으로 등록한다. 담당자가 next로 재개한다. 일반 답변은 사용자 증거, 애셋 pick, 학습 검토 승인을 대체하지 않는다. 각 승인 도구에서 정확한 검증본에 별도 기록한다.
- 작업표는 호출 시 동기화한다. 종료된 대화를 깨우거나 새 대화를 열지 않는다. occupied는 배정 상태이며 실제 접속 여부를 나타내지 않는다. 잠금 대기 시간이 지나면 상태를 확인하고 재시도한다.

## 인수인계와 종료

- 계획된 교체는 워커와 검사를 모두 정지한 뒤 note로 현황을 남기고 `leave`한다. 새 세션은 join과 next로 같은 워크트리와 예산을 이어받는다. 역할만 넘길 때는 기존 작업을 다시 시작하지 않는다.
- 비정상 종료 시 이전 세션과 워커가 더 이상 쓰지 않는지 확인하고 사용자가 교체를 승인한 경우에만 status의 해당 역할 handoff_id로 `takeover 아트 HANDOFF_ID`를 실행한다. director도 같다. 토큰은 담당자가 바뀌면 무효화된다. 직접적인 파일 쓰기를 OS 수준에서 차단하는 도구는 아니다.
- 계획, 역할, 기준 문서, 예산, 브랜치가 달라지면 작업을 중지한다. 변경 사항을 검토하고 기존 계획을 복구하거나 새로 승인받는다. 완료 후 또는 사용자 승인으로 중단할 때 모든 담당이 쓰기를 멈추고 필요시 leave한 다음 총괄이 `archive DIGEST`로 작업표를 보관한다. 작업 기록과 워크트리는 삭제하지 않는다.

## 검토 실패 후 같은 검증본으로 재개

Claude 응답의 `CLAUDE_USAGE_LIMIT`은 검토 판정이 아니다. `reset=12am timezone=unknown`이면 복구 시각을 현지 자정으로 추정하지 않는다. `budget_debited=true`는 Studio 호출 원장에 한 건이 남았다는 뜻이다. 서비스 과금 여부는 알 수 없다. 검토 실패를 PASS로 처리하거나 자동으로 추가 호출하지 않는다.

1. 담당자 또는 총괄이 `budget-request m0-icons 2 claude claude-opus-5-6`로 추가 검토 2회를 요청한다. 전송 승인을 받은 첨부가 있으면 뒤에 `manifest.json SHA256`을 함께 붙인다. 이 명령은 외부로 전송하지 않는다.
2. 사용자에게 반환된 원래 계획 해시, 카드, 현재 상한과 추가 횟수, 검증 ID, 변경 파일과 기준, 수신처와 모델, 첨부 개수와 목록 해시를 보여 준다. 화면 채택과 자료 전송 동의는 별도로 확인한다. 검토자는 기존 어댑터의 읽기 권한을 그대로 갖는다.
3. 사용자가 그 요청을 승인한 경우에만 총괄이 `budget-approve m0-icons REQUEST_ID`를 실행한다. 동일 ID를 재제출해도 중복 증액되지 않는다. 원래 계획, 검사와 검토 의무, 기존 호출 기록은 유지된다.
4. 차단된 경우 담당자가 `retry m0-icons`로 같은 작업트리를 이어받는다. 기존 `consult.mjs review --task` 절차에 승인한 리뷰어와 모델, 해당하면 같은 `--evidence`와 `--approve-evidence`를 명시한다. 검증본, 수신처나 첨부 범위가 바뀌면 기존 추가분을 전용하지 않는다. 계획이나 카드 자체가 바뀌면 계획 승인부터 다시 확인한다.

## 배정 차단 구분

`next`의 `blockers`는 담당 카드의 오류, `dependents`는 그 카드 때문에 대기 중인 후속 작업이다. 독립 작업은 계속 진행할 수 있다.

- `PROJECT_OWNERSHIP`이면 먼저 본 저장소의 소유권과 위치를 직접 확인한다. 신뢰할 수 없는 저장소에서 명령을 계속하지 않는다.
- `WORKTREE_OWNERSHIP`이면 본 저장소와 양방향 연결을 확인한 워커 또는 임시 통합 경로 하나만 후보로 표시된다. 소유권을 확인하고 사용자가 허용한 경우에만 해당 실행 프로세스에 Git의 `GIT_CONFIG_COUNT` 및 `GIT_CONFIG_KEY_n=safe.directory`, `GIT_CONFIG_VALUE_n=<확인한 절대경로>`를 전달한다. 기존 항목은 보존하고 한 경로마다 별도의 인덱스를 사용한다. 전역 설정과 와일드카드는 사용하지 않는다. 같은 카드에 `retry`한다.
- `WORKTREE_PROJECT_MISMATCH`이면 예외를 추가하지 않는다. 연결과 작업트리 등록을 확인한다.

## 통합 후 줄끝 변환 복구

`PUBLISH_EOL_CHANGED`는 이미 로컬 병합이 끝난 뒤 검증본과 체크아웃 파일의 줄끝만 달라진 경우다. 작업표에는 검증한 SHA-256과 커밋의 Git blob ID가 함께 남는다. 오류에 나온 카드와 경로, Git 줄끝 속성을 확인한다.

1. 다른 작업을 멈추고 해당 파일에 별도 편집이 없는지 확인한다. 원본 워커의 검증 파일을 본 저장소의 같은 상대 경로에 바이트 그대로 복사한다. 편집기로 다시 저장하면 줄끝이 또 바뀔 수 있다.
2. 해당 경로만 `git add -- <복원 경로>`로 갱신하고 `git diff --cached --exit-code`와 `git status --short`에 변경이 없음을 확인한다. 내용 차이가 있으면 중단한다.
3. 단일 작업은 `retry TASK_ID`, 일괄 통합은 인자 없는 `next`로 기존 기록을 재검사한다. 추가 커밋이나 강제 초기화는 하지 않는다. 워커 검증본, 인덱스, 커밋과 실제 파일 검사가 모두 통과해야 완료된다.

`PUBLISH_CHANGED`나 `STUDIO_BASE_CHANGED`는 문자나 바이너리 변경도 포함할 수 있다. 줄끝 복구를 자동 적용하지 않는다.

## 비정상 종료 뒤 복구

- 중단된 명령을 같은 작업표에서 다시 실행한다. 검사 슬롯, 퍼시스턴스, Studio, Dream Loop와 리뷰 예약 잠금은 로컬 소유 PID의 종료가 확인된 경우에만 회수한다. 기존 PID 전용 기록은 로컬 기록으로 취급한다. 다른 호스트, 해석할 수 없는 값, 살아 있거나 권한 때문에 확인할 수 없는 PID는 보류한다. 시간 경과만으로 잠금을 삭제하지 않는다.
- 리뷰 예약 잠금 회수는 이미 기록한 호출이나 예산을 변경하지 않는다. 세션의 역할 배정과 승인도 유지된다.
- 통합 재시도는 해당 작업표 경로의 Git 연결과 분리된 HEAD를 확인한다. 남은 통합 트리는 Git으로 별도 위치에 옮기고 `INTEGRATION_TREE_PRESERVED` 뒤에 경로를 출력한다. 보존한 파일과 커밋을 확인할 수 있으며 자동으로 재반영하지 않는다. 다른 저장소, 연결이 불명확한 경로, 브랜치에 연결된 트리, Git이 이동을 거절한 트리는 그대로 두고 중단한다.
- 스크린샷 도구가 띄운 개발 서버는 별도 프로세스가 관리한다. 캡처 명령이 종료되면 통신 연결이 끊어져 서버 트리를 종료한다. 기존 프로젝트에서는 설치한 도구 사본을 갱신해야 적용된다. 포트 번호만으로 다른 서버를 종료하지 않는다.

## 저장 공간 관리

게임의 본 저장소에서 실행한다. `$HFGS`는 스킬 설치 경로다. 사용량은 `HFGS_HOME` 전체(기본 `~/.hf-game-studio`)를 집계하며 작업트리 정리 권한은 현재 프로젝트로 한정한다. 별도 승인이 없으면 자동 정리는 꺼져 있다.

```powershell
node "$HFGS/scripts/storage.mjs" status
node "$HFGS/scripts/storage.mjs" status --duplicates
node "$HFGS/scripts/storage.mjs" clean --dry-run
```

```bash
node "$HFGS/scripts/storage.mjs" status
node "$HFGS/scripts/storage.mjs" status --duplicates
node "$HFGS/scripts/storage.mjs" clean --dry-run
```

- 위 세 명령은 파일을 변경하지 않는다. `candidates`는 실행 후보, `estimated_bytes`는 압축본 크기를 뺀 회수 예상량, `held`는 보류 항목과 사유다. 링크나 읽기 오류는 `skipped`에 표시한다. 파일 크기를 더한 값이라 실제 볼륨 할당량과 차이가 날 수 있다.
- `--duplicates`는 작업트리 밖의 PNG·CSV·TAR 중 256MiB 이하인 같은 크기의 파일을 SHA-256으로 비교한다. 같은 내용이라도 서로 다른 검증에서 각 경로를 참조할 수 있다. 중복량은 참고치이며 삭제 승인에 포함되지 않는다.
- 10GiB부터 WARN, 20GiB부터 HIGH로 표시한다. HIGH에서는 자동 실행 결과에 가장 큰 폴더 세 곳과 보류 건수도 표시한다. 용량이 커져도 보존 기간과 승인 요건은 유지한다.

### 대용량 프로젝트

게임 본 저장소에서 실행한다. `audit`는 읽기 전용이며, 파일 수와 디스크 속도에 따라 오래 걸린다. 작업 중인 원본을 수정하거나 압축본을 쓰지 않는다.

```powershell
$storage = "$HFGS/scripts/storage.mjs"
node $storage audit
node $storage workspace $taskId
```

```bash
storage="$HFGS/scripts/storage.mjs"
node "$storage" audit
node "$storage" workspace "$taskId"
```

- `estimated_bytes`와 `candidates`만 기존 승인 절차로 처리 가능하다. `legacy`는 저장소 이름과 같은 홈 하위 폴더(대소문자 무시)의 **조사 전용** 결과다. 같은 이름의 다른 프로젝트가 있을 수 있어 소유권을 가정하지 않는다. 어떤 경우에도 이 결과를 삭제 권한으로 쓰지 않는다.
- `legacy.groups`는 상위 세 경로 단위의 분류다. `potential_bytes`는 256MiB 이하 CSV·TAR의 메모리 gzip(레벨 1) 절감량과 생성 폴더의 빌드 파일·PNG에서 SHA-256이 같은 사본의 논리 크기다. 보존본 이름이 있는 경로는 제외하지만 작업 중이거나 다른 곳에서 참조하는 자료도 포함될 수 있다. 실제 정리 전에 소유권과 검증 참조를 확인한다. `skipped`, `unreadable`도 확인한다.
- `project_usage`는 같은 이름의 폴더, 해당 프로젝트의 작업트리, 작업표로 식별한 scratch, 실행별 화면 증거 및 공유 패키지의 합계다. 직전 처리 이력과의 차이와 일 환산 증가량을 함께 표시한다. `node $storage limit 30`은 예시로 경고선을 30GiB로 설정한다. 기본 20GiB 또는 일 환산 1GiB 이상 증가 시 자동 점검에서 경고한다. 상한을 초과해도 작업을 중단하거나 보호 자료를 지우지 않는다.

**새 작업 운영** 작업 시작 후 `workspace`의 env를 해당 작업의 하위 프로세스에 적용한다. 패키지 원본이나 자격 증명이 다른 경우 공유하지 않는다. 명시적인 기존 환경 설정을 우선한다.

```powershell
$paths = (node $storage workspace $taskId | ConvertFrom-Json).env
# 이 작업 전용 셸에서만 사용한다
$env:NUGET_PACKAGES = $paths.NUGET_PACKAGES
if (-not $env:HFGS_CAPTURE_ROOT) { $env:HFGS_CAPTURE_ROOT = $paths.HFGS_CAPTURE_ROOT }
dotnet build --artifacts-path $paths.HFGS_BUILD_DIR
node $storage store $taskId simulation $csv
node $storage store $taskId capture $png
```

```bash
paths="$(node "$storage" workspace "$taskId")" || exit 1
read_path() { node -e 'const env = JSON.parse(process.argv[1]).env; if (!env[process.argv[2]]) process.exit(1); process.stdout.write(env[process.argv[2]])' "$paths" "$1"; }
# 이 작업 전용 셸에서만 사용한다
NUGET_PACKAGES="$(read_path NUGET_PACKAGES)" || exit 1
HFGS_CAPTURE_ROOT="${HFGS_CAPTURE_ROOT:-$(read_path HFGS_CAPTURE_ROOT)}" || exit 1
export NUGET_PACKAGES HFGS_CAPTURE_ROOT
buildDir="$(read_path HFGS_BUILD_DIR)" || exit 1
dotnet build --artifacts-path "$buildDir"
node "$storage" store "$taskId" simulation "$csv"
node "$storage" store "$taskId" capture "$png"
```

- Git 공통 디렉터리별 NuGet 캐시를 공유한다. 빌드 출력은 작업 ID와 시작 시점별로 격리한다. 승인본과 배포본, 검사에 필요한 기준 데이터는 빌드 폴더에 두지 않는다.
- 재생성 가능한 CSV와 캡처만 `store`에 전달한다. 반환된 `name`은 스튜디오 홈 상대 경로다. 원본은 변경하지 않는다. 임시 입력을 별도 영구 보관소에 반복 복사하지 않는다. CSV는 즉시 압축하고 해제 후 원본 해시를 확인하며 물리적 행 수를 반환한다. PNG는 작업 내 동일 바이트에 같은 경로를 반환한다. 출처가 필요한 승인·검증 화면은 별도 원래 경로로 보존한다.
- 빌드 자동 정리는 `enable <policy> --include-builds`로 별도 승인받은 이후 시작한 작업에만 적용한다. 기존 `--include-landed`도 유지하려면 두 옵션을 함께 명시한다. 완료 보관본, 검증 ID, 통합 이력 및 참조 검사를 통과하고 최소 3일이 지난 전용 출력 파일만 대상으로 한다. 미완료·단독 작업, 공유 패키지, 임의 프로젝트 폴더와 기록 파일은 삭제하지 않는다. 기존 작업트리 정리 기간은 7일이다.

- `workspace`가 반환하는 `scratch`는 홈 기준 상대 경로다. 같은 작업 ID가 다른 프로젝트에도 있으면 분리된 기록의 중간물은 `scratch-v1/<task_id>/projects/<Git 프로젝트 키>/`에 둔다. 기존 파일은 이동하지 않는다.
- 검수할 화면은 `HFGS_CAPTURE_ROOT` 아래 프로젝트·실행별 보존 경로를 사용한다. 이 변수에는 `workspace`가 출력한 값을 쓴다. 웹은 screenshots, Godot 실화면 검사는 captures, 플레이테스트는 playtest 아래에 저장한다. `HFGS_SCREENSHOT_DIR`와 `--shots`를 명시하면 각각의 설정을 우선한다. Godot 자식 프로세스의 `HFGS_CAPTURE_DIR`는 이번 실행의 개별 출력 폴더다. 보존 경로의 화면은 자동 정리하지 않는다.
- `status --duplicates`의 `duplicate_bytes_by_type`은 전체 홈에서 바이트가 같은 파일을 집계한다. 수동 정리의 `estimated_bytes`는 실제 후보만 집계한다. 압축률이 다른 CSV도 해제한 내용이 같으면 수동 정리 후보가 될 수 있다. 원본 해시로 이름을 붙인 압축본을 우선 남긴다. 손상·변조된 압축본과 단일본은 보류한다. 기존 자동 정리 정책으로 압축본을 삭제하지 않는다.

### 기존 파일을 정리할 때

대상과 예상 용량을 사용자에게 보여 준 뒤 **그 목록을 승인받았을 때만** `node "$HFGS/scripts/storage.mjs" clean --apply <digest>`를 실행한다. 미리보기의 `digest`를 사용한다. 목록이 바뀌면 새로 확인한다. 적용 직전 재검사가 실패한 항목은 보류한다. 일부 실패 시 `PARTIAL`과 실패 사유를 출력하며 이미 처리된 항목은 자동으로 되돌리지 않는다.

### 새 작업의 자동 정리

사용자가 아래 범위를 한 번 승인하면 `status`의 `policy` 값으로 `node "$HFGS/scripts/storage.mjs" enable <policy>`를 실행한다. 정책은 현재 본 저장소 경로와 스튜디오 홈, 보존 규칙에 묶인다. 승인 이전부터 진행한 작업은 수동 확인 대상으로 남는다.

- 작업 시작, 작업표 등록·참여, 퍼시스턴스 승인·진행 시 CLI가 하루 한 번 확인한다. 작업표 보관과 퍼시스턴스 완료 시 추가 점검한다. 백그라운드 서비스 없이 CLI를 실행할 때 동작한다.
- `auto`로 주기 점검을 호출할 수 있다. `history`는 해당 프로젝트의 승인·처리·실패·철회 이력을 보여 주고 `disable`은 자동 정리를 중지한다. 홈의 정리 잠금과 프로젝트 세션 잠금을 사용한다.
- 기본은 변경이 없는 작업트리만 자동 정리한다. 담당자의 변경이 작업트리에 그대로 남는 병렬 통합 방식은 **통합본과 일치하는 변경까지 정리하는 권한**을 별도로 승인받고 `enable <policy> --include-landed`를 실행한다. 이 권한을 바꾸면 새로 시작한 작업부터 적용한다. 수동으로 적용할 때에도 `dirty: true`인 후보는 Git 강제 제거가 필요하다는 점을 알린다.

### 보존 기준

| 자료 | 최소 기간 | 동작 |
| --- | --- | --- |
| 임시 파일 | 24시간 | 전용 임시 파일만 삭제 |
| 재생성 가능한 캐시 | 3일 | 전용 캐시 및 형식·해시가 유효한 의미 검색 벡터만 삭제 |
| 통합 작업트리 | 7일 | 전체 완료된 세션의 보관본과 통합 커밋이 확인된 경우만 Git으로 제거 |
| 시뮬레이션 CSV | 14일 | gzip으로 압축하고 압축 해제한 해시가 일치할 때만 원본 제거 |
| 압축 시뮬레이션 CSV | 14일 | 수동 정리에서 같은 작업의 동일 내용 압축본 한 개 이상 유지 |
| 중간 캡처 PNG | 14일 | 동일 작업 내에서 내용이 같은 사본을 한 장 남김 |
| 중간 백업 TAR | 30일 | CSV와 같은 방식으로 압축 |

프로젝트가 재생성 가능한 중간물로 분류한 파일만 `workspace`의 `scratch` 아래 `temp/*.tmp`, `cache/*.cache`, `simulation/*.csv`, `simulation/*.csv.gz`, `capture/*.png`, `backup/*.tar`에 둔다. 하위 폴더와 256MiB 초과 파일은 제외한다. 실제 승인본·검증 자료는 여기에 넣지 않는다. 임의의 프로젝트 폴더나 기존 `tmp` 전체에 규칙을 적용하지 않는다. 공용 벡터 캐시는 다른 프로젝트에서도 재생성될 수 있다.

세션 보관 시각, 통합 시각, 작업 기록 및 대상의 마지막 수정 중 가장 늦은 시각부터 계산한다. 진행 중인 작업표, 보류·중단 작업, 증거 파일 연결, 승인·검토·검증 기록, 호출 예산, 학습 자료, 출처가 불분명한 파일은 보호한다. Git의 소유권 확인 실패, 무시 파일, 스테이징, 별도 커밋이나 검증 후 변경도 정리를 막는다. 보류됐다는 이유로 `--discard`나 전역 Git 예외를 쓰지 않는다.

## 등록 전 카드 검사

등록 전에는 실행 권한이 있는 독립 카드에 `preflight --all`을 기본으로 사용한다. 의존 카드의 WAITING과 검사 실패 BLOCKED를 나눠 보고한다.

```text
node "$HFGS/scripts/sessions.mjs" preflight PLAN.json --all
node "$HFGS/scripts/board.mjs" preflight BOARD.json --all
```

각각 기존 plan 명령과 같은 입력 파일과 호스트 조건을 사용한다. sessions는 Codex 퍼시스턴스 전용이다. 옵션 없이 호출하면 계획과 역할·범위만 확인하며 PLANNED는 실제 검사 통과를 뜻하지 않는다. sessions는 활성 로컬 전결이 있으면 등록 때와 같은 범위와 예산 규칙을 대조한다. 이 명령은 작업표를 승인하거나 역할을 점유하지 않는다.

`--all`은 실행 권한이 있는 검사에만 쓴다. 현재 커밋의 일회용 Git 복제본을 카드마다 만들고 별도 프로필과 Studio 홈으로 정적·수용 기준선을 실행한다. 임시 복제본에 실제 게임의 저장 파일이나 외부 전송 인증 정보를 복사하지 않는다. 임의 스크립트의 시스템 접근을 차단하는 보안 샌드박스는 아니다. 추적되지 않은 의존성은 자동으로 가져오지 않는다. godot-dotnet 대상은 로컬 NuGet 패키지 캐시를 오프라인 소스로 복원한다.

Git LFS 파일은 현재 작업트리 원본과 Git 공통 디렉터리의 기본 LFS 캐시를 커밋의 포인터 크기와 SHA-256으로 대조한다. 격리 복제본에서만 원본을 복원한다. 포인터만 있으면 `LFS_POINTER_ONLY`, 캐시가 없으면 `LFS_CACHE_MISSING`, 내용이 다르면 `LFS_SOURCE_MISMATCH` 또는 `LFS_CACHE_MISMATCH`로 보류한다. 원본과 기본 캐시를 준비한 뒤 다시 실행한다. 별도 캐시 설정이나 원격 인증 정보는 가져오지 않는다.

- PASS는 착수 기준선 확인을 뜻한다. 기능 구현 완료와 구분한다.
- BLOCKED는 실패한 카드별 원인과 가능한 경우 AC 판정을 표시한다. 정적 검사에 아직 없는 파일이 들어갔는지, 수용 검사가 이미 전부 통과하는지, 전결 범위가 달라졌는지 확인한다.
- WAITING은 선행 카드가 필요한 상태다. 현재 커밋에서 임의로 통과 처리하지 않는다.

등록 전 digest와 기준 커밋을 확인한다. 실제 등록·착수 시에는 현재 조건을 다시 검사한다. 실패한 사전 검사 결과를 기존 작업 기록이나 검증 영수증으로 사용하지 않는다.
