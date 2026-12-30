# 게임 품질 검토

**읽을 때:** 화면, UI 동선, 실제 플레이, 규칙 일치, 에셋 품질을 검토하거나 전문가에게 배정할 때 읽는다.

요청에 해당하는 행의 스킬을 열어 직접 검토한다. 작업 중인 팀이 있으면 같은 이름을 team.specialists의 role로 지정할 수 있다. 검토만 요청받았다면 게임 파일을 변경하지 않는다.

| 질문 | 스킬 | 먼저 확보할 자료 |
|---|---|---|
| 배경에 위험 신호가 묻히는가? | [gs-visual-review](../../skills/gs-visual-review/SKILL.md) | 기준 이미지와 장면별 캡처 |
| 패드로 취소한 뒤 다시 선택할 수 있는가? | [gs-ui-review](../../skills/gs-ui-review/SKILL.md) | 화면 크기, 입력 순서와 초점 변화 |
| 선택과 실패가 다음 행동에 영향을 주는가? | [gs-playtest](../../skills/gs-playtest/SKILL.md) | 빌드, 시드, 분기별 관찰 기록 |
| 재고 상한이 저장과 표시에도 적용되는가? | [gs-consistency](../../skills/gs-consistency/SKILL.md) | 설계 위치, 데이터 키, 구현과 경계 테스트 |
| 구버전 저장을 복구한 뒤 보상이 중복되는가? | [gs-save-audit](../../skills/gs-save-audit/SKILL.md) | 버전별 합성 저장과 이행·복구·재정산 결과 |
| 데이터 ID와 코드의 수치가 정본과 일치하는가? | [gs-data-audit](../../skills/gs-data-audit/SKILL.md) | 스키마, 테이블, 참조 경로와 수치 사용처 |
| 실제 빌드에 올바른 리소스가 들어가는가? | [gs-asset-audit](../../skills/gs-asset-audit/SKILL.md) | 매니페스트, 파일, 씬 참조와 출처 |

## 팀 배정

예를 들어 가방 수량과 에러 표시를 함께 고치는 작업은 다음처럼 배정한다. 사용자가 허용한 공급자만 선택한다.

```json
{
  "team": {
    "pool": ["codex", "claude"],
    "deputies": 1,
    "specialists": [
      {"role":"gs-consistency","assignment":"상한 20과 저장 규칙 대조"},
      {"role":"gs-ui-review","assignment":"가방이 가득 찼을 때 취소 동선 확인"}
    ]
  }
}
```

총괄이 실제 화면을 열고 입력을 재현한다. 전문가 호출은 텍스트 기반이며 첨부 이미지나 오디오가 자동 전송되지 않는다. team.context에는 공유 가능한 관찰 기록과 위치만 넣는다. 경로만 받았거나 직접 볼 수 없는 자료는 unknown으로 처리한다. 변경 전 보고서는 통합 후 결과를 보증하지 않는다.

[팀 운영](studio.md)의 status에서 reviews를 확인하고 보고서의 result.checks를 읽는다. 각 항목은 기대값, 관찰값, 증거와 다음 검사를 담는다. 형식 오류는 pending으로 돌아간다. fail이나 unknown이 있으면 accept가 차단된다. 총괄이 수정 후 재검사한 근거는 revise, 반증은 reject로 기록한다. 미해결이면 보류한다. 독립 리뷰는 별도로 진행한다.

## 단독 결과 검사

구조화된 기록이 필요할 때만 각 스킬의 checks 형식으로 JSON을 만든다. 팀 보고서에서는 해당 전문가의 result 객체를 사용한다. 게임 루트에서 `node tools/hfgs/quality-review.mjs gs-consistency report.json`을 실행한다. 종료 코드 0은 모든 항목 pass, 1은 fail 또는 unknown, 2는 형식 또는 입력 오류다. 도구는 기록의 완전성을 검사한다. 증거의 진위와 적용 빌드는 총괄이 직접 대조한다.
