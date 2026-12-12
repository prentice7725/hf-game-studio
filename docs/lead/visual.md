# 미술 방향과 인터랙티브 목업

**읽을 때:** 화면의 미술 방향을 선택하거나 목업, SVG, Godot 조작, 수치 모델을 검증할 때.

기획 검토 후 /gs-art-direction으로 같은 장면의 후보를 비교한다. [목업 작업 예시](../../examples/tasks/selection-mockup.json)를 게임에 맞춰 작성하고 사용자 선택 후 art-direction 작업으로 규격을 확정한다. 이후 재미 검증과 본편 제작에 들어간다. 목업 코드는 버리고 토큰, 시나리오, 승인 기록을 남긴다.

## 토큰

setup이 설치한 [예시 토큰](../../templates/design/visual/tokens.json)은 미승인 초안이다. 게임 루트에서 실행한다.

```sh
node tools/hfgs/design-tokens.mjs design/visual/tokens.json
node tools/hfgs/design-tokens.mjs design/visual/tokens.json ui/generated
```

첫 명령은 검증만 한다. 두 번째는 지정한 폴더의 tokens.css와 studio.tres를 덮어쓰므로 두 경로를 작업 범위에 포함한다. 색은 #RRGGBB, 여백과 글자 크기는 정수 px, 시간은 정수 ms다. 웹은 CSS를 연결하고 `var(--colors-accent)`를 쓴다. Godot에서는 Control에 Theme을 연결한다. Label과 Button 글자색, Button 호버 색과 기본 글자 크기가 적용된다. 다른 값은 `get_theme_color("mana", "Studio")`, `get_theme_constant("spacing_md", "Studio")`처럼 읽는다.

## UI Showcase

[Showcase](../../templates/ui/index.html)는 웹 목업용이다. 대화에서는 `$hf-game-studio UI 쇼케이스 보여줘`처럼 요청한다. 리드는 [gs-ui](../../skills/gs-ui/SKILL.md)의 미리보기, 라이브러리 적용, 예시 설치 절차를 구분한다. 다운로드한 템플릿은 index.html을 직접 열면 된다. 게임 저장소에는 스튜디오 루트에서 `node scripts/setup.mjs <게임 저장소> --ui`로 설치한다. 처음 설치할 때 게임의 design/visual/tokens.json에서 ui/tokens.css를 생성한다. 재설치와 --force 모두 기존 ui 파일을 유지한다. 토큰을 수정했다면 게임 루트에서 `node tools/hfgs/design-tokens.mjs design/visual/tokens.json ui`를 실행한다. ui/tokens.css와 ui/studio.tres가 갱신된다. Godot 본편에서는 Theme을 사용하며 웹 컴포넌트를 그대로 가져올 수 없다.

상태 버튼은 모든 예시의 미리보기를 바꾼다. **상태 비교**는 12종 × 7개 상태를 한 페이지에 펼친다. 다이얼은 가로로 끌거나 방향키로 조절한다. 소켓과 연결선은 누르면 전환되고 패널 제목은 내용을 접는다. 도움말은 포커스나 호버로 열고 Esc로 닫는다. **초기화**는 샘플 값을 복원한다.

게임 루트의 HTML에서 필요한 구성 요소만 만든다. 텍스트는 일반 문자열로 전달한다.

```html
<link rel="stylesheet" href="ui/tokens.css">
<link rel="stylesheet" href="ui/components.css">
<div id="controls"></div>
<script src="ui/components.js"></script>
<script>
 const controls = document.querySelector('#controls');
 const dial = HFUI.create('dial', {label:'출력', value:65});
 const meter = n => HFUI.create('gauge', {label:'에너지', value:n});
 controls.append(dial, meter(65));
 dial.addEventListener('hf-change', e => controls.lastElementChild.replaceWith(meter(e.detail)));
</script>
```

| 종류 | 옵션과 동작 |
|---|---|
| button, socket, connector | label, activeLabel. hf-activate의 detail은 일반 버튼에서 null, 토글에서 선택 여부다. |
| panel, tooltip, result | label과 detail. panel의 open은 처음 펼칠지 결정한다. |
| dial, gauge, graph | value 또는 graph의 data 배열(수치 2개 이상). 0~100 범위로 표시한다. |

공통 state 값은 default, hover, selected, disabled, error, success, running이다. disabled와 running은 조작을 막는다. 컴포넌트 작업은 ui-component로 등록하고 [예시](../../examples/tasks/ui-component.json)처럼 조작 후 변화를 확인한다. 이 예시는 연결 후 해제 단축키를 안내하는 변경을 요청하므로 초기 템플릿에서 실패하는 것이 정상이다. 스튜디오 루트에서 `node --test tests/ui.browser.mjs`로 Playwright와 Chromium을 사용해 별도로 검증할 수 있다.

## 화면 검사

