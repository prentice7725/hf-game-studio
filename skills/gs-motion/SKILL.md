---
name: gs-motion
description: 웹 및 Godot UI 전환의 타이밍과 중단 및 모션 감소를 검증한다. HF Game Studio의 Motion 요청에 쓴다.
---
# Motion

웹 본편에서는 `target: "web"`을 지정하고 docs/lead/web.md에 따라 실제 장면을 검사한다. 아래 Godot 전용 샘플은 적용하지 않는다.

이 작업의 종류는 `motion`다. 설치된 메인 hf-game-studio의 docs/lead/effects.md에서 미리보기와 게임 적용 절차를 확인하고 직접 수행한다. 메인 스킬 안에서 읽고 있다면 두 단계 위가 스튜디오 루트다. 게임에 복사된 스킬 경로를 스튜디오 루트로 간주하지 않는다.

- slide.gd를 별도 Node에 부착하고 play(control, end_position, reduced_motion)를 부른다. 위치를 자동 배치하는 Container 안에서는 이동용 자식 래퍼를 사용한다. 독립적으로 움직일 대상마다 인스턴스를 분리한다.
- duration은 초 단위다. motion 토큰의 밀리초를 1000으로 나누어 설정한다. 중간에 다시 호출해 기존 Tween이 중지되는지, 모션 감소 시 즉시 도착하는지 확인한다.

- 배지 강조에는 pop을 사용한다. pop.gd를 Node에 붙이고 play(control, reduced_motion)을 호출한다. 한 인스턴스는 한 대상을 담당한다. 중앙 피벗과 기본 배율 1을 사용하는 독립 Control에서 실행한다.
