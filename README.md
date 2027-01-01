# hf-game-studio

[English](README.en.md) · [日本語](README.ja.md) · [변경 내역](CHANGELOG.md)

hf-game-studio는 게임 아이디어를 기획서와 작업 계획으로 정리하고, 구현한 기능이 계획대로 동작하는지 확인하는 AI 코딩 스킬입니다. 기존 게임에서는 한 화면이나 규칙 하나부터 맡길 수 있습니다.

예를 들어 Codex에서 이렇게 시작해 보세요.

> $hf-game-studio 분실물을 살펴보고 주인에게 돌려주는 게임을 만들고 싶어. 첫날에 물건 하나를 조사하고 돌려주는 과정까지 기획해 줘. 작업별로 완료 기준을 적고 구현 전에 계획을 보여 줘.

먼저 기획서(GDD)에서 플레이어가 할 일을 확인하세요. 작업 카드에는 바꿀 파일과 완료 기준, 확인 방법이 담깁니다. 첫날을 끝까지 플레이할 수 있는지, 물건을 돌려준 뒤 다시 불러와도 결과가 유지되는지처럼 직접 확인할 수 있는 기준이 좋습니다.

## 설치

Node.js 24 이상과 Git, 그리고 Codex·Claude Code·Antigravity·Gemini CLI 중 하나가 필요합니다. 설치 중에는 외부 모델을 호출하지 않습니다.

### 1. 배포 폴더 준비

```bash
git clone https://github.com/prentice7725/hf-game-studio.git
cd hf-game-studio
npm run distribute -- ../hf-studio-0.8.1
cd ../hf-studio-0.8.1
```

GitHub Actions에서 `hf-game-studio` 아티팩트를 받았다면 그 안의 `tar.gz`를 풀고 배포 폴더로 이동하세요. 아래 명령은 모두 배포 폴더에서 실행합니다.

### 2. 사용할 도구에 한 가지 방식으로 설치

**Codex 플러그인**

```bash
codex plugin marketplace add .
codex plugin add hf-game-studio@hf-studio
```

**Claude Code 플러그인**

```bash
claude plugin marketplace add .
claude plugin install hf-game-studio@hf-studio
```

로컬 마켓을 계속 쓰려면 배포 폴더를 보관하세요. 업데이트는 각 도구의 플러그인 관리자에서 진행합니다.

**독립 스킬**

```bash
node portable/hf-game-studio/scripts/install.mjs status codex
node portable/hf-game-studio/scripts/install.mjs install codex
```

마지막 인수로 `codex`, `claude`, `agy`(Antigravity), `gemini` 중 하나를 지정하세요. 업데이트할 때는 새 배포본에서 `install`을 `update`로 바꿔 실행합니다. 설치 도구는 기존 설치를 백업하며, 수정된 파일이나 Git 복제본, 연결된 폴더는 덮어쓰지 않습니다.

### 3. 게임 저장소에서 새 세션 열기

Codex에서는 `$hf-game-studio`, Claude Code에서는 플러그인이면 `/hf-game-studio:hf-game-studio`, 독립 스킬이면 `/hf-game-studio`로 시작하세요. 도구나 모델을 자동으로 찾지 못하면 [호스트 설정](docs/lead/hosts.md)을 확인하세요.

기존 게임이라면 먼저 [저장소 준비 절차](docs/lead/setup.md)에 따라 `design/`과 `tools/hfgs/`를 확인하세요. 준비 과정에서 추가된 파일은 첫 작업 전에 검토하고 별도로 커밋하세요.

## 구현부터 완료까지

1. **작업 시작** — `task.mjs start`가 작업 범위와 수용 기준을 기록하고 변경 전 검사를 실행합니다. Codex의 기본 모드인 HYBRID에서는 위험도에 따라 총괄이 직접 구현하거나 서브에이전트에 맡깁니다.
2. **결과 확인** — `verify`가 변경 범위와 검사 결과를 확인합니다. 화면이나 조작감처럼 자동 검사만으로 판단하기 어려운 항목은 `evidence`로 같은 검증본에 기록합니다.
3. **검토와 완료** — `finish`가 해당 검증본에 필요한 검사, 검토, 사용자 확인이 모두 끝났는지 판정합니다. [작업 카드 작성과 실행](docs/lead/task.md)에서 명령 예시를 볼 수 있습니다.

**외부 리뷰 전에 멈추려면** Codex에서 `verify`와 `evidence`에 `--local-only`를 붙이세요. `consult.mjs prepare`로 수신 모델과 보낼 자료를 확인한 뒤 승인된 범위와 예산 안에서 `send`를 실행합니다. 이 옵션은 해당 명령의 자동 리뷰만 건너뜁니다. 필수 검토는 그대로 남고 검사 스크립트의 네트워크 사용도 제한하지 않습니다. 외부 호출에는 비용이 들 수 있으며, 그림이나 소리를 게임에 채택하는 승인과 외부 전송 동의는 별개입니다.

## 작업별 안내

| 하고 싶은 일 | 안내 |
| --- | --- |
| 레퍼런스와 플레이테스트 결과를 기획에 반영하기 | [컨셉과 작업 계획](docs/lead/concept.md) · [실험](docs/lead/experiments.md) · [기획 결정 이력](docs/decisions.md) |
| 구현을 나누고 진행 상황 확인하기 | [전문가 팀](docs/lead/studio.md) · [Codex 연속 실행](docs/lead/persistent.md) · [멀티세션](docs/lead/sessions.md) · [대시보드](docs/dashboard.md) |
| 이미지와 소리 후보를 비교하고 채택하기 | [에셋 제작과 반입](docs/lead/assets.md) |
| 게임을 실행하고 변경 전후 비교하기 | [Godot](docs/lead/godot.md) · [웹](docs/lead/web.md) · [화면 회귀](docs/visual-regression.md) · [게임과 봇 대조](docs/runtime-parity.md) |
| 저장과 플레이 결과 확인하기 | [저장·데이터 검사](docs/game-audit.md) · [플레이 증거](docs/play-evidence.md) · [마일스톤](docs/milestones.md) |
| 외부 검토 범위와 권한 설정하기 | [검토 절차](docs/lead/consult.md) · [전결과 전송 동의](docs/lead/review-policy.md) |

[명령어 찾아보기](docs/reference.md) · [MIT 라이선스](LICENSE) · [고지 사항](NOTICE.md)