게임 저장소에 Playwright와 Chromium이 필요하다. screenshot은 단일 객체 또는 배열이다. 각 항목은 새로 시작하므로 상태에 도달하는 전 과정을 적는다. file, url, electron 중 하나와 selector가 필요하다. 로컬 URL에는 serve를 지정한다. 웹 뷰포트는 기본 1280×720이며 width와 height는 각각 양의 정수다. 페이지가 길면 전체 캡처가 더 길 수 있다.

- click은 선택자 하나 또는 순서대로 클릭할 선택자 배열이다. ui-mockup에는 최소 한 항목에 click과 expect_text가 함께 있어야 한다. 클릭 전에는 없는 문구를 결과로 지정한다.
- layout은 서로 겹치지 않아야 하는 같은 수준의 패널을 고른다. 대상 없음, 크기 없음, 뷰포트 이탈, 내용 넘침, 사각형 겹침을 검사한다. 스크롤 영역이나 의도적으로 포개는 요소는 제외한다.
- 캡처를 승인 시안과 비교해 가독성, 초점, 상태 구분, 캔버스 안의 충돌을 직접 검토한다. 미술 방향은 사용자가 결정한다.

### 승인 화면과 비교

screenshot 항목에 `"baseline":"design/refs/approved/main.png","max_diff":0.001`을 추가하면 웹 캡처에서 변경 픽셀 비율이 0.1%를 초과하거나 크기가 다르면 실패한다. 기본 허용치는 0이다. 변경 영역의 좌상단과 우하단 좌표는 양 끝을 포함한다. 기준 PNG는 작업 범위 밖에 두며 자동 갱신하지 않는다. 캡처 시 CSS 애니메이션과 커서를 억제한다. Canvas, 게임 시간, 난수와 폰트 환경은 테스트 장면에서 고정한다.

## 정적 SVG와 절차적 도형

art-vector와 art-procedural은 리드가 제작한다. 두 작업 모두 assets_manifest와 scope.paths에 해당 SVG를 지정한다. PNG·WAV 생성 절차는 기존대로 유지한다. 게임 루트에 [규격 예시](../../examples/geometry.json)를 복사한 경우 다음과 같이 실행한다.

```sh
node tools/hfgs/geometry.mjs geometry.json dial.svg
node tools/hfgs/check-assets.mjs geometry.json --procedural --only dial.svg
```

첫 명령은 지정한 파일을 덮어쓴다. geometry.shape은 ticks, polygon, star를 지원한다. size는 8~4096, count는 3~1024, inner는 0과 1 사이의 반지름 비율이다. 두 번째 명령은 재생성한 결과와 대조하고 Chromium으로 실제 렌더를 검사한다. 일반 정적 SVG는 --procedural 없이 검사한다. 단위 없는 정수 width·height(1~4096), 양수 viewBox 크기, 보이는 픽셀이 필요하다. 기본 도형과 그룹, 그라디언트를 지원하며 스크립트, 외부 이미지, style 속성은 지원하지 않는다.

## Godot 조작

[시나리오 예시](../../examples/interaction.json)의 노드 이름과 경로를 실제 장면에 맞춰 교체한다. godot-ai가 실행 중인 에디터에서 `node tools/hfgs/godot-playtest.mjs interaction.json`을 실행한다.

- hover와 wheel.at에는 보이는 고유 노드 이름이나 캔버스 좌표를 쓴다. wheel.direction은 up 또는 down이다.
- drag_from_to는 노드 이름을 받는다. drag와 pan은 좌표도 받는다. pan은 가운데 버튼을 누른 채 이동한다. steps는 1~120, 기본 12다.
- key는 Godot 키 이름이다. wait_until은 expect와 같은 형식으로 보이는 라벨을 기본 500ms 간격으로 최대 60회 확인한다.
- expect_state는 노드의 공개된 속성 값을 정확히 비교한다. expect_value는 수치에 절대 허용 오차를 적용한다. 애드온에서 읽을 수 있는 속성만 지정한다.

## 공통 수치 검증

작업 파일에 `"simulation":{"vectors":"design/vectors.json","models":["model.mjs","results.json"]}`을 지정하면 수용 검사로 실행한다. 벡터는 작업 범위 밖에서 보호한다. [벡터](../../examples/simulation/vectors.json), [모델](../../examples/simulation/model.mjs), [외부 결과](../../examples/simulation/results.json)를 참고한다.

```sh
node tools/hfgs/simulation-runner.mjs design/vectors.json model.mjs results.json
```

모델의 simulate(input, seed, id)는 유한한 수치 객체를 반환한다. 각 케이스를 동일한 정수 시드로 두 번 호출해 정확히 같은 출력을 요구한다. 시드로 난수를 초기화하는 책임은 모델에 있다. expected의 각 수치와 첫 모델 대비 모든 출력에 tolerance(기본 0)를 적용한다. 실패한 id와 seed로 입력을 찾아 재실행한다. Godot이나 Python은 케이스 ID별 결과 객체를 JSON으로 내보낸다. 저장된 결과 파일은 값만 비교하며 해당 런타임의 결정론을 확인하려면 각각 다시 실행해 수집해야 한다.
