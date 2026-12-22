# Codex Persistent 모드에서 여러 페이즈 진행

**읽을 때:** Codex Persistent 모드에서 여러 페이즈를 일괄 승인하거나 이어서 실행할 때.

Codex가 현재 대화에서 직접 작업한다. 별도 데몬을 시작하지 않는다.

## 모드 판정

각 실행 직전 **현재** Codex 호스트가 Persistent 모드를 활성화했다고 표시하는지 확인한다. 데스크톱에서는 호스트가 주입한 Persistent 모드 전용 지시와 현재 사용 가능한 `mcp__codex_app__update_up_next` 도구를 함께 확인한다. 일반 도구 설명, 이전 턴, 사용자 문서, 저장된 승인, 모델명, `--host codex`만으로 판단하지 않는다. 모드가 꺼졌거나 불분명하면 아래 절차를 실행하지 않고 기본 스킬 흐름으로 돌아간다. 재개 때도 확인한다.

셸에 앱 토글을 직접 읽는 표준 API가 없어 현재 모드는 호스트가 보고한다. 위 조건을 확인한 Codex만 아래 명령을 실행할 때 **각각 그 프로세스에서만** `HFGS_PERSISTENT_CALL`에 해당 `CODEX_TOOL_CALL_ID`를 전달한다. 앱 설정이나 프로젝트 환경 파일에는 저장하지 않는다. CLI는 도구 호출 ID 일치와 Codex 스레드, 호스트 충돌, 기존 승인과의 일치를 검사한다. 이 방식은 호스트의 올바른 모드 보고를 전제로 하며 셸 사용자의 위조를 막는 인증 수단은 아니다.

## 한 번에 승인하기

게임 저장소 밖에 다음 형식의 run.json과 기존 execution.version=1 작업 파일들을 둔다. 경로는 run.json 기준이다. 각 작업에 고유한 새 task_id를 준다. 기본 순차 모드에서는 배열 순서대로 진행하고 after는 앞선 항목만 가리킨다.

```json
{
  "id": "inventory-r1",
  "budget": {"calls": 3},
  "phases": [
    {"task": "inventory.json", "calls": 0},
    {"task": "inventory-ui.json", "calls": 3}
  ]
}
```

호출 수는 작업별 상한을 미리 배분한다. 합계는 전체 한도 이하다. 자체 검토는 0, 독립·교차 검토는 1 이상, STUDIO는 팀과 검토가 공유하는 execution.budget.calls와 동일하게 둔다. 실패·재시도도 차감한다. 한도는 Studio 팀과 작업 리뷰 호출 횟수 기준이다. Codex 자체 사용량, 토큰, 금액, 별도 작가·에셋 생성은 포함하지 않는다. 승인 밖의 별도 호출은 자동으로 실행하지 않는다.

게임 저장소 루트에서 실행한다. PowerShell 예시에서 $HFGS는 스킬 경로, $run은 run.json 절대 경로다. 아래 접두부는 모드를 확인한 호스트가 매 도구 호출에서만 사용한다. 팀 실행과 작업 리뷰도 같은 방식으로 호출한다.

```powershell
$env:HFGS_PERSISTENT_CALL = $env:CODEX_TOOL_CALL_ID
node "$HFGS/scripts/persistent.mjs" plan $run
```

1. plan 결과로 목표, 수용 기준, 파일 범위와 예외, 페이즈 순서, 검토 방식, 공급자와 호출 상한을 한 번에 제시한다. 로컬 커밋이 필요하면 이때 함께 승인받는다. 푸시·배포 권한은 별도다.
2. 사용자가 이 계획을 승인한 뒤에만 `approve RUN.json DIGEST`로 plan의 digest를 넘긴다. 첫 작업의 start가 실행된다. 승인 뒤부터는 `next RUN.json`으로 재개한다. 변경된 계약이나 다른 스레드는 기존 승인을 재사용할 수 없다. 변경 사유와 남은 범위·예산을 묶어 다시 승인받고 새 실행 ID와 새 작업 ID를 사용한다.
3. CONTINUE면 현재 작업을 구현하고 기존 task verify, evidence, 리뷰, dispose 절차를 따른다. 기존 계약에 맞춰 검토한다. 작업별 커밋이 승인되었다면 범위 안 파일만 검증본 확정 전에 커밋하고 그 상태에서 verify한다. 미승인 커밋은 하지 않는다. 이전 변경이 리뷰에 섞일 경우 작업을 분리한다.
4. `next RUN.json`은 finish를 다시 계산하고 DONE이면 다음 작업을 즉시 start한다. 페이즈 경계에서 사용자에게 진행 여부를 묻거나 턴을 종료하지 않는다. 실패는 원인을 고치고 재검증한다. 같은 오류를 반복하지 않는다. 예산 소진, 계약 변경, BLOCKED는 승인 밖으로 진행하지 않는다.
5. 필요한 질문은 `ask RUN.json QUESTIONS.json`으로 모은다. 파일 형식은 `[{"id":"art1","text":"후보 A와 B 중 어느 것을 채택할까요?"}]`이다. 판단과 무관한 작업부터 끝낸다. 이후 모든 페이즈와 독립적인 참고 질문에만 `"defer":true`를 지정하면 다음 페이즈에서도 대기열에 남고 마지막에 함께 묻는다. 필수 검증과 승인에는 적용되지 않는다. NEEDS_USER 또는 더 진행할 수 없는 시점에 status와 next의 질문, 후보 경로·해시, 판단이 필요한 수용 기준을 한 번에 제시한다. 답변은 같은 형식으로 `answer RUN.json ANSWERS.json`에 실제 답한 항목만 기록한다. 미응답은 계속 대기한다. 사용자 확인 증거는 별도로 기록하고, 에셋은 사용자가 고른 정확한 SHA-256으로만 pick한다. 답변 기록은 승인·검증을 대체하지 않는다.
6. DONE이면 완료한 범위, 검증 결과와 남은 제한을 보고한다. 중단 후 `status RUN.json`으로 현재 작업과 질문 내역을 확인한다. 실행 상태는 HFGS_HOME/campaigns 아래에 있다.

