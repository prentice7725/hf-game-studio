# 웨이브(여러 작업을 동시에, 시험 중)

리드가 필요할 때 읽는 문서다. 언제나 필요한 것은 [SKILL.md](../../SKILL.md)에 있다. `HFGS`는 스킬 디렉터리, `REPO`는 게임 저장소다.

**읽을 때:** 마일스톤에 서로 기다릴 것이 없는 작업이 둘 이상 있어 동시에 돌리려 할 때, `wave.mjs`가 거절했을 때, 들인 뒤 통합 검사가 실패했을 때.

웨이브는 서로 기다릴 것이 없고 범위가 겹치지 않는 작업의 묶음이다. 작업마다 다른 git 워크트리에서 워커(리드와 같은 모델의 서브에이전트)가 하나씩 맡아 동시에 하고, 다 끝나면 리드가 본 트리로 들인다. 작업 하나하나의 절차(start → 구현 → verify → review → dispose)와 경계는 한 작업씩 할 때와 같다. 배경과 한계는 [docs/design/game-studio-v4-waves.md](../design/game-studio-v4-waves.md)에 있다.

## 쓸 때와 쓰지 않을 때

- **쓴다:** `wave.mjs plan`이 한 웨이브에 두 갈래 이상을 보여 주고, 작업 하나가 몇 분 넘게 걸릴 때.
- **쓰지 않는다:** 작업이 줄줄이 이어질 때(plan이 알려 준다), 작업이 짧아 워크트리 준비(`npm ci`, Godot 첫 임포트)가 더 오래 걸릴 때, 호스트가 리드와 같은 모델로 워커를 띄울 수 없을 때. 그때는 SKILL.md의 "작업마다"대로 본 트리에서 한 작업씩 한다.
- **사용자가 정한다.** 토큰이 워커 수만큼 든다. 마일스톤 승인을 받을 때 웨이브로 돌릴지도 함께 묻는다.

## 절차

1. **의존을 적는다.** 다른 작업의 결과를 읽는 작업은 작업 파일에 `"after": ["<task_id>"]`를 적는다(화면이 읽는 데이터 파일, 불러 쓰는 모듈, 앞 작업의 수치에 맞춰야 하는 데이터). 스크립트가 스스로 아는 것은 둘뿐이다: 쓰는 파일(`scope.paths`·`allow_out_of_scope`)이 겹치는 작업, 다른 작업이 쓰는 파일을 검사 기준으로 삼는 작업. 읽기만 하는 파일은 리드가 적지 않으면 모른다.
2. **나눈다.** `node $HFGS/scripts/wave.mjs plan T1.json T2.json ... --repo $REPO`. 웨이브와 갈래, 기다리는 이유를 보여 주고 상태를 바꾸지 않는다. `[차례로: ...]`로 묶인 갈래는 같은 것(GPU, 에디터, 개발 서버 포트)을 나눠 써서 그 안에서는 차례로 한다.
3. **연다.** 본 트리가 깨끗해야 한다(준비 변경과 앞 웨이브는 커밋돼 있어야 한다. 사용자에게 커밋을 묻는다). `node $HFGS/scripts/wave.mjs open <웨이브의 작업 파일들> --repo $REPO`가 작업마다 워크트리를 만들고 start 명령을 보여 준다. `node_modules`·`.godot`처럼 git이 무시하는 폴더는 워크트리에 없으니, 검사에 필요하면 워커가 start 전에 워크트리 안에서 다시 만든다(open이 명령을 알려 준다).
4. **워커를 띄운다.** 갈래마다 워커 하나를 한꺼번에 띄우고 아래 "워커에게 줄 지시"를 준다. 워커의 모델을 낮춰 지정하지 않는다(리드 모델 하한은 워커에게도 그대로다). 호스트가 워커에게 따로 격리 워크트리를 만들어 주는 기능은 쓰지 않는다(`wave.mjs open`이 만든 것을 쓴다). `asset-pipeline` 갈래(그림·소리)는 사용자가 후보를 골라야 하므로 워커에게 주지 않고 리드가 그 작업의 워크트리에서 직접 한다.
5. **결과를 본다.** 워커가 돌아오면 작업마다 verify 출력, 리뷰 보고서와 처분, "직접 확인" 기준, 보류(hold)한 이유를 리드가 읽는다. 워커의 요약을 믿고 넘기지 않는다. 사람이 볼 것(소리, 보이는 모양)은 워크트리의 결과물과 verify가 남긴 화면 증거 경로를 사용자에게 보여 주고 `consult.mjs dispose`에 `AC=confirmed`로 남긴다.
6. **들인다.** `node $HFGS/scripts/wave.mjs land <작업 파일들> --repo $REPO`. 작업마다 verify 통과, verify 뒤 워크트리 불변, verify 뒤에 한 리뷰(통과했거나 지적을 모두 처분했고 `act`가 남지 않음)를 확인하고, 하나라도 걸리면 아무것도 옮기지 않는다. 모두 맞으면 바뀐 파일을 본 트리로 복사하고(커밋하지 않는다) 합친 트리에서 모든 작업의 검사를 다시 돌린다. 보류한 작업은 빼고 나머지만 들여도 된다.
7. **커밋을 묻고 닫는다.** 통합 검사가 통과하면 사용자에게 커밋을 묻는다. 커밋한 뒤 `node $HFGS/scripts/wave.mjs close <작업 파일들> --repo $REPO`로 워크트리를 지우고 다음 웨이브를 연다.

