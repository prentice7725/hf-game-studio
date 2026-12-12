---
name: gs-shader
description: Godot 2D 셰이더를 미리 보고 게임 재질에 적용한다. HF Game Studio의 Shader 요청에 쓴다.
---
# Shader

이 작업의 종류는 `shader`다. 설치된 메인 hf-game-studio의 docs/lead/effects.md에서 미리보기와 게임 적용 절차를 확인하고 직접 수행한다. 메인 스킬 안에서 읽고 있다면 두 단계 위가 스튜디오 루트다. 게임에 복사된 스킬 경로를 스튜디오 루트로 간주하지 않는다.

- 2D 표면의 광택에는 shimmer.gdshader를 사용한다. CanvasItem마다 ShaderMaterial을 별도로 만들고 progress를 0에서 1까지 변화시킨다. highlight와 width를 게임 토큰과 표시 크기에 맞춘다.
- 정지 상태와 양 끝에서 원래 색이 유지되는지, 투명 부분과 다른 인스턴스에 영향이 없는지 대상 렌더러에서 확인한다. 모션 감소 시 progress를 1로 고정한다.
