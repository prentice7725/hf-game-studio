---
name: gs-simulation
description: 게임 수치 모델의 재현성과 구현 간 오차를 검사한다. HF Game Studio의 Simulation 요청에 쓴다.
---
# Simulation

1. 현재 작업의 simulation.vectors와 models 또는 사용자가 지정한 파일을 찾는다. 샘플 요청에만 메인 hf-game-studio 스킬의 examples/simulation 아래 vectors.json, model.mjs, results.json을 사용한다. 실제 데이터가 불분명하면 후보를 확인하고 임의 결과를 만들지 않는다.
2. 게임 저장소의 tools/hfgs/simulation-runner.mjs 또는 메인 스킬의 tools/simulation-runner.mjs를 RUNNER로 사용한다. 게임 루트에서 `node "$RUNNER" --summary VECTORS MODEL [OTHER ...]`를 직접 실행한다. JSON 결과 파일은 값 비교용이다. 실행할 모듈은 사용자가 지정한 프로젝트에서 가져온다.
3. 실패 시 `node "$RUNNER" --case ID VECTORS MODEL [OTHER ...]`로 같은 시드와 입력을 다시 검사한다. 재현되지 않으면 순서 의존성 또는 비결정성을 확인한다. 사용자에게 모델별 케이스 수, 실패 수, ID, 시드, 기대값과 실제값 또는 모델 간 차이를 보고한다. 요약에는 첫 10개 오류만 나온다.
4. 검증 요청만으로 벡터, 허용 오차, 모델을 수정하지 않는다. 개선 요청 시 메인 스킬의 작업 절차에 simulation 필드를 넣고 전체 벡터를 다시 실행한다. 수치 계약은 docs/lead/visual.md의 공통 수치 검증 절을 따른다.

## 전략 비교

여러 시드의 전략·파라미터 비교에는 메인 스킬의 docs/lead/genres.md 절차와 tools/balance-sweep.mjs를 사용한다. 평균 목표 이탈과 시드별 차이를 구분하고 max_abs_seed를 --seed로 재현한다. 고정 기대값 회귀는 기존 simulation-runner를 유지한다.

## 실게임과 봇의 적용 규칙 비교

밸런스 집계 전 입력과 사건 기록이 일치하는지 확인한다. 현재 밸런스를 근거로 사용할 때는 실제 게임과 시뮬레이터가 각각 적용한 규칙과 사건을 기록한다. 같은 설정 파일을 두 번 복사하거나 수치 결과만 비교해서 일치로 보고하지 않는다. 과거 회귀 묶음은 별도로 보존한다. 상세 형식은 [실행 비교 규약](../../docs/runtime-parity.md)을 따른다. 규칙 불일치와 자료 누락은 구분하며 둘 다 현재 밸런스 통계와 설계 교훈에서 제외한다.
