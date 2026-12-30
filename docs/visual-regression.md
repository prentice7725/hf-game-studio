# 기준 화면과 새 촬영본 비교

게임 저장소에 설치한 `tools/hfgs/visual-regression.mjs`로 로컬에서 비교한다. 스튜디오 저장소에서는 `tools/visual-regression.mjs`를 쓴다. 기준 이미지와 결과 폴더는 게임 저장소 밖에 보관한다.

## 기준 고정

기준 PNG와 같은 폴더에 `input.json`을 만든다. 장면·언어·너비·높이 조합이 화면 하나를 식별한다. 같은 장면의 여러 상태는 장면 이름에 상태를 포함한다.

```json
{
  "screens": [{
    "scene": "Camp / Chronicle",
    "locale": "ko",
    "width": 1280,
    "height": 720,
    "file": "camp.png",
    "regions": [{"name":"Shortcut label L","x":24,"y":10,"w":60,"h":32}],
    "allow": [{"name":"Camera","x":300,"y":100,"w":200,"h":180}]
  }]
}
```

- PNG는 8비트 RGB 또는 RGBA 정지 화면이며 파일당 최대 32 MiB다. 경로는 목록 폴더 아래의 상대 경로다.
- 선택 항목인 `regions`는 변경된 부분의 이름을 알려 준다. `allow`는 카메라나 애니메이션처럼 차이를 허용할 부분이다. 사각형은 왼쪽 위 원점의 픽셀 단위다. 화면 전체를 가릴 수 없다.
- 기존 승인 기록을 참조하려면 해당 화면에 `approval` 객체를 추가한다. `verification_id`, `record_sha256`(기존 승인 기록 파일), `image_sha256`(승인된 PNG)에 각각 64자리 소문자 16진수를 넣는다. 기록의 출처와 내용을 먼저 확인한다. 도구는 이미지 해시를 검증하고 기록의 식별자만 연결한다. 이 참조는 사용자 승인 자체를 인증하지 않는다.

```sh
node tools/hfgs/visual-regression.mjs snapshot old/input.json old/baseline.json
```

출력된 SHA-256을 검수 기준과 함께 따로 보관한다. 기준 목록은 입력 옆에 새 파일로 생성된다. 기준 이미지도 그대로 보관한다. 기준을 변경할 때는 새 이름으로 고정하고 허용 영역을 다시 검토한다.

## 변경분 검수

새 촬영 폴더의 `current.json`에는 같은 형식으로 `scene`, `locale`, `width`, `height`, `file`을 적는다. 순서나 파일명은 달라도 된다. 기준에서 정한 영역과 승인 정보는 넣지 않는다. 아래 SHA256은 보관한 값으로 바꾼다.

```sh
node tools/hfgs/visual-regression.mjs compare old/baseline.json SHA256 new/current.json review-01
```

- 새 결과 폴더의 `review.md`에는 변경·신규·누락 화면만 모은다. 비교 그림에서 허용 영역 밖의 달라진 픽셀은 분홍색이다.
- `report.json`에는 전체 집계, 영향 장면, 화면별 SHA-256, 차이 픽셀 수, 허용한 픽셀 수와 변경 경계가 남는다. 픽셀이 같으면 `unchanged`, 허용 영역에서만 다르면 `allowed`다. 승인 근거는 PNG 바이트가 동일한 경우에만 연결된다.
- 종료 코드 0은 변경·신규·누락 없음, 1은 검수 필요, 2는 입력 또는 실행 오류다. 목록에서 빠진 화면은 누락으로 세고 목록에 적은 파일을 읽을 수 없으면 오류로 중단한다. 오류가 나면 부분 결과를 사용하지 말고 새 폴더로 재실행한다.

화면이 동일해도 변경한 소스의 검토는 별도로 진행한다. 비교 결과는 검수 대상을 좁히는 자료다. 작업의 시각 증거, 사용자 확인, 기술 검증, 외부 전송 동의는 기존 절차를 따른다. 도구는 작업 상태를 갱신하거나 외부로 전송하지 않는다.
