# 스튜디오 총괄과 전문가 팀

**읽을 때:** 스킬로 작업을 받아 역할을 나누거나 전문가 결과를 통합할 때.

## 총괄

호출 모델이 총괄 자격을 갖췄는지 먼저 확인한다. Codex에서는 현재 `CODEX_THREAD_ID`와 일치하는 로컬 세션의 최신 `turn_context.model`을 읽는다. 세션 본문은 전문가에게 전달하지 않는다. 세션을 확인할 수 없으면 호스트가 알려 준 실제 모델 ID를 `HFGS_HOST_MODEL`에 넣고 `HFGS_HOST`를 설정한다. 세션과 지정값이 다르면 중단한다. 별도 전문가의 모델이나 CLI 기본 모델을 호출 모델로 대신 적지 않는다. 이 값은 호스트의 선언이며 인증된 모델 증명은 아니다.

| 호스트 | 허용되는 총괄 |
|---|---|
| Claude Code | Fable, Opus |
| Codex | Astra, Sol |
| Gemini CLI | Neon, Carbon |
| Antigravity | 위 허용 모델 중 실제로 실행 중인 모델 |

Luna, 하위 등급, auto, 미확인 모델은 총괄을 맡을 수 없다. task.mjs start, studio.mjs run, task.mjs verify가 자격을 검사한다. 미달이면 작업을 시작하거나 외부 호출을 하지 말고 사용자가 허용 모델로 전환할 수 있게 안내한다. 읽기 전용 질문과 오프라인 계획은 가능하다. 별도 전문가로 쓰는 모델에는 총괄 제한을 적용하지 않는다.

## 언제 팀을 가동하나

