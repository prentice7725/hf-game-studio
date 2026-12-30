# 실게임과 시뮬레이션의 실행 비교

기존 수치 회귀 검사는 예상 수치와 결정성을 검사한다. 현재 밸런스 평가에는 같은 입력에서 두 실행 경로가 같은 규칙을 사용했는지도 확인한다.

## 실행 기록

게임과 봇이 각각 자신의 런타임에서 JSON을 내보낸다. 아래는 형식 예시이며 해시와 빌드 ID는 실제 실행값으로 채운다. 게임 기록은 role을 game으로 둔다. 봇 기록은 role을 simulation으로 두고 모델 파일의 SHA-256과 각 표본의 입력·수치를 추가한다.

```json
{
  "role": "simulation",
  "build": "bot-build-id",
  "model_sha256": "<모델 파일의 SHA-256 소문자 64자리>",
  "cases": [{
    "id": "diagonal",
    "seed": 42,
    "rules_version": "v2",
    "feature_flags": {"FourDirection": true, "DeputySuccession": true, "EquipmentRules": "v2"},
    "content_hash": "<콘텐츠 SHA-256 소문자 64자리>",
    "initial_state": {"units": [6, 4], "hp": [10, 8]},
    "input_sequence": [],
    "events": [{"turn": 1, "type": "legal-targets", "unit_id": 6, "targets": [4]}],
    "result_hash": "<최종 상태 SHA-256 소문자 64자리>",
    "input": {"scenario": "diagonal"},
    "metrics": {"win": 1}
  }]
}
```

동일한 ID·시드 쌍은 양쪽에 정확히 한 번 등장해야 한다. 무입력은 빈 배열로 기록한다. 사건은 최소 한 건이 필요하다. 공격 가능 대상, 이동, 교전 잠금, 지휘 승계와 장비 적용 등 결과에 영향을 주는 사건을 시간순으로 남긴다. 실제 시각, 렌더링 프레임, 로그 저장 경로 등 무관한 값은 내보내기 전에 제거한다. 순서가 무관한 집합은 정렬하고 해시를 구할 때 같은 직렬화 규칙을 적용한다.

## 실행과 판정

게임 루트에서 `node tools/hfgs/runtime-parity.mjs game.json bot.json`을 실행한다. 각 사례의 최초 불일치 필드를 반환하며 사건의 차이는 인덱스, 턴, 유닛과 유형을 표시한다. 상태 PASS는 제출한 두 기록이 비교 기준에 맞았다는 뜻이다. 실행 출처 자체를 인증하거나 장면을 대신 실행하지 않는다.

작업 카드에 `"runtime_parity":{"reference":"game.json","candidate":"bot.json"}`을 넣고 `@auto`로 연결한다. 시뮬레이션 벡터 JSON 안에도 같은 항목을 둘 수 있다. 카드와 벡터 중 한 곳에만 선언한다. 두 경로 모두 게임 기록은 검사 기준으로 고정하며 추가 쓰기 범위에도 넣을 수 없다. 봇 기록이 작업 범위 밖이면 같은 방식으로 고정한다. 작업 범위 안에서 생성한다면 검증 전에 생성하고 변경 지문과 함께 검증한다. 검사 도중 파일을 다시 쓰면 검증이 중단될 수 있다. 비교할 기록은 착수 기준선을 실행할 때도 필요하다.

동일한 설정을 수치 벡터 또는 balance-sweep 실험 JSON에 넣을 수 있다. 작업 카드와 벡터에 중복 지정하지 않는다. 수치 실행에서는 봇의 model_sha256이 실제 모델 파일과 일치해야 하며 ID·시드·input·metrics가 표본과 같아야 한다. 모델 파일 외부에서 가져오는 규칙·데이터는 content_hash에 포함한다. 코드 또는 입력이 달라지면 두 경로에서 다시 기록한다. 독립적인 과거 회귀는 이 설정을 생략한다.

- RUNTIME_PARITY_FAILED는 규칙이나 사건 불일치다. 원래 기대값 변경으로 해결하지 않는다.
- RUNTIME_PARITY_UNVERIFIED는 필수 필드 누락, 다른 시드 또는 표본 연결 실패다. 자료를 보완한다.
- 두 경우 모두 현재 밸런스 집계를 중단한다. 실패한 검증본으로 작업 증거와 자동 교훈을 등록하지 않는다.
