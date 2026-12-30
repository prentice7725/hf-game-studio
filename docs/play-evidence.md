# 플레이 검증 결과 보고

한 빌드의 한 구간을 대상으로 실행 기록을 모은다. 예를 들어 ACT 1의 세 경로를 시뮬레이션하고 사전 구성한 장면 144개를 대조했다면 E2와 E3에 적는다. 전체 입력 재생과 사용자 플레이를 실행하지 않았다면 E4와 E5는 PENDING으로 남는다. 주요 경로의 E4와 E5는 각각 추적한다. 여러 분기 각각의 완주를 확인할 때는 분기별로 scope를 나눈다.

## 실행 기록

각 실행을 별도 JSON으로 기록한다. 모든 기록에 `build`(빌드 해시 등 고정 식별자), `scope`(검수 구간), `kind`, `status`(pass, fail, unknown)가 필요하다. 숫자와 관찰은 실제 로그에서 확인한 값만 쓴다.

| 등급 | kind | 통과 기록에 필요한 값 |
|---|---|---|
| E1 단위 검사 | unit | 실행 건수 executed가 양의 정수 |
| E2 시뮬레이션·서비스 통합 | simulation, integration | 실행 건수 executed가 양의 정수 |
| E3 장면·사전 구성 상태 | scene, preset | 장면 scene과 관찰 observed |
| E4 실제 게임 입력 자동 완주 | input_replay | 아래 완주 조건과 channel이 game_input, input_count가 양의 정수 |
| E5 사용자 직접 완주·실물 장치 | human_play | 아래 완주 조건과 by가 user, direct_play·physical_device·confirmed가 모두 true |

완주 조건은 `start: "beginning"`, `end: "completion"`, `state_injected: false`와 입력 장치 `device`, 관찰 `observed`다. 저장 지점에서 시작하거나 도중에 게임 상태를 주입한 재생은 완주로 집계하지 않는다. 화면 채택이나 영상 시청만으로 직접 플레이를 기록하지 않는다.

예를 들어 `camp.json`에 다음과 같이 기록한다.

```json
{"build":"build-123","scope":"ACT 1","kind":"preset","status":"pass","scene":"Camp","observed":"귀환 화면에서 명부가 표시됨"}
```

## 집계

`node -e "console.log(require('node:crypto').createHash('sha256').update(require('node:fs').readFileSync('camp.json')).digest('hex'))"`로 기록의 해시를 구한다. 아래 SHA256 자리에 실제 소문자 해시를 넣고 같은 폴더에 `report.json`으로 저장한다. 파일 경로는 보고서 폴더 아래의 상대 경로다.

```json
{
  "build":"build-123",
  "scope":"ACT 1",
  "play_evidence":[{"file":"camp.json","sha256":"SHA256"}],
  "required_levels":["E3","E4"]
}
```

```sh
node tools/hfgs/play-evidence.mjs report.json
```

기존 gs-playtest의 loop·choice·retry `checks`를 포함한 보고서에 위 필드를 추가했다면 다음 명령으로 함께 검사한다.

```sh
node tools/hfgs/quality-review.mjs gs-playtest report.json
```

- 각 등급은 독립적이다. 하나라도 실패하면 FAIL, 실행 기록이 없거나 미확인·조건 부족이 있으면 PENDING, 모두 충족하면 PASS다. 최고 통과 등급 `highest_verified`만으로 다른 등급의 통과를 추론하지 않는다.
- `required_levels`는 선택 항목이다. 예시에서는 E4가 없어 종료 코드 1이다. 필수 등급 미충족 또는 어느 등급이든 실패하면 1, 입력 오류·해시 불일치·빌드나 범위 불일치면 2, 그 외에는 0이다. 기본 검토 항목의 미확인과 실패도 계속 완료를 막는다.
- 실행하지 않은 등급은 비워 둔다. 집계 결과는 제출된 기록에 한정된다. 도구는 기록의 해시와 형식을 확인한다. 총괄은 로그의 출처와 실제 사용자 확인을 대조한다. 집계는 작업 승인, 기술 검증이나 외부 전송 동의를 생성하지 않는다.
