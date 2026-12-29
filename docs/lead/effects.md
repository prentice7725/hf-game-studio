# 웹과 Godot 효과

웹 본편이면 [웹 효과와 검사](web.md)를 사용한다. 아래 샘플과 명령은 Godot 전용이다.

**읽을 때:** shader, vfx, motion 요청을 받아 샘플을 보여 주거나 프로젝트에 적용할 때.

HFGS는 메인 스킬 루트다. 리드가 내부 도구를 직접 실행한다. [Godot 실행 파일](godot.md#godot-실행-파일-선택)은 GODOT_BIN, HFGS_GODOT_BIN, PATH의 godot 순으로 찾는다. 기본 샘플은 Godot 4.7용이며 게임별 설계와 별개다.

| 요청 | KIND | 기본 파일 |
|---|---|---|
| 표면의 빛과 광택 | shader | [shimmer.gdshader](../../templates/effects/shimmer.gdshader) |
| 방사형 입자 | vfx | [burst.gd](../../templates/effects/burst.gd) |
| UI 위치 전환 | motion | [slide.gd](../../templates/effects/slide.gd) |
| 원형 화면 전환 | iris | [iris.gdshader](../../templates/effects/iris.gdshader) |
| 위치 파동 | ripple | [ripple.gd](../../templates/effects/ripple.gd) |
| 배지 확대 | pop | [pop.gd](../../templates/effects/pop.gd) |

iris, ripple, pop은 효과 도구에 전달할 이름이다. 작업 종류는 각각 shader, vfx, motion을 유지한다.

## 미리보기

KIND를 표의 값으로 바꾼다. `node "$HFGS/scripts/effects.mjs" preview KIND`가 반환한 image를 열고 0·25·50·75·100% 상태를 비교해 사용자에게 보여 준다. 캡처가 필요한 환경에서는 HFGS_HOME을 호스트의 영구 출력 폴더로 지정한다. 기본값은 ~/.hf-game-studio다. 고정 시점 샘플로 실제 게임이나 재생 프레임 속도를 검증했다고 보고하지 않는다.

그래픽 장치가 없거나 렌더링이 실패하면 `node "$HFGS/scripts/effects.mjs" check KIND`로 리소스 로딩과 상태만 확인한다. 화면 확인이 남았음을 알린다. 두 명령 모두 게임 저장소 초기화나 변경이 필요 없다.

## 실제 적용

1. 미리보기만 요청한 경우 여기서 끝낸다. 적용 요청이면 대상 프로젝트와 해당 장면, 트리거, 완료 조건, 모션 감소 설정을 확인한다. 기존 구현을 우선하고 샘플이 맞지 않으면 요청에 맞게 별도로 구현한다.
2. 메인 스킬의 작업 절차에 따라 KIND, 장면과 스크립트의 scope.paths, 검증할 노드와 프레임을 정한다. 샘플 사용 시 effects/ 아래 해당 파일도 범위에 넣는다. 수용 검사에는 실제 효과가 보이는 godot-playtest.mjs 시나리오 또는 godot-check.mjs shot을 넣는다.
3. 구현 중 샘플이 필요하면 `node "$HFGS/scripts/effects.mjs" apply KIND "$PROJECT"`로 해당 파일 하나를 복사한다. PROJECT는 project.godot가 있는 폴더다. 기존 내용이 다르면 중단하므로 원본을 검토하고 보존한다. 복사 후 담당 스킬의 지침에 따라 실제 장면과 입력에 연결한다.
4. 게임의 Godot 검사와 실제 장면 캡처를 확인하고 재발동, 종료, 모션 감소 상태를 보고한다. 샘플 렌더는 프로젝트의 수용 검사를 대체할 수 없다.
