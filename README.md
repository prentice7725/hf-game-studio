# hf-game-studio

[English](README.en.md) · [日本語](README.ja.md)

**AI 코딩 도구로 게임을 만들 때 쓰는 스킬입니다.** 자격을 갖춘 호출 모델이 총괄 디렉터를 맡습니다. 목표에 따라 Codex·Claude·Grok·Gemini 전문가를 배정하고 필요하면 통합과 품질을 담당할 부책임자를 1~2명 둡니다. 총괄이 결과를 통합하고 검증까지 책임집니다. [팀 운영과 설정](docs/lead/studio.md)을 참고하세요.

| 일 | 맡는 쪽 |
|---|---|
| 기획, 코드, 수치, 검수 | 총괄이 지휘하는 직무별 전문가 |
| 시나리오, 대사 | Gemini (Argon, Google 계열 리드면 직접 작성) |
| 이미지, 효과음 | [asset-pipeline](https://github.com/prentice7725/asset-pipeline) (ComfyUI 등) |
| 코드 리뷰 | 다른 회사 모델 (기본 Codex, Codex 리드면 Claude) |

다른 AI는 파일을 고치지 못하고 결과만 돌려줍니다. 그림과 소리는 사람이 보고 들어야 채택됩니다.

## 왜 쓰나

AI에게 게임을 맡기면 두 가지가 자주 무너집니다.

1. **"됐습니다"를 믿을 수 없습니다.** 그래서 작업마다 **기계가 돌리는 검사**를 먼저 정하고, 그 검사가 통과해야 끝난 것으로 봅니다.
2. **만들고 나서야 재미없다는 걸 압니다.** 그래서 큰 것을 만들기 전에 **작은 실험**으로 "이 선택이 정말 결과를 바꾸는가"부터 확인합니다(v3, 시험 중).

## 설치

### 배포본으로 설치하거나 업데이트하기

Node.js 24 이상과 Git이 필요합니다. 저장소 루트에서 `npm run distribute -- ../hf-studio-0.2.0`을 실행하거나 GitHub Actions의 hf-game-studio 아티팩트 안에 있는 tar.gz를 풉니다. 새 폴더에 빌드하며 Git이 추적하는 실행 자료를 사용합니다. 아래 명령은 **배포 폴더**에서 실행합니다. 한 호스트에는 한 가지 방식만 사용하세요.

**Codex와 Claude Code의 로컬 플러그인**

```bash
codex plugin marketplace add .
codex plugin add hf-game-studio@hf-studio
```

```bash
claude plugin marketplace add .
claude plugin install hf-game-studio@hf-studio
```

새 세션에서 총괄 스킬과 보조 스킬 17개를 확인합니다. Claude Code에서는 `/hf-game-studio:hf-game-studio`로 호출합니다. 로컬 마켓을 계속 쓰려면 배포 폴더를 보관하세요. 마켓 갱신은 호스트의 플러그인 관리 기능을 사용합니다.

**독립 스킬**

```bash
node portable/hf-game-studio/scripts/install.mjs status codex
node portable/hf-game-studio/scripts/install.mjs install codex
```

마지막 인수는 `codex`, `claude`, `agy`, `gemini` 중 하나입니다. 새 배포본에서 같은 명령의 install을 update로 바꾸면 이전 설치를 `~/.hf-game-studio/backups/<호스트>/`에 보관하고 교체합니다. SHA-256 목록과 일치하지 않는 파일, Git 복제본, 연결 폴더는 교체하지 않습니다. 해시는 손상 확인용이므로 신뢰하는 출처의 배포본을 사용하세요. 프로젝트에 복사한 검사 도구 갱신은 [게임 저장소 준비](docs/lead/setup.md)를 따릅니다. 설치 과정은 모델 자격을 설정하거나 외부 모델을 호출하지 않습니다.

### 소스에서 직접 사용

필요한 것: Node.js 24 이상, Git, 리드로 쓸 도구 하나(Claude Code, Codex, Antigravity, Gemini CLI). 다른 AI는 쓸 것만 깔면 됩니다(`codex`, `claude`, `agy`, asset-pipeline).

Gemini 전문가는 `agy` CLI 또는 Gemini API로 호출합니다. 스킬에 “이번 작업은 Gemini API로 진행해 줘”라고 요청하거나 `HFGS_GEMINI_BACKEND=api`로 지정합니다. 기본값은 `agy`입니다. [경로별 설정](docs/lead/consult.md#gemini-호출-경로)을 참고하세요.

```bash
git clone https://github.com/prentice7725/hf-game-studio.git ~/.claude/skills/hf-game-studio
```

게임 저장소에 깔기:

```bash
node ~/.claude/skills/hf-game-studio/scripts/setup.mjs <게임 저장소>
```

설계 문서 뼈대(`design/`), 검사 도구(`tools/hfgs/`), 보조 스킬(기본 `.claude/skills/gs-*`, `--host`에 따라 달라짐)이 생깁니다. 있는 파일은 덮어쓰지 않습니다.

- [UI 컴포넌트와 Showcase](docs/lead/visual.md#ui-showcase)를 설치하려면 `--ui`. 설치 후 `ui/index.html`을 연다.
- 웹 프로토타입(Phaser 4)도 깔려면 `--phaser`
- Godot 4.7 본편도 깔려면 `--godot`

### Claude Code가 아닌 도구에서

스킬을 그 도구의 스킬 폴더에 받고, `HFGS_HOST`로 리드가 누구인지 알려 줍니다(Claude Code는 자동으로 압니다).

| 리드 | 스킬을 받는 곳 | 환경변수 | 설치 |
|---|---|---|---|
| Codex | `~/.codex/skills/hf-game-studio` | `HFGS_HOST=codex` | `setup.mjs <게임 저장소> --host=codex` |
| Antigravity | `~/.gemini/config/skills/hf-game-studio` | `HFGS_HOST=agy`, `HFGS_HOST_MODEL=<모델 ID>` | `setup.mjs <게임 저장소> --host=agy` |
| Gemini CLI | `~/.gemini/skills/hf-game-studio` | `HFGS_HOST=gemini` | `setup.mjs <게임 저장소> --host=gemini` |

리드에 따라 리뷰어와 글 담당이 달라집니다. Codex가 리드면 Claude가 리뷰하고, Antigravity나 Gemini CLI가 리드면 글을 리드가 직접 씁니다. `HFGS_HOST_MODEL`에 실제 모델을 지정해야 합니다. Claude Opus·Fable, GPT Sol·Astra, Gemini Neon·Carbon만 총괄할 수 있습니다. 자세한 것은 [SKILL.md](SKILL.md)의 "호스트"에 있습니다. 실제 세션으로 돌려 본 것은 Claude Code 리드뿐입니다.

## 쓰는 법

설치된 메인 스킬을 대화에서 호출합니다. Codex에서 다음처럼 요청할 수 있습니다.

- `$hf-game-studio 인벤토리 개편을 맡아 줘. UI와 시스템 설계, 구현, QA를 나눠 맡기고 최종 결과까지 검증해 줘.`
- `$hf-game-studio UI 쇼케이스 보여줘` — 게임 저장소 없이 기본 예시를 볼 수 있습니다.
- `$hf-game-studio 현재 웹 목업에 게이지와 다이얼을 붙여 줘` — 리드가 필요한 라이브러리를 연결하고 조작을 확인합니다.
- `$hf-game-studio 이 프로젝트에 UI 쇼케이스를 추가해 줘` — 현재 프로젝트에 예시 화면도 포함합니다.

- `$hf-game-studio 셰이더, VFX, 모션 샘플의 진행 과정을 보여줘` — Godot으로 효과별 5개 시점을 렌더링합니다.
- `$hf-game-studio 수치 모델 두 개를 같은 벡터로 비교하고 실패한 사례를 재현해 줘` — 케이스별 결과와 오차를 확인합니다.

메인 스킬이 [UI](skills/gs-ui/SKILL.md), [셰이더](skills/gs-shader/SKILL.md), [VFX](skills/gs-vfx/SKILL.md), [모션](skills/gs-motion/SKILL.md), [시뮬레이션](skills/gs-simulation/SKILL.md) 중 요청에 맞는 절차를 읽습니다. 게임 저장소에 보조 스킬이 설치된 경우 `$gs-ui`로 호출할 수도 있습니다. 위 설치 명령은 수동으로 준비할 때 사용합니다.

다른 게임 작업도 말로 요청할 수 있습니다.

- "용병 데이터 첫 항목 만들어 줘"
- "계약 게시판 화면 프로토타입 만들어 줘"
- "주인공 초상화 후보 세 장 뽑아 줘"

리드가 알아서 아래 순서를 밟습니다.

```text
작업 정의 → 검사가 먼저 실패하는지 확인 → 구현 → 검사 통과 확인 → 다른 AI가 리뷰 → (그림·소리는) 사람이 승인
```

### 여러 작업을 동시에 (v4 초안, 시험 중)

서로 기다릴 것이 없는 작업이 여럿이면 "웨이브로 돌려 줘"라고 하면 됩니다. 리드가 작업을 웨이브로 나누고, 작업마다 따로 둔 작업 폴더(git 워크트리)에서 리드와 같은 모델의 워커가 동시에 만든 뒤, 검사와 리뷰가 끝난 것만 본 저장소로 들입니다. 그림·소리처럼 사람이 골라야 하는 일은 차례로 합니다. 토큰이 워커 수만큼 더 들고, 실제 세션으로는 아직 돌려 보지 않았습니다. 자세한 것은 [docs/lead/waves.md](docs/lead/waves.md)에 있습니다.

### 실험 (v3, 시험 중)

| 스킬 | 하는 일 |
|---|---|
| `/gs-inspect` | 설계 문서와 코드를 대조해 어긋난 곳과 다음에 확인할 질문을 냄 |
| `/gs-visual-review` | 화면의 시선 유도와 장면 판독성 |
| `/gs-ui-review` | 입력 동선과 오류 복구 |
| `/gs-playtest` | 선택과 실패 후 복귀 재현 |
| `/gs-consistency` | 규칙별 문서·데이터·구현·실행 대조 |
| `/gs-asset-audit` | 파일 규격·사용처·출처 감사 |
| `/gs-research` | 비슷한 게임이 그 문제를 어떻게 풀었는지 출처와 함께 조사 |
| `/gs-experiment` | 질문 하나를 실험 카드로 만들고, 가설·틀렸다고 볼 조건·측정을 구현 전에 적음 |

실험은 싼 것부터 합니다. 시뮬레이션으로 답이 나오면 화면을 만들지 않습니다.

```text
시뮬레이션 → 웹 프로토타입 → Godot 본편
```

## 지켜지는 규칙

- **검사는 먼저 실패해야 합니다.** 손대기 전에 이미 통과하는 검사는 아무것도 확인하지 못하므로 `task.mjs start`가 거절합니다.
- **검사 기준은 못 고칩니다.** 스키마, 애셋 규격, 용어집을 작업 도중 바꾸면 `task.mjs verify`가 실패합니다.
- **정한 범위 밖 파일을 고치면 `task.mjs verify`가 실패합니다.**
- **리뷰어는 작성자의 설명을 받지 않습니다.** 바뀐 코드와 검사 결과만 보고 판정합니다.
- **실험의 문턱은 만들기 전에 적고, 결과를 보고 바꾸지 않습니다.**

## 더 읽을 것

- [docs/reference.md](docs/reference.md): 파일 구성, 작업 파일 필드, 작업 종류, 애셋·Godot 절차, 주의할 점
- [SKILL.md](SKILL.md): 리드가 언제나 따르는 경계와 절차. 상황별 상세는 [docs/lead/](docs/lead/)에 있고 리드가 필요할 때 읽습니다
- [docs/design/game-studio-v2.md](docs/design/game-studio-v2.md), [game-studio-v3.md](docs/design/game-studio-v3.md): 설계 배경과 실측 기록

## 테스트

```bash
npm test
```

## 라이선스

MIT. 가져온 부분의 출처는 [NOTICE.md](NOTICE.md)에 있습니다.

## 장르별 프로토타입

`$hf-game-studio 꽃시장 경영 프로토타입을 만들고 두 판매 전략을 비교해 줘`처럼 요청합니다. [탐험·경영·카드 조합 템플릿](docs/lead/genres.md)은 설치 없이 브라우저에서 플레이하며 같은 규칙으로 시드별 결과를 비교합니다. [UI 쇼케이스](templates/ui/index.html)에는 12종, [Godot 효과](docs/lead/effects.md)에는 6종이 있습니다.
