# 실험 카드와 실행 계약

리드가 필요할 때 읽는 문서다. 언제나 필요한 것은 [SKILL.md](../../SKILL.md)에 있다. `HFGS`는 스킬 디렉터리, `REPO`는 게임 저장소다.

**읽을 때:** 무엇을 만들지 정해지지 않아 실험으로 정하려 할 때.

무엇을 만들지 정해지지 않았을 때 쓴다. 정해진 일(버그 수정, 이미 정한 규칙의 구현, 애셋)은 [SKILL.md](../../SKILL.md)의 "작업마다"로 바로 간다. 설계는 [game-studio-v3.md](../design/game-studio-v3.md).

1. `/gs-inspect`: 설계 문서·코드·작업 기록·실험 폴더의 차이와 다음 실험 후보를 본다.
2. `/gs-experiment <질문>`: 가설·반증 조건·측정·범위·예산을 적은 실험 카드(`design/experiments/EXP-NNN-*.json`)를 쓴다. 싼 칸부터다(시뮬레이션 → 웹 프로토타입 → Godot). 가설을 둘 이상 못 세울 때만 `/gs-research <질문>`으로 조사 노트를 먼저 쓴다.
3. `node $HFGS/scripts/experiment.mjs lint <카드> --repo $REPO`가 통과하면 사용자에게 카드를 보이고 승인을 받는다. 승인 전에는 작업을 시작하지 않는다.
4. 측정과 수용 검사를 [작업 파일](task.md#실행-계약-v1)에 연결한다. 아래는 작업 JSON에 넣는 실행 계약 예시다. 카드 경로는 게임 저장소 기준이다.

```json
{"execution":{"version":1,"mode":"EXPERIMENT","experiment":"design/experiments/EXP-001-price.json","review":"self"}}
```

5. `task.mjs start` 전에 실험 예산과 사용자 동의를 확인한다. 도구는 카드 lint, 정본과 카드 해시, 작업 범위를 검사한다. 이미 판정이 기록된 카드는 새 실험에 재사용하지 않는다.
6. 구현 후 `task.mjs verify`를 실행한다. `task.mjs evidence`로 현재 검증본에 `type: "experiment_result"`, `by: "lead"`, `observation`과 `measurements`를 기록한다. `result`는 `supported`, `rejected`, `inconclusive` 중 하나다. 사람 측정은 실제 사용자 확인이 필요하다. 가설 기각도 유효한 실험 결과다.
7. `task.mjs finish`로 작업 완료를 확인하기 전에는 보호된 카드를 수정하지 않는다. 이후 사용자가 확인한 판정을 카드의 `verdict`에 기록한다. 기각 판정은 카드에서 `refuted`다. `experiment.mjs close`는 판정이 기록된 카드를 검사하고 [교훈을 수집](concept.md#종료-시-자동-정리와-일괄-검토)한다. 같은 카드·결과·측정과 학습 설정을 유지하면 자동 수집된 교훈을 다시 만들지 않는다.