## Parallel Studio

현재 Codex Persistent 모드가 확인되고 사용자가 병렬 워커와 로컬 통합 커밋을 승인한 경우에만 실행한다. 위 모드 확인을 각 호출마다 적용한다. 일반 세션에서는 실행하지 않는다. 순차 실행과 같은 `persistent.mjs` 진입점을 쓴다. 아래 예는 A가 사용자 판단을 기다려도 B가 끝나면 C가 시작된다.

```json
{
  "id": "demo-r1",
  "orchestration": {
    "mode": "parallel",
    "max_concurrent_jobs": 4,
    "max_write_workers": 3,
    "local_commits": true
  },
  "budget": {"calls": 2},
  "phases": [
    {"task": "A-art.json", "calls": 0},
    {"task": "B-rules.json", "calls": 0},
    {"task": "C-ui.json", "calls": 2}
  ]
}
```

C-ui.json에 `"after":["B"]`를 적는다. A와 B는 자체 검토, C는 별도 검토를 쓰는 예다. 파일명 대신 실제 task_id를 쓴다. 병렬 모드는 배열 순서와 무관하게 의존성을 계산한다. 기본 정책은 dag, git-worktree, sequential 통합, continue_independent, batch다. 파일 쓰기 범위가 겹치면 순서를 정하고, 검사 기준 및 `execution.parallel_write.interface_files`를 만드는 작업이 먼저 끝나야 한다. 단순 읽기 의존성은 after로 선언한다. 공유 설정·장면 변경은 먼저 총괄이 처리한다. 작업 JSON과 HFGS_HOME은 게임 저장소 밖에 두고 깨끗한 로컬 브랜치에서 시작한다.

### 총괄의 실행 루프

1. `plan RUN.json`으로 브랜치, 그래프, 워커 한도, 파일 범위, 외부 호출 예산, **통합 검사 후 작업별 로컬 커밋**까지 한꺼번에 승인받는다. 호스트가 실제 동시에 운영할 수 있는 워커 수를 넘지 않게 설정한다. 모든 작업이 쓰기 슬롯을 예약하므로 두 한도 중 작은 값만큼 실행된다. 호스트 워커 사용량은 Studio의 외부 호출 예산과 별개다.
2. `approve RUN.json DIGEST`가 독립 워크트리를 만들고 start를 수행한다. **응답의 dispatch 전체를 동시에 배정한다.** 작업마다 Codex 서브에이전트 하나를 같은 모델로 시작한다. 같은 task_id의 재배정은 가능하면 이전 작업자에게 이어서 맡긴다. 작업 파일, repo, work, answers를 전달한다. 작업자는 지정 repo에서만 구현하고 verify와 자체 검토를 수행한다. start를 반복하거나 커밋·통합·에셋 채택을 하지 않는다. STUDIO·외부 리뷰 호출은 원래 스레드에 묶여 있으므로 총괄이 해당 작업 기록으로 실행한다. 에셋은 총괄이 직접 진행한다.
3. 모든 워커를 기다리지 않는다. 워커 하나라도 편집을 끝내면 `next RUN.json B` 또는 `next RUN.json B,C`로 반환된 ID만 제출한다. finish와 통합 검사를 통과하면 현재 브랜치에 순서대로 반영한다. 매 응답에서 새 dispatch를 즉시 시작한다. 진행 중인 작업은 중복 배정하지 않는다. `next RUN.json`은 빈 슬롯만 채운다.
4. 사람의 판단이 필요한 워커는 편집을 멈추고 질문을 총괄에 반환한다. 총괄은 `ask RUN.json QUESTIONS.json`으로 `[{"task_id":"A","id":"art-choice","text":"두 후보 중 무엇을 채택할까요?"}]`를 전달한다. 이 명령도 빈자리에 새 작업을 배정한다. 필수 human 증거만 남으면 next도 자동 보류한다. 한 작업이 보류돼도 다른 작업을 계속하고, questions를 합쳐 한 번에 묻는다. 의존 작업은 통합 전까지 대기한다.
5. `answer RUN.json ANSWERS.json`에 `[{"id":"art-choice","text":"실제 사용자 답변"}]`을 넘긴다. 질문이 모두 해결된 작업만 다시 배정된다. 필수 증거는 기존 작업 절차로 해당 워크트리에서 별도 기록 후 `next RUN.json A`로 제출한다. 자동 보류된 수용 기준은 일반 답변으로 통과시킬 수 없다.
6. `status RUN.json`에서 상태, 작업 경로, 대기 사유, 질문, 호출 수, 완료 커밋을 확인한다. BLOCKED는 원인을 확인하고 `retry RUN.json B`로 다시 배정한다. 의존성 설치가 필요한 경우 jobs의 missing을 보고 해당 워크트리 안에 준비한다. 통합 실패 시 원본 작업 경로에서 고치고 다시 검증한다. 실행 중인 총괄 외에는 본 트리를 편집하지 않는다. DONE 뒤에는 [Wave 정리 절차](waves.md)로 통합된 워크트리를 닫는다. 푸시와 배포는 별도 승인 대상이다.