**웨이브가 열려 있는 동안 리드는 본 트리의 파일을 고치지 않는다.** 들일 때 부딪히고, 커밋 경계가 흐려진다.

## 워커에게 줄 지시

워커는 이 대화를 보지 못하므로 아래를 채워서 그대로 준다.

```text
너는 hf-game-studio 리드의 워커다. 작업 하나를 정해진 워크트리 안에서 끝까지 한다.
- 스킬: <HFGS>/SKILL.md를 읽고 "경계"와 "작업마다"를 따른다.
- 작업 파일: <작업 파일의 절대 경로>
- 워크트리: <wave.mjs open이 알려 준 경로>. 모든 명령의 --repo와 고치는 파일은 이 경로 안이다. 본 저장소(<REPO>)와 다른 워크트리는 읽기만 한다.
- 순서: (필요하면 open이 알려 준 명령으로 node_modules 등을 다시 만든 뒤) task.mjs start → 구현 → task.mjs verify → verify가 출력한 consult.mjs review → 지적마다 consult.mjs dispose. act로 처분한 지적은 고쳐서 다시 verify와 review를 한다.
- 하지 않는 것: git commit·push, wave.mjs 실행, assets.mjs pick, 작업 파일의 범위·수용 기준·검사 고치기.
- 사용자가 정할 일(새 고유명사, verify가 알린 구조 변경의 승인, 설계 문서와 어긋나는 요청, 고칠 수 없는 검사 기준)이 나오면 스스로 정하지 말고 task.mjs hold --reason "<물을 것>"으로 멈춘다.
- 끝나면 알릴 것: verify 통과 여부, 리뷰 보고서 경로와 판정, 지적별 처분, "직접 확인"으로 남은 수용 기준, 보류했으면 그 이유.
```

## 거절 코드

| 코드 | 뜻과 할 일 |
|---|---|
| `WAVE_DIRTY` | 본 트리에 커밋 안 된 변경이 있다. 워크트리는 마지막 커밋에서 만들어지므로 사용자에게 커밋을 묻고 다시 연다 |
| `WAVE_NOT_INDEPENDENT` | 넘긴 작업끼리 기다릴 것이 있다. plan이 나눈 웨이브대로 앞 웨이브를 들이고 커밋한 뒤 연다 |
| `WAVE_DEP_PENDING` | `after`의 작업이 목록에 없고 끝난 기록도 없다. 그 작업을 먼저 하거나 목록에 넣는다 |
| `WAVE_CYCLE` | 작업이 서로를 기다린다. `after`나 범위를 고친다 |
| `WAVE_STALE_WORKTREE`, `WAVE_PATH_TAKEN` | 그 작업의 워크트리 자리에 옛 것이 있다. 확인하고 `close --discard`로 버린 뒤 다시 연다 |
| `LAND_REVIEW` | verify 뒤에 한 리뷰가 없거나, 처분하지 않은 지적이나 `act`가 남았다. 리뷰어를 부를 수 없어 리뷰 없이 들여야 하면 사용자에게 묻고 `--unreviewed "이유"`를 쓴다 |
| `LAND_STALE` | verify 뒤에 워크트리가 바뀌었다. 다시 verify와 review를 한다 |
| `LAND_CONFLICT` | 그 파일이 본 트리에서도 바뀌었다. 본 트리의 변경을 확인하고, 작업을 새 커밋에서 다시 하거나 본 트리 쪽을 되돌린다 |
| `LAND_NOT_WAVE` | 본 트리에서 한 작업이다. 들일 것이 없다 |
| `WAVE_NOT_LANDED`, `WAVE_UNLANDED_CHANGES` | 들이지 않았거나 들인 뒤에 더 바뀐 워크트리다. 지우면 그 변경을 잃으니 들이거나, 버릴 것이면 `close --discard` |

## 통합 검사가 실패하면

따로는 통과한 작업이 합치니 깨진 것이다(의존을 빠뜨렸을 가능성이 크다). 커밋하지 않는다. 한 작업의 문제면 그 작업의 워크트리에서 고쳐 다시 verify·review를 하고 그 작업만 다시 `land` 한다(지난번에 들인 내용을 덮어쓴다). 두 작업에 걸친 문제면 사용자에게 알리고, 들인 것을 커밋한 뒤 고치는 작업을 본 트리에서 따로 하거나 한쪽을 되돌린다(`git status`에 들인 파일이 보인다). 빠뜨린 의존은 작업 파일의 `after`에 적어 둔다.

## M13 병렬 브라우저 검사

같은 Git 저장소의 워크트리들은 검사 실행 한도를 공유한다. 프로젝트 루트에 선택 파일 `hfgs.resources.json`을 두고 워크트리를 열기 전에 커밋한다. 기본값은 브라우저 명령 2개, 빌드 1개, Playwright 명령당 워커 1개다. 각 값은 1~128의 정수다.

