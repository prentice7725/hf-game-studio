# 웹 본편 제작

**읽을 때:** 본편 엔진 선택, 프로토타입 승격, 웹 장면·효과 제작, 프레임 측정과 제품 빌드.

## 엔진 선택

기존 게임은 정본의 플랫폼과 현재 구현을 먼저 확인한다. 신규 2D는 Phaser, GLB와 3D 카메라가 핵심이면 Babylon.js, 네이티브 배포와 기존 Godot 애드온 의존도가 높으면 Godot부터 검토한다. 엔진 전환은 같은 입력과 장면으로 비교하고 이식 비용을 포함해 별도로 결정한다.

변경 전에는 기존 작업 기록에 장면·기기, 현재 수치, 품질과 시간 예산, 비교 대상, 철회 조건을 남긴다. 수치가 없으면 같은 입력의 기준 장면부터 잰다. 아래 실험 번호는 HF Graphics Lab의 참고 사례다. 다른 게임의 개체 수만으로 의존성을 추가하거나 엔진을 바꾸지 않는다.

|상황|먼저 확인할 것|
|---|---|
|기존 Godot 탄막|엔진을 유지하고 외곽과 코어의 그리기 순서, 탄 표시와 충돌 경계의 일치를 확인한다 (004B).|
|Babylon 정적 타일의 제출 비용이 큼|개별 메시와 thin instances를 같은 화면에서 비교한다. 선택과 컬링이 깨지면 철회한다 (001).|
|군집 이동|1만 유닛이 예산 안이면 TypeScript를 유지한다. 10만에서 예산을 넘으면 Worker와 WASM SIMD를 각각 같은 상태로 비교한다 (008).|
|입자 효과와 계측|시간으로 위치를 구하는 효과는 정점 셰이더부터 시험한다. 매 틱 CPU가 상태를 읽는 시뮬레이션은 GPU 완료 대기까지 포함해 SIMD와 비교한다 (004D, 009).|
|캡처 기반 색상 개선|수정에 쓰지 않은 화면에서 판독성을 다시 확인한다. 자동 대비 점수만으로 사람의 선호를 판단하지 않는다 (011).|

web-code는 같은 입력의 규칙 결과와 전송 비용을, web-scene은 실제 장면 상태와 고정 시점 캡처를 대조한다. 화질·충돌·상태 동등성이나 성능 예산이 깨지면 원래 경로를 유지한다.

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

`npm --prefix game run measure`는 직전 빌드를 임시 서버에 띄워 15프레임 워밍업 후 requestAnimationFrame 간격 300개를 수집한다. game/shots/frame.png와 frames.json은 기본 호출에서 교체된다. 비교할 때는 `npm --prefix game run measure -- --session gl-01`처럼 실행 ID를 준다. 영문·숫자로 시작하는 영문·숫자·밑줄·하이픈 1~64자를 쓴다. game/shots/gl-01/에 성공 시 frames.json과 frame.png, 실패 시 failure.json이 남는다. 이미 있는 ID는 거부한다. --smoke는 시작 샘플의 입력과 12개 간격만 확인한다. --webgpu 요청 시에도 requestedApi와 actualApi, fallbackReason을 대조한다. WebGL로 복구한 결과를 WebGPU 성능으로 집계하지 않는다. device가 null이면 장치 확인을 보류한다. fps와 p50/p95/p99는 앱 갱신률과 간격(ms)이며 displayFps는 미측정(null)이다. 일반 창과 전체화면의 표시 결과는 따로 검증한다 (002B). 실행 ID·실제 API·비교 가능 여부·실패 조건·증거 경로를 기록한다. 실제 GPU 시간은 별도 프로파일러에서 측정한다. 뷰포트와 렌더 버퍼 해상도, 장치, 시드, 입력, 카메라, 효과 품질이 다른 결과를 직접 비교하지 않는다.

CPU 병목은 할당·알고리즘·배치부터 개선한다. 연산량이 큰 경우에만 같은 입력으로 WASM 전송 비용을 포함해 비교한다. 병렬 시각 효과는 WebGPU 연산 결과를 GPU에 유지할 수 있는 경우부터 검토한다. 기존 측정보다 좋아진 근거가 없으면 의존성을 추가하지 않는다.

`npm --prefix game run check` 후 game/dist/를 HTTP로 제공한다. 데스크톱 실행 실험은 game/에서 `npm i -D electron` 후 `npm run desktop`을 쓴다. 출시 전 저장 복구, 해상도, 입력, 오디오, 오프라인 실행, 장시간 메모리, 장치 손실과 재시작을 실기에서 검증한다. 설치 패키지 생성, 서명과 스토어 연동은 별도다.


## Windows x64 휴대용 폴더

Windows x64와 Node x64에서만 실행한다. Electron은 해당 게임에서만 선택해 설치한다. 아래 ID는 예시다. 게임마다 고유하고 업데이트 중에는 바뀌지 않는 ID를 정한다. 소문자로 시작하는 소문자·숫자·하이픈 2~48자를 허용한다. 게임 저장소 루트에서 실행한다.

```sh
npm --prefix game install -D --save-exact electron@45.8.1
npm --prefix game run check
npm --prefix game run package:win -- --id orbit-demo
```

- `game/release/orbit-demo/orbit-demo.exe`로 실행한다. 배포할 때는 폴더 전체를 압축한다. 재빌드 전에 이전 폴더를 보관할 위치로 옮긴다. 같은 폴더를 덮어쓰지 않는다. 의존성 설치와 최초 런타임 다운로드에는 네트워크가 필요할 수 있다.
- 런타임에는 서버가 필요 없다. 배포판은 dist 목록에 있는 파일만 hfgame://local/에서 읽고 렌더러 외부 요청을 차단한다. 원본 data/의 공개 범위를 먼저 점검한다. 브라우저나 기존 desktop 미리보기와 저장소가 다르다.
- 패키지의 Orbit 예제에서는 Space로 정지·재개하고 S로 각도를 저장한다. 재시작하면 저장한 각도에서 정지한다. Babylon은 자체 포함 GLB를 data/model.glb에 둔 뒤 빌드하고 실행 파일에 `--model`을 주면 모델을 연다. 모델 화면에는 궤도 제어와 저장이 없다.
- 엔진별 숨김 검사는 Studio의 `tests/web-production.desktop.mjs`를 사용한다. Playwright가 있는 Studio 환경에서 아래 명령에 실행 파일과 새 결과 폴더를 넘긴다. 두 엔진의 기본 Orbit 장면을 대상으로 하며 Babylon은 model.glb도 필요하다. 시험용 삼각형은 `tests/web-model-fixture.mjs`의 modelGlb(true)로 만들 수 있다.

```sh
node tests/web-production.desktop.mjs <실행파일> <결과폴더> 120
```

실행·키 입력·창 크기 복귀·저장 복구·120초 진행을 확인하고 JSON과 PNG를 남긴다. 하드웨어 표시 FPS, 장시간 안정성, 서명, 오디오, Steam, 라이선스 검토는 별도다. 실제 배포 전에 사용 중인 Electron과 서드파티 고지 목록을 검토한다.
