# 장르별 프로토타입과 전략 비교

**읽을 때:** 플레이 가능한 작은 웹 게임, 장르별 출발점 또는 같은 규칙으로 여러 전략을 비교해 달라는 요청을 받았을 때.

| NAME | 한 판의 목표 | steady와 bold가 다른 점 |
|---|---|---|
| expedition | 9턴 안에 표본 30개 수집 | 악천후에 해안을 조사하거나 보급을 감수하고 능선을 탐사한다 |
| market | 10일 뒤 현금 55코인 확보 | 4코인부터 팔거나 6코인까지 기다린다. 현금이 부족하면 일찍 판다 |
| combo | 12턴에 카드 조합으로 54점 달성 | 기본 점수 또는 현재 보너스를 포함한 점수를 우선한다 |

## 호출

- 읽기 전용 비교는 `node "$HFGS/scripts/genre.mjs" compare NAME`으로 한다. 기본 실험은 시드 1~250을 공유한다. 승률 목표 20~95%는 샘플 설정이며 실제 게임의 기준은 별도로 정한다.
- 미리보기는 임시 폴더에서, 프로젝트 적용은 작업 범위에 prototype-NAME/을 포함한 뒤 게임 루트에서 진행한다. `node "$HFGS/scripts/genre.mjs" apply NAME REPO`로 생성하고 반환된 preview를 연다. 기존 폴더는 덮어쓰지 않는다. 브라우저에서 index.html만 열면 된다. 서버나 패키지 설치는 필요 없다.
- 에디터나 런타임을 지정받은 경우 해당 프로젝트의 규칙과 도구를 우선한다. 이 샘플은 독립 웹 구현이다. rules.js에서 초기 상태와 행동, 확률, 종료 조건과 전략을 결정하고 engine.js가 공통 시드와 턴을 관리한다. 화면과 model.mjs가 같은 함수를 호출한다.

## 밸런스 실험

게임 루트에서 아래 경로를 실제 장르와 설치 위치에 맞춰 실행한다. 검사 도구는 게임의 tools/hfgs 또는 스튜디오의 tools에 있다.

```sh
node tools/hfgs/balance-sweep.mjs prototype-market/experiment.json prototype-market/model.mjs
node tools/hfgs/balance-sweep.mjs prototype-market/experiment.json prototype-market/model.mjs --seed 42
```

[실험 설정 예시](../../templates/genres/shared/experiment.json)의 variants는 첫 번째가 기준안이다. 각 입력에 대해 모델의 simulate(input, seed, id)를 두 번 실행해 같은 유한 수치 객체가 나오는지 검사한다. 사용자가 지정한 신뢰할 수 있는 프로젝트 모델만 실행한다. 평균, 최근접 순위 p10·p50·p90과 같은 시드에서의 차이(paired)를 보고한다. higher와 lower는 값이 커진 판과 작아진 판의 수다. 비용처럼 낮을수록 좋은 지표에 유의한다.

max_abs_seed는 절대 차이가 가장 큰 첫 시드다. --seed로 그 판의 지표를 확인하고 화면의 시드를 바꾼 뒤 같은 행동 순서로 재현한다. 단일 재생에는 모집단 평균 기준을 적용하지 않는다. 전체 비교의 종료 코드 1은 targets 평균 범위 이탈, 2는 입력 또는 모델 오류다. 두 전략의 성적만으로 재미나 최적 전략을 단정하지 않는다.
