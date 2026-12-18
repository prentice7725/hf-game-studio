---
name: gs-shader
description: 웹 및 Godot 2D 셰이더를 미리 보고 게임 재질에 적용한다. HF Game Studio의 Shader 요청에 쓴다.
---
# Shader

웹 본편에서는 `target: "web"`을 지정하고 docs/lead/web.md에 따라 실제 장면을 검사한다. 아래 Godot 전용 샘플은 적용하지 않는다.

이 작업의 종류는 `shader`다. 설치된 메인 hf-game-studio의 docs/lead/effects.md에서 미리보기와 게임 적용 절차를 확인하고 직접 수행한다. 메인 스킬 안에서 읽고 있다면 두 단계 위가 스튜디오 루트다. 게임에 복사된 스킬 경로를 스튜디오 루트로 간주하지 않는다.

- 2D 표면의 광택에는 shimmer.gdshader를 사용한다. CanvasItem마다 ShaderMaterial을 별도로 만들고 progress를 0에서 1까지 변화시킨다. highlight와 width를 게임 토큰과 표시 크기에 맞춘다.
- 정지 상태와 양 끝에서 원래 색이 유지되는지, 투명 부분과 다른 인스턴스에 영향이 없는지 대상 렌더러에서 확인한다. 모션 감소 시 progress를 1로 고정한다.

- 원형으로 화면을 드러낼 때는 iris를 선택한다. iris.gdshader의 progress는 0에서 숨김, 1에서 전체 표시다. aspect는 대상 너비를 높이로 나눈 값이며 rim으로 테두리 색을 정한다. 모션 감소 시 완료값으로 바로 전환한다.
