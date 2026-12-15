# 목표 화면에서 실제 게임으로

`$gs-dream-loop 찻잔을 들고 치운 뒤 남는 흔적까지 같은 시점에서 비교해 줘`

[Dream Loop](https://github.com/achimala/dream-loop)의 목표 화면과 독립 비평 방식을 스튜디오에 맞게 구성했다. 목표 이미지는 사용자가 제공하거나, 현재 게임의 캡처와 아트 방향을 바탕으로 생성 도구에서 제안한다. 이 단계의 이미지는 제작 참고용이다. 게임 납품에는 [애셋 절차](lead/assets.md)가 별도로 적용된다.

## 검토 진행

작업 파일과 기록은 게임 저장소 밖에 둔다. 경로는 각 JSON 파일의 위치 기준이다. 아래는 화면 하나의 예이며 물건을 들거나 치운 장면은 각각 고유한 id로 추가한다.

`plan.json`

```json
{
  "goal":"손잡이가 보이고 금으로 이은 도자기 균열이 읽힌다.",
  "max_rounds":3, "threshold":8.5, "min_fps":60,
  "views":[{"id":"desk","camera":"desk-v1","png":"target.png"}]
}
```

스튜디오 루트에서 다음 명령을 실행한다. preview는 무료 로컬 검사다. 목표와 카메라 조건 및 반복 예산을 사용자에게 보여 주고 확인한 해시만 사용한다. 사용자 확인은 리드가 기록하는 선언이며 전자서명이 아니다. 기록 폴더는 새 경로를 지정한다.

```sh
node scripts/dream-loop.mjs preview ../plan.json
node scripts/dream-loop.mjs approve ../history ../plan.json USER_CONFIRMED_HASH
```

`captures.json`

```json
{
  "approval_sha256":"USER_CONFIRMED_HASH",
  "build":"desk-r1","change":"광원 방향과 접지 그림자 조정","fps":72,
  "views":[{"id":"desk","camera":"desk-v1","png":"desk.png"}]
}
```

```sh
node scripts/dream-loop.mjs review ../history ../captures.json
node scripts/dream-loop.mjs status ../history
```

review는 각 화면마다 독립 Codex CLI에 목표·실제·직전 PNG와 목표 설명, 직전 판정을 보낸다. 외부 전송 허용 및 비용을 먼저 확인한다. 동일 계열도 새 세션을 사용한다. 이 기능의 비평 어댑터는 현재 Codex 전용이다. CLI가 이미지 첨부를 지원하지 않거나 응답이 불완전하면 해당 회차는 끝나지 않는다. 수동으로 재실행하면 앞서 완료한 화면도 다시 과금될 수 있다. 실행 중 강제 종료한 경우 작업이 끝났는지 확인한 뒤에만 review.lock을 해제한다.

구도·조명·재질 각 3점, 세부 1점. 모든 화면이 개별 기준을 통과하고 차단 사유가 없으며 제출한 FPS도 기준을 충족해야 한다. 카메라 식별자·렌더 설정·빌드와 FPS는 제작자가 같은 조건에서 기록한다. 도구는 카메라 ID와 픽셀 크기를 확인하며 실제 변환 행렬이나 FPS를 인증하지 않는다.

- CAPTURE_REQUIRED이면 모든 화면을 캡처한다.
- REVISE이면 결과의 fixes를 분류해 총괄이 수정하고 새 빌드에서 다시 캡처한다. 같은 화면 묶음은 재제출할 수 없다.
- BUDGET_REACHED이면 개선하지 못한 항목, 회차별 사용량과 경과 시간을 보고한다. 자동으로 목표를 낮추지 않는다.
- PLAYTEST_REQUIRED이면 [플레이테스트](../skills/gs-playtest/SKILL.md)에서 실제 행동을 확인한다. 시각 점수만으로 재미를 확정하지 않는다.

## Blender → Godot 실증 예제

Blender 5.3과 Godot 4.7 Forward+에서 확인한 독립 예제다. 출력은 쓰기 가능한 빈 폴더를 사용한다. 설치 경로에 맞춰 실행 파일을 지정한다.

```powershell
$demo = Join-Path $env:TEMP ("hf-desk-" + [guid]::NewGuid())
& "C:/Program Files/Blender Foundation/Blender 5.3/blender.exe" --background --factory-startup --python-exit-code 1 --python examples/dream-loop/desk.py -- $demo
Copy-Item examples/dream-loop/project.godot,examples/dream-loop/capture.gd -Destination $demo
godot --path $demo --script res://capture.gd
```

Blender가 만든 desk.blend와 desk.glb 중 Godot은 GLB만 런타임에 읽는다. desk.png, lift.png, cleared.png와 프레임 속도 표본을 남긴다. 세 상태는 서로 다른 게임 화면이며 승인용 목표가 아니다. 직접 보려면 `godot --path $demo --script res://capture.gd -- --interactive`로 시작한다. 클릭·스페이스는 상태 순환, 1·2·3은 상태 지정, Esc는 종료다. 상태 전환 예제이므로 집기 물리나 플레이어 반응은 따로 검증한다.

## 플레이테스트와 제작 비용 기록

검토를 통과한 빌드에서 관찰한 내용만 `node scripts/dream-loop.mjs playtest ../history ../observations.json`으로 남긴다. 아래 형식의 예시는 실제 관찰값으로 교체한다. source는 개인정보를 제외한 관찰 노트나 녹화 위치다. minutes는 제작 분, cost_usd는 확인된 총비용(모르면 null), reused와 total은 같은 단위의 재사용·전체 애셋 수다. 관찰 기록은 새 파일로 남으며 자동 승인하지 않는다.

```json
{"build":"desk-r1","minutes":45,"cost_usd":null,"reused":1,"total":3,
 "observations":[{"action":"수행한 행동","observed":"직접 관찰한 결과","source":"관찰 노트 위치"}]}
```

## 제작 비용을 다시 추정할 때

같은 조작과 배치를 유지한 기본형과 상세형을 비교한다. 순서를 바꿔 제시하고 최초로 집은 물건, 수선 흔적을 발견한 시점, 정리한 자리를 다시 살펴본 행동과 참여자 발언을 분리해 적는다. 먼저 다른 물건 한 개에 같은 공정을 반복한다. 최초 설정 시간과 이후 물건별 수정 시간, 모델 호출 비용, 재사용한 재질·메시 비율, 근접 시점 프레임 시간을 구분한다. 누락된 비용은 미측정으로 남긴다. 유사한 제작 조건에만 그 결과를 적용한다.