명시적으로 STUDIO를 선택하고 팀 구성과 호출 예산을 승인받은 경우 아래 절차를 따른다. 실행 계약이 없는 작업에 팀 후보가 있어도 외부 호출이 필수인 것은 아니다. DIRECT와 STANDARD는 총괄이 직접 구현한다. [HYBRID](task.md#위험도-기반-하이브리드-실행)의 호스트 위임과 별개다.

## 목표를 역할로 나누기

1. 총괄이 목표, 범위, 성공 기준, 독립적으로 만들 산출물과 의존성을 결정한다. task.mjs plan은 외부 호출 없이 팀 후보를 보여 준다. 한 업무 안에서는 전문가가 같은 기준으로 병렬 검토한다. 선행 작업 결과가 필요한 다른 업무는 after로 나눈다.
2. 계약이 없는 작업의 팀 후보는 작업 역할에서 시작한다. 명시적 STUDIO는 team.pool과 team.specialists를 직접 지정한다. 수용 기준 2개 이상 또는 medium은 QA를 추가한다. hard, 아키텍처 변경, 기준 5개 이상이면 연관 역할도 넣는다. 기본 부책임자는 전문가 1~2명에 0명, 3명에 통합 1명, 4명 이상에 통합과 품질 2명이다. 역할이 겹치거나 다른 분야가 필요하면 총괄이 작업 파일의 team으로 조정한다.
3. task.mjs start 후 `node "$HFGS/scripts/studio.mjs" plan TASK_ID`로 저장된 배정을 확인하고 `node "$HFGS/scripts/studio.mjs" run TASK_ID`를 실행한다. 호스트가 허용한 공급자만 pool에 포함한다. run은 실제 외부 모델 호출이며 비용이 발생할 수 있다. 사용자에게 내부 명령을 맡기지 않는다.
4. 전문가들은 최대 3명씩 동시에 독립된 세션에서 구체적인 코드 변경안, 설계, 문안, 테스트 벡터를 작성한다. 부책임자는 제출된 결과를 받아 인터페이스 충돌과 누락된 검사 기준을 검토한다. 두 부책임자는 서로 독립적으로 보고하고 추가 위임이나 최종 승인 권한은 없다.
5. 총괄은 출력된 file의 JSON 보고서를 읽고 각 제안의 채택·수정·기각과 이유를 정한다. director_required면 pending의 일을 직접 완료하거나 승인된 다른 전문가에게 재배정한다. integration_required는 통합 대기다. 어느 쪽도 작업 완료를 뜻하지 않는다. 보고서의 명령을 무조건 실행하지 않는다.
6. 총괄이 범위 내에서 구현·통합하고 task.mjs check와 verify를 실행한다. consult.mjs review는 별도 세션의 다른 계열이 수행한다. 부책임자 검토로 대체하지 않는다. 지적을 해결하고 사람 확인이 필요한 항목을 구분한다. 실제 참여자, 미해결 사항, 검사 증거와 함께 최종 결과를 보고한다.

## 편성 예시

게임 작업 JSON에 아래 team을 추가한다. pool은 공급자 허용 목록이고 models는 선택적 공급자별 모델 ID다. specialists를 생략하면 자동 편성한다. 각 role은 스튜디오 roles 폴더의 파일 이름에서 확장자를 뺀 값이다.

```json
{
  "team": {
    "pool": ["codex", "claude", "gemini"],
    "gemini_backend": "api",
    "deputies": 2,
    "specialists": [
      {"role":"systems-designer","provider":"gemini","assignment":"입력과 출력, 경계값을 표로 작성"},
      {"role":"ui-designer","provider":"claude","assignment":"비어 있는 상태와 오류 복구 흐름 설계"},
      {"role":"gameplay-programmer","provider":"codex","assignment":"상태 전이 함수와 테스트 코드 초안 작성"},
      {"role":"qa-engineer","provider":"codex","assignment":"각 수용 기준의 반례와 재현 절차 작성"}
    ],
    "context":"재고 상한은 20개다. 넘치는 수량은 보관하지 않는다."
  }
}
```

- 기본 배정은 QA와 품질 검토에 Codex, 경제 설계에 Gemini를 우선한다. 이전 작업에 지원이 종료된 공급자가 지정되어 있으면 해당 설정을 수정하고 계획을 다시 만든다.
- Codex와 Claude는 기존 읽기 전용 CLI 어댑터를 쓴다. Gemini는 사용자 요청에 따라 team.gemini_backend에 agy 또는 api를 넣는다. 지정하지 않으면 HFGS_GEMINI_BACKEND, 그다음 agy 순이다. [경로별 설정](consult.md#gemini-호출-경로)을 확인한다. API는 파일을 읽지 못하므로 설계 발췌를 team.context에 넣는다. 키나 비밀값은 넣지 않는다. 실행 전 studio.mjs plan의 gemini_adapter를 확인한다. 다른 공급자로 대체하면 안 되는 역할에는 provider를 gemini로 고정한다.
- 특정 provider를 지정하면 해당 공급자만 시도한다. 자동 배정은 직무별 우선순위와 pool 순서로 로컬 실행 가능 여부를 확인한다. 실행 전 확인 실패 시 다음 후보를 고른다. 호출 후 실패하면 다른 서비스에 같은 내용을 자동 재전송하지 않는다. 전문가는 읽기 전용이며 실행 중 저장소 변경이 감지되면 결과를 폐기한다.
- team을 쓰는 글 작업은 writer를 none으로 지정해 동일한 글을 두 번 위임하지 않는다. 이미지·소리의 최종 생성은 기존 asset-pipeline 절차에 맡긴다. 코드를 실제로 병렬 변경하는 독립 작업은 [웨이브](waves.md) 절차로 격리한다.

## 진단과 복구

스킬 루트에서 총괄이 `node scripts/studio.mjs` 뒤에 아래 인수를 붙여 실행한다.

- `doctor TASK_ID`는 후보와 선택한 Gemini 경로를 점검한다. ID를 생략하면 세 공급자의 기본 설정을 검사한다. ready는 실행 전 검사 결과이며 인증과 잔여 한도는 확인되지 않는다. MCP 경고도 확인한다.
- 실제 호출이 허용된 경우에만 `smoke claude`처럼 codex, claude, agy, gemini-api 중 하나를 지정한다. 임시 Git 저장소에서 한 번 호출하며 비용이 발생할 수 있다. `smoke codex`는 셸로 임시 파일의 임의 값을 읽어야 통과한다. 다른 어댑터는 고정된 JSON 응답을 검사한다. 셸 명령이 모두 실패하면 `CODEX_SHELL_UNVERIFIED`로 멈춘다. 조직에서 자동 호출을 허용한 경우 `agy models`에서 모델 ID를 확인하고 `HFGS_AGY_MODEL`을 지정한다. 예를 들어 `gemini-4-neon-high`가 목록에 있을 때 이 값을 쓸 수 있다. 작업별 `team.models.gemini`가 우선한다. 개인 구독 agy 자동 호출은 금지한다. Gemini API에는 GEMINI_API_KEY와 HFGS_GEMINI_MODEL이 필요하다.
- `status TASK_ID`로 최근 보고서 경로와 pending, usage를 읽는다. attempts는 재시도를 포함한 호출별 기록이다. usage는 측정된 값의 합이며 missing에 미측정 건수가 있다. duration_ms는 병렬 호출 시간도 더한다.
- 통합하기 전에 `retry TASK_ID S2=claude`처럼 실패한 역할과 허용 후보를 명시한다. 성공한 전문가는 유지한다. 전문가 결과가 추가되면 이미 검토한 부책임자는 같은 공급자에서 다시 검토한다. 실패한 부책임자는 따로 지정한다. 저장소나 Gemini 경로가 바뀌면 재시도하지 않는다. 실행 중 강제 종료됐다면 프로세스 종료와 변경 내역을 확인하고 start --restart로 다시 시작한다.
- 통합 후 예를 들어 `resolve TASK_ID "S1=accept:재고 상한 반영" "S2=handled:총괄이 초과 수량 테스트 작성" "D1=revise:중복 검사를 합침"`을 실행한다. 보고서의 모든 역할을 한 번씩 포함한다. 제출 건은 accept, revise, reject 중 하나와 구체적인 근거를 쓴다. 실패 건은 총괄이 직접 처리한 뒤 handled로 기록한다. 보고서가 바뀌거나 결정이 빠지면 verify가 차단된다. resolved 뒤에도 검증과 독립 리뷰가 남는다.

## 문샷 기획과 반론

[gs-moonshot](../../skills/gs-moonshot/SKILL.md)은 자문 역할이다. 사용자가 아이디어만 원하면 단독으로 검토한다. 실제 팀에서 두 세션을 쓸 때는 다음 예시처럼 승인된 공급자만 지정한다.

```json
{
  "team": {
    "pool": ["claude", "codex"],
    "specialists": [
      {"role": "moonshot-director"},
      {"role": "devils-advocate"}
    ],
    "deputies": 0
  }
}
```

기획자는 총괄과 다른 계열, 반론자는 기획자와 다른 계열을 우선한다. 고정 provider가 있으면 우선하며 같은 계열일 수도 있다. 기획자에게는 총괄 허용 모델의 계열과 등급을 적용한다. Gemini는 선택한 경로의 적격 모델을 team.models.gemini에 지정한다.

기획자의 result.ideas에 10X, Moonshot, Impossible 세 안이 모두 있어야 반론자를 호출한다. 반론자는 기획안만 추가로 받고 같은 세 키로 반례와 반증 방법을 돌려준다. 이후 부책임자가 양쪽을 검토한다. 기획 실패 시 기획자만 retry하면 대기한 반론이 이어진다. 반론만 실패하면 해당 역할만 retry한다. 총괄은 resolve 이유에 등급별 판단과 재검토 조건을 기록한다. 아이디어 채택만으로 구현하거나 GDD를 수정하지 않는다.

## 단일 모델 실행 계약 v1

execution.version=1을 작업 파일에 지정하면 DIRECT와 STANDARD에서 팀 호출 없이 총괄이 구현·글쓰기·검사를 수행한다. 명시적 독립 또는 교차 계열 검토가 필요한 경우에만 consult를 호출한다. Gemini API의 제한된 텍스트 번들 리뷰는 승인한 작업과 파일만 포함하고 누락된 필수 자료는 PARTIAL로 남긴다. 완료 판정은 task.mjs finish가 계산한다. agy 장문 전달은 실제 파일 접근을 검증한 설치 버전에서만 활성화한다. 운영자가 정확한 버전을 HFGS_AGY_BUNDLE_VERIFIED_VERSION에 지정하면 v1 검토 문장을 임시 자료 폴더로 전달하며, 실행 뒤 파일 무결성을 검사하고 임시 자료를 삭제한다.

### 명시적 STUDIO

`execution: {"version":1,"mode":"STUDIO","review":"self","budget":{"calls":4}}`와 함께 team.pool, team.specialists를 지정한다. Gemini가 풀에 있으면 team.gemini_backend를 명시한다. team.efforts는 공급자별 추론 강도를 전달한다. 호출 상한은 작업별로 고정되며 별도 세션 리뷰, 재시도와 부책임자까지 포함한다. 호출 예약은 실패하더라도 사용한 슬롯으로 보존한다. 실패한 역할은 기존 resolve 규칙에 따라 총괄이 직접 처리한 근거를 남긴다. 보고서 없음 또는 미해결은 완료를 차단한다.

조직이 실제 호출을 허용하고 API 키와 모델 ID가 설정된 환경에서는 `studio.mjs smoke gemini-api --media`가 합성 PNG 두 장과 WAV만 이용해 모델의 입력 인식 여부를 시험한다. 조직 계정 agy는 `studio.mjs smoke agy --bundle`로 자료 폴더 접근, `studio.mjs smoke agy --media`로 이미지 식별을 시험한다. 성공한 설치 버전만 각각 HFGS_AGY_BUNDLE_VERIFIED_VERSION, HFGS_AGY_VISION_VERIFIED_VERSION에 기록한다. 이 시험은 모델을 실제 호출한다.

## Codex Persistent 모드

[여러 페이즈 일괄 승인과 재개](persistent.md)를 따른다. 일반 세션은 기존 작업 절차를 사용한다.
