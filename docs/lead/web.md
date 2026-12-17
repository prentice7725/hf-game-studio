# 웹 본편 제작

**읽을 때:** 본편 엔진 선택, 프로토타입 승격, 웹 장면·효과 제작, 프레임 측정과 제품 빌드.

## 엔진 선택

기존 게임은 정본의 플랫폼과 현재 구현을 먼저 확인한다. 신규 2D는 Phaser, GLB와 3D 카메라가 핵심이면 Babylon.js, 네이티브 배포와 기존 Godot 애드온 의존도가 높으면 Godot부터 검토한다. 엔진 전환은 같은 입력과 장면으로 비교하고 이식 비용을 포함해 별도로 결정한다.

핵심 가설만 검증하고 폐기할 때는 기존 [프로토타입](prototype.md)을 쓴다. 본편으로 이어 갈 실험은 처음부터 game/에서 한다. 기존 prototype/에서 승격할 때는 data/를 유지하고 규칙과 테스트부터 game/src/rules/로 옮겨 같은 입력의 결과를 대조한다. 입력, 화면, 저장을 장면 단위로 연결한다. 설치 명령은 기존 코드를 자동 이식하거나 삭제하지 않는다.

## 설치와 작업

게임 저장소 루트에서 실행한다. 3D는 첫 줄의 옵션을 `--game=babylon`으로 바꾼다. 새 프로젝트에서는 첫 설치 후 잠금 파일을 커밋해 이후 CI에서 npm ci를 쓴다.

```sh
node "$HFGS/scripts/setup.mjs" . --game=phaser
npm --prefix game install
npm --prefix game run check
npm install -D playwright
npx playwright install chromium
npm --prefix game run measure -- --smoke
```

- web-code는 순수 규칙, 저장, 시뮬레이션에 쓴다. 시작 전에 새 동작이 실패하는 테스트를 준비한다. 항상 통과하는 샘플 테스트만으로는 작업을 시작할 수 없다.
- web-scene은 장면 입력과 화면에 쓴다. 아래와 같이 새 동작으로만 나타나는 문구나 상태를 검사한다. 예시의 완료 문구는 기본 템플릿에 없다. 검사 전용 시나리오는 작업 범위 밖에 둔다.
- 두 종류 모두 game/에서 Vitest를 실행하고 정적 검사로 타입과 제품 빌드를 확인한다. 기존 저장소는 design/structure.json에 game/src/rules/ 규칙이 있는지도 확인한다. 기존 설계 파일을 설치기가 덮어쓰지 않는다.

```json
{
  "task_id": "orbit-finish",
  "kind": "web-scene",
  "objective": "한 바퀴를 마치면 완료 문구를 표시한다.",
  "scope": {"paths": ["game/src/main.ts", "game/src/view.ts"]},
  "success_criteria": ["AC1: 한 바퀴가 끝나면 Orbit complete가 보인다."],
  "screenshot": {
    "serve": "npm --prefix game run preview",
    "url": "http://localhost:4173",
    "ready_selector": "#hud[data-stage-ready=true]",
    "selector": "#hud",
    "expect_text": "Orbit complete"
  }
}
```

## 효과와 화면 품질

shader, vfx, motion은 작업 JSON에 `"target": "web"`을 명시한다. 생략하면 기존 Godot 검사를 유지한다. Phaser는 WebGL 셰이더·파티클·트윈, Babylon.js는 실제 선택된 렌더러의 재질·파티클·애니메이션을 사용한다. 재발동, 종료, 모션 감소, 동일 카메라의 시작·중간·끝 캡처를 확인한다. Godot용 effects.mjs는 웹에 실행하지 않는다.

Babylon.js 샘플은 WebGL로 시작한다. `?webgpu`로 WebGPU를 요청할 수 있다. 어댑터가 없거나 초기화가 실패하면 WebGL을 사용한다. [Dream Loop](../dream-loop.md)의 desk.glb를 게임 저장소의 data/model.glb로 복사한 뒤 다시 빌드하고 `npm --prefix game run measure -- --model`로 확인한다. 자체 포함 GLB 한 개를 표시하는 예제다. 카메라·조명·집기 동작은 Godot 예제와 별도로 맞춘다. data/ 전체가 배포되므로 공개 가능한 파일만 둔다.

## 성능과 배포

`npm --prefix game run measure`는 직전 빌드를 임시 서버에 띄워 15프레임 워밍업 후 requestAnimationFrame 간격 300개를 수집한다. game/shots/frame.png와 frames.json은 매번 교체되므로 비교 전 보관한다. --smoke는 시작 샘플의 입력과 12개 간격만 확인한다. --webgpu 요청 시에도 결과의 renderer를 확인한다. 실제 GPU 시간은 별도 프로파일러에서 측정한다. 뷰포트와 렌더 버퍼 해상도, 장치, 시드, 입력, 카메라, 효과 품질이 다른 결과를 직접 비교하지 않는다.

CPU 병목은 할당·알고리즘·배치부터 개선한다. 연산량이 큰 경우에만 같은 입력으로 WASM 전송 비용을 포함해 비교한다. 병렬 시각 효과는 WebGPU 연산 결과를 GPU에 유지할 수 있는 경우부터 검토한다. 기존 측정보다 좋아진 근거가 없으면 의존성을 추가하지 않는다.

`npm --prefix game run check` 후 game/dist/를 HTTP로 제공한다. 데스크톱 실행 실험은 game/에서 `npm i -D electron` 후 `npm run desktop`을 쓴다. 출시 전 저장 복구, 해상도, 입력, 오디오, 오프라인 실행, 장시간 메모리, 장치 손실과 재시작을 실기에서 검증한다. 설치 패키지 생성, 서명과 스토어 연동은 별도다.
