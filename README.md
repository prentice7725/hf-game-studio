# hf-game-studio

[English](README.en.md) · [日本語](README.ja.md)

**AI 코딩 도구로 게임을 만들 때 쓰는 스킬입니다.** 지금 쓰는 도구(Claude Code, Codex, Antigravity, Gemini CLI)의 모델이 리드가 되어 기획과 코드를 직접 맡고, 다른 AI는 잘하는 일에만 부릅니다.

| 일 | 맡는 쪽 |
|---|---|
| 기획, 코드, 수치, 검수 | 리드(지금 쓰는 도구의 모델) |
| 시나리오, 대사 | Gemini (Argon, Google 계열 리드면 직접 작성) |
| 이미지, 효과음 | [asset-pipeline](https://github.com/prentice7725/asset-pipeline) (ComfyUI 등) |
| 코드 리뷰 | 다른 회사 모델 (기본 Codex, Codex 리드면 Claude) |

다른 AI는 파일을 고치지 못하고 결과만 돌려줍니다. 그림과 소리는 사람이 보고 들어야 채택됩니다.

## 왜 쓰나

AI에게 게임을 맡기면 두 가지가 자주 무너집니다.

1. **"됐습니다"를 믿을 수 없습니다.** 그래서 작업마다 **기계가 돌리는 검사**를 먼저 정하고, 그 검사가 통과해야 끝난 것으로 봅니다.
2. **만들고 나서야 재미없다는 걸 압니다.** 그래서 큰 것을 만들기 전에 **작은 실험**으로 "이 선택이 정말 결과를 바꾸는가"부터 확인합니다(v3, 시험 중).

## 설치

필요한 것: Node.js 24 이상, Git, 리드로 쓸 도구 하나(Claude Code, Codex, Antigravity, Gemini CLI). 다른 AI는 쓸 것만 깔면 됩니다(`codex`, `claude`, `agy`, asset-pipeline).

글쓰기는 `agy` 없이 Vertex AI를 직접 불러도 됩니다(`--writer vertex`). 서비스 계정 키 JSON을 `GOOGLE_APPLICATION_CREDENTIALS`로 가리키면 되고, 자세한 것은 [docs/lead/consult.md](docs/lead/consult.md)의 "Vertex AI로 직접 쓰기"에 있습니다.

```bash
git clone https://github.com/prentice7725/hf-game-studio.git ~/.claude/skills/hf-game-studio
```

게임 저장소에 깔기:

```bash
node ~/.claude/skills/hf-game-studio/scripts/setup.mjs <게임 저장소>
```

설계 문서 뼈대(`design/`), 검사 도구(`tools/hfgs/`), 보조 스킬(기본 `.claude/skills/gs-*`, `--host`에 따라 달라짐)이 생깁니다. 있는 파일은 덮어쓰지 않습니다.

- 웹 프로토타입(Phaser 4)도 깔려면 `--phaser`
- Godot 4.7 본편도 깔려면 `--godot`

### Claude Code가 아닌 도구에서

스킬을 그 도구의 스킬 폴더에 받고, `HFGS_HOST`로 리드가 누구인지 알려 줍니다(Claude Code는 자동으로 압니다).

| 리드 | 스킬을 받는 곳 | 환경변수 | 설치 |
|---|---|---|---|
| Codex | `~/.codex/skills/hf-game-studio` | `HFGS_HOST=codex` | `setup.mjs <게임 저장소> --host=codex` |
| Antigravity | `~/.gemini/config/skills/hf-game-studio` | `HFGS_HOST=agy`, `HFGS_HOST_MODEL=<모델 ID>` | `setup.mjs <게임 저장소> --host=agy` |
| Gemini CLI | `~/.gemini/skills/hf-game-studio` | `HFGS_HOST=gemini` | `setup.mjs <게임 저장소> --host=gemini` |

리드에 따라 리뷰어와 글 담당이 달라집니다. Codex가 리드면 Claude가 리뷰하고, Antigravity나 Gemini CLI가 리드면 글을 리드가 직접 씁니다. `HFGS_HOST_MODEL`을 지정하면 호스트별 최상위 모델(Claude Opus·Codex Sol·Gemini Neon 이상) 미만은 작업 시작을 거절합니다. 자세한 것은 [SKILL.md](SKILL.md)의 "호스트"에 있습니다. 실제 세션으로 돌려 본 것은 Claude Code 리드뿐입니다.

## 쓰는 법

게임 저장소에서 리드 도구(Claude Code 등)를 열고 말로 시키면 됩니다. 예:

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