```json
{
  "maxBrowserJobs": 2,
  "maxBuildJobs": 1,
  "maxPlaywrightWorkers": 1,
  "commands": {
    "npm --prefix game run smoke": "playwright",
    "npm --prefix game run measure": "browser",
    "node scripts/compile.mjs": "build"
  }
}
```

`task`, `consult`, `wave land` 등 공통 검사 실행기를 거치는 명령에 적용한다. `screenshot.mjs`, `playwright test`, 일반적인 npm의 build·shot·e2e 명령은 자동 분류한다. 별도 래퍼는 작업 계획에 표시된 명령 전체를 `commands`에 적는다. 직접 실행한 터미널 명령에는 이 한도가 적용되지 않는다. 자원이 부족하면 해당 검사만 기다린다. 시간 초과는 `RESOURCE_WAIT_TIMEOUT`으로 차단한다. 강제 종료 후 잠금이 남으면 표시된 위치의 잠금 파일에서 PID를 읽고 해당 검사와 자식이 모두 종료된 것을 확인한 뒤 그 파일만 정리한다. 필수 검사와 통합 후 회귀 검사는 유지한다.

### 스크린샷

기존 프로젝트는 설치된 도구의 로컬 변경을 먼저 확인하고 `node "$HFGS/scripts/setup.mjs" "$REPO" --force`로 도구와 스킬을 갱신한다. 기존 게임의 package.json에는 필요한 스크립트를 직접 추가한다. 새 웹 템플릿에는 `"dev:check": "vite --host 127.0.0.1 --strictPort"`가 있다.

```json
{
  "serve": "npm --prefix prototype run dev:check -- --port {HFGS_PORT}",
  "url": "http://localhost:5173/?seed=demo",
  "selector": "#hud"
}
```

`{HFGS_PORT}`를 실행마다 빈 포트 번호로 바꾸고 URL의 경로와 쿼리를 유지한다. 고정 포트의 기존 스크린샷 작업끼리는 계속 순서대로 실행한다. 서버가 해당 작업에서 시작한 로컬 Node HTTP 서버인지 준비 응답과 브라우저의 페이지 응답에서 확인한다. 다른 실행의 서버, 리디렉션 및 HTTP 오류를 준비 완료로 인정하지 않는다. 서버가 포트를 선점당하면 다른 서버를 종료하지 않고 검사를 실패시킨다. 외부 서버나 Node HTTP 이외의 서버는 자동 식별 대상에서 제외된다. `--serve`로 신원을 증명할 수 없으면 차단한다.

### Playwright

프로젝트 루트의 `playwright.config.mjs` 예시다. 평소 별도 설정이 있다면 `process.env.HFGS_RUN_ID`가 있는 경우에만 이 설정을 선택한다.

```js
import {studioPlaywright} from './tools/hfgs/browser-server.mjs';

export default {
  testDir: './tests',
  ...studioPlaywright('npm --prefix prototype run dev:check -- --port {HFGS_PORT}')
};
```

테스트에서는 `page.goto('/')`처럼 상대 경로를 사용한다. 도우미는 서버와 브라우저에 같은 동적 주소를 전달하고 서버 재사용을 끈다. `globalSetup`은 서버 ID, 워커 수, 프로젝트별 baseURL을 확인한다. 도우미가 설정한 globalSetup과 webServer를 덮어쓰지 않는다. 서버 프로세스는 NODE_OPTIONS를 상속해야 한다.

검사별로 준비 확인과 해당 서버의 실제 문서 응답(브라우저의 Sec-Fetch-Dest가 document인 2xx 응답)이 모두 필요하다. 증거가 없으면 `SERVER_PROOF_MISSING`으로 처리해 통과나 구현 전 실패 근거로 쓰지 않는다. 확인 단위는 명령 한 건이므로 다른 게임이나 다른 서버를 검사하려면 명령을 분리한다. API 전용 테스트처럼 문서를 열지 않는 검사는 이 웹 화면 검사와 분리한다.

## 아직 확인하지 않은 것

스크립트는 테스트와 임시 저장소로 확인했다. 실제 세션에서 워커 여럿으로 마일스톤을 돌려 보지는 않았고, 워크트리마다 Godot을 따로 띄우는 것, Windows의 긴 경로, 리뷰어 CLI를 동시에 여럿 부를 때의 한도도 재지 않았다. 처음 쓸 때는 두 갈래짜리 웨이브로 시작한다.

선택 적용 v1 병렬 쓰기 실험에서는 각 작업에 execution.parallel_write.interface_files로 확정된 인터페이스 문서 경로를 지정한다. 이 파일은 보호 기준이 된다. wave open은 모든 참여 작업에 이 계약이 있어야 하며 겹치는 범위와 공유 씬·잠금 파일·프로젝트 설정을 차단한다. 작업별 격리 워크트리에서 start → verify → evidence → finish를 거쳐 land에서 합친 저장소의 검사를 다시 실행한다.
