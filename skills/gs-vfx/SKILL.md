---
name: gs-vfx
description: 웹 및 Godot 2D 입자 효과의 수명과 반복 재생을 검증한다. HF Game Studio의 VFX 요청에 쓴다.
---
# VFX

웹 본편에서는 `target: "web"`을 지정하고 docs/lead/web.md에 따라 실제 장면을 검사한다. 아래 Godot 전용 샘플은 적용하지 않는다.

이 작업의 종류는 `vfx`다. 설치된 메인 hf-game-studio의 docs/lead/effects.md에서 미리보기와 게임 적용 절차를 확인하고 직접 수행한다. 메인 스킬 안에서 읽고 있다면 두 단계 위가 스튜디오 루트다. 게임에 복사된 스킬 경로를 스튜디오 루트로 간주하지 않는다.

- 한 지점의 짧은 강조에는 burst.gd를 Node2D에 부착한다. 게임 이벤트가 발생할 때 trigger()를 호출한다. 지속 시간은 duration, 색상은 tint, 입자 수는 count다. GPU 파티클이 필요한 경우 별도 구현하고 처리 비용을 측정한다.
- 재발동과 종료 후 진행 상태 및 잔상을 확인한다. 모션 감소 시 trigger(true)로 정지시키고 별도 상태 문구를 유지한다. seek(t)는 고정 시점 비교용이다.

- 탐색 위치나 도착점을 표시하려면 ripple을 선택한다. ripple.gd를 Node2D에 붙여 trigger()로 세 겹 파동을 시작한다. radius와 duration을 조절하고 모션 감소 시 trigger(true)를 사용한다.
