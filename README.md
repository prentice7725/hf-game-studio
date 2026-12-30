# hf-game-studio

[English](README.en.md) · [日本語](README.ja.md)

**AI 코딩 도구로 게임을 만들 때 쓰는 스킬입니다.** 자격을 갖춘 호출 모델이 총괄 디렉터를 맡습니다. 직접 구현하거나 HYBRID 배정에 따라 호스트 서브에이전트에 위임합니다. STUDIO를 선택하면 승인된 예산으로 전문가 팀을 가동합니다. 총괄이 결과를 통합하고 검증까지 책임집니다. [팀 운영과 설정](docs/lead/studio.md)을 참고하세요.

[0.7.0 변경 내역](CHANGELOG.md) · [명령과 작업 흐름](docs/reference.md) · [실험 실행](docs/lead/experiments.md) · [외부 검토](docs/lead/consult.md)

[로컬 검증과 발송 분리](docs/lead/consult.md#로컬-검증과-발송을-나누기) · [Godot C# 검사](docs/lead/godot.md) · [등록 전 카드 검사](docs/lead/sessions.md#등록-전-카드-검사) · [실게임과 봇 비교](docs/runtime-parity.md) · [화면 변경 검수](docs/visual-regression.md) · [플레이 증거 등급](docs/play-evidence.md) · [마일스톤 대조](docs/milestones.md) · [멀티세션 대시보드](docs/dashboard.md) · [결정 이력](docs/decisions.md) · [저장·데이터 감사](docs/game-audit.md)

**Claude Code**에서는 `/hf-game-studio` 또는 개별 설치한 `/gs-playtest`처럼 호출합니다. 현재 세션의 모델을 자동으로 확인하며, 감지가 안 되면 실제 모델을 `HFGS_HOST_MODEL`에 지정합니다. [호스트별 설정과 장시간 작업](docs/lead/hosts.md) · [Claude MCP 승인](docs/lead/assets.md#claude-code-mcp)

| 일 | 맡는 쪽 |
|---|---|
| 기획, 코드, 수치, 검수 | 총괄이 직접 구현하거나 계약에 따라 위임한 뒤 검증 |
| 시나리오, 대사 | Gemini (Argon, Google 계열 리드면 직접 작성) |
| 이미지, 효과음 | [asset-pipeline](https://github.com/prentice7725/asset-pipeline) (ComfyUI 등) |
| 코드 리뷰 | 다른 회사 모델 (기본 Codex, Codex 리드면 Claude) |

다른 AI는 파일을 고치지 못하고 결과만 돌려줍니다. 그림과 소리는 사람이 보고 들어야 채택됩니다.

## 단일 모델 실행 계약 v1 (선택 적용)

작업 파일에 `"execution": {"version":1,"mode":"STANDARD","review":"self"}`를 추가하면 현재 세션이 직접 구현·검사·자체 검토를 수행합니다. DIRECT와 STANDARD의 기본 추가 모델 호출은 0회이며, 별도 검토는 실행 계약에 명시할 수 있습니다. `task.mjs finish`는 자동 검사와 현재 검증본에 연결된 화면 관찰·사용자 확인·검토 증거로 완료 여부를 판정합니다.

EXPERIMENT는 보호된 실험 카드와 별도 가설 판정을 사용하며, STUDIO는 명시적 역할과 추가 호출 예산을 요구합니다. 실험적인 병렬 쓰기는 독립 Git 워크트리에서 확정된 인터페이스를 보호하고 통합 검사를 수행합니다.

[실행 계약](docs/lead/task.md#실행-계약-v1) · [인벤토리 검증 예제](examples/vnext-inventory/README.md)

## 컨셉에서 GDD와 작업 계획 만들기

`$hf-game-studio 전투 없이 3D 유품을 조사하고 분류하는 차분한 게임의 GDD와 작업 계획을 만들어 줘`

```sh
node scripts/concept.mjs "전투 없이 3D 유품을 조사하고 분류하는 차분한 게임" --repo ../my-game
```

장르·경험·메커닉 관계에서 첫 플레이 구간을 정하고 의존성과 금지 조건을 검사합니다. 기존 게임 저장소 옆에 GDD와 HYBRID 카드, 순차·병렬 계획을 생성합니다. 기획은 로컬에서 동작합니다. 실제 연속 실행은 Codex 퍼시스턴스 모드에서 한 계획의 범위와 예산을 승인한 뒤 시작합니다. [입력 예시와 실행 절차](docs/lead/concept.md)

### 레퍼런스 지식 그래프

`$hf-game-studio 문라이터의 전리품 선별과 판매 결정을 조사하고, 독창적인 산골 상점 게임의 GDD와 작업 계획에 활용해 줘`

`gs-research`가 웹에서 확인한 결정 구조를 출처가 있는 조사 노트로 남깁니다. 게임·장르·메커닉별로 관계를 등록하면 이후 컨셉 기획에서 관련 가설과 작업을 추천합니다. 초기 사례는 Stardew Valley, Slay the Spire, Moonlighter입니다. [등록·검색과 적용 기준](docs/lead/concept.md#레퍼런스-조사와-재사용)을 참고하세요.

### 플레이 경험 의미 검색

장르를 몰라도 “배에 실을 공간이 모자라 무엇을 남겨두고 갈지 결정하고 싶어”처럼 플레이어의 고민을 입력할 수 있습니다. 한 번 설치하면 컨셉 기획에서 다국어 E5를 로컬로 실행합니다. 검색 결과와 출처가 GDD, 작업 카드와 플레이테스트 질문에 연결됩니다.

```sh
node scripts/setup-semantic.mjs
node scripts/references.mjs search "서로 다른 마법을 엮었더니 예상치 못한 시너지가 터지는 쾌감"
```

설치하지 않은 환경에서는 M6 검색을 유지합니다. [설치·선정 기준과 사용법](docs/lead/concept.md#플레이-경험-의미-검색)

### 플레이테스트와 설계 판정 재사용

플레이 보고서, 현재 검증본의 관찰 기록, 판정이 끝난 실험 카드를 `scripts/lessons.mjs`로 등록하면 다음 게임의 GDD와 작업 계획에서 관련 사례를 찾습니다. 실패 조건은 회귀 검사에, 사람의 평가는 새로운 플레이 질문에 연결합니다. [등록 예시와 공유 범위](docs/lead/concept.md#이전-플레이와-실험-결과)를 참고하세요.

### 결과 자동 정리와 일괄 승인

새 통합 작업의 플레이 증거와 학습 설정이 있는 실험의 결과를 기록하면 검증된 결과를 자동으로 요약합니다. 독립 보고서와 종료된 실험은 `lessons.mjs collect`로 함께 처리할 수 있습니다. 판정 유보, 해석이 필요한 실험, 분류 누락, 상충하는 결과만 모아 검토합니다. 대기 중인 항목은 다음 기획에 반영하지 않습니다. [자동 수집 설정과 승인 방법](docs/lead/concept.md#종료-시-자동-정리와-일괄-검토)

### 설계 패턴 신뢰도

같은 장르·메커닉·가설의 검증 기록을 묶어 다음 GDD와 작업 계획을 만들 때마다 신뢰도를 갱신합니다. 반복 재현된 가설은 기준안으로, 반례가 있는 가설은 비교 검증 대상으로 제안합니다. `node scripts/lessons.mjs patterns`로 근거를 확인할 수 있습니다. [계산 방식과 적용 기준](docs/lead/concept.md#설계-패턴-신뢰도)

### Multi-Session Studio

같은 게임에 여러 Codex 퍼시스턴스 세션이 참여할 수 있습니다. 총괄이 역할별 범위와 예산, 로컬 통합 계획을 승인받아 등록하면 새 세션에서는 “아트 담당으로 참여해 줘”처럼 역할만 알려 주세요. 총괄이 종료돼도 담당자는 자기 작업을 검증하고 통합할 수 있습니다. 공용 작업표에는 의존 관계, 질문, 인수인계 메모가 남습니다. [시작과 담당 교체](docs/lead/sessions.md)

### 프로젝트 전결

Codex 퍼시스턴스에서 프로젝트별로 한 번 승인한 로컬 작업은 다음 페이즈나 새 세션에서도 다시 묻지 않습니다. 총괄이 없어도 담당자가 승인된 검사와 검토를 마치면 로컬에 통합합니다. 범위를 벗어난 카드는 따로 보류하고 독립 작업은 계속합니다. `sessions.mjs history`로 사용 이력을 확인하고 `revoke`로 철회할 수 있습니다. [설정과 사용 방법](docs/lead/sessions.md#프로젝트-전결)

### 병렬 브라우저 검사

여러 워크트리에서 스크린샷과 Playwright 검사를 실행할 때 작업별 포트를 배정하고 해당 서버에 접속했는지 확인합니다. 프로젝트별로 브라우저 검사와 빌드의 동시 실행 수를 제한할 수 있습니다. 기존 프로젝트는 설치된 검사 도구와 Playwright 설정을 갱신해 주세요. [설정과 이전 방법](docs/lead/waves.md#병렬-브라우저-검사)

### 공용 파일 관리와 웨이브 전결

`design/wave.json`에서 파일별 담당을 지정합니다. 번역·아이템·시나리오 조각을 병렬로 작성하면 합본 담당 작업이 시작될 때 JSON을 자동으로 합칩니다. 일반 웨이브도 별도로 승인한 범위에서 검증을 마친 작업을 순서대로 로컬에 커밋할 수 있습니다. 충돌이나 승인 대기가 있는 카드만 보류합니다. [설정과 전결 절차](docs/lead/waves.md#공용-파일과-일반-웨이브-전결)

### Claude·Codex 공유 작업표

이미 열린 Claude Code와 Codex 세션이 같은 게임에서 역할별로 작업할 수 있습니다. 총괄이 한 웨이브를 등록하면 각 세션은 `board.mjs join 역할`로 작업트리를 배정받고, 총괄이 자리를 비워도 검증과 보고를 이어갑니다. 총괄은 보고된 검증본만 선택해 통합합니다. 퍼시스턴스 실행은 계속 Codex 전용입니다. [공유 작업표 사용법](docs/lead/sessions.md#claudecodex-공유-작업표)

### 외부 정본 관리

게임 저장소의 `design/sources.json`에 Markdown 또는 Google 문서를 등록하고 작업 카드에서 `{"ref":"combat"}`처럼 재사용합니다. 원본 버전과 발췌본 해시를 확인해 오래된 기준으로 작업을 완료하는 일을 막습니다. Drive 조회는 명시적으로 실행하며 외부 검토에는 별도 승인한 절만 전달합니다. [등록과 동기화 방법](docs/lead/task.md#외부-정본-관리)

### 저장 공간 자동 관리

게임 저장소에서 `node "$HFGS/scripts/storage.mjs" clean --dry-run`으로 정리 후보·보류 사유·회수 예상량을 먼저 확인합니다. 기존 파일은 목록별 승인 후 처리하며, 새 작업에 적용하는 자동 정리는 프로젝트별로 켜고 끌 수 있습니다. [보존 기간과 권한 설정](docs/lead/sessions.md#저장-공간-관리)

### 프로젝트 외부 리뷰 전결

Codex는 전결 검토 전에 수신 모델·파일 지문·전송 범위·잔여 예산을 확인하고 [심사용 증명서](docs/lead/review-policy.md#codex-전결-심사용-증명서)를 제시합니다.

`task.mjs reconcile`로 기존 검증과 사용자 확인을 외부 호출 없이 다시 판정합니다. 새 작업의 `execution.approvals`에 승인 대상과 사용 범위를 지정하면 같은 프로젝트의 다른 세션에서도 지문을 확인해 재사용할 수 있습니다. [승인 등록·철회와 기존 작업 복구](docs/lead/task.md#승인과-재판정) · [구조화 검토](docs/lead/consult.md#구조화-검토)

검증본이 바뀌어도 전결 범위 안에서 전송 동의를 다시 묻지 않습니다. 검사 스크립트만 수정했다면 이전 화면과 PNG 채택 기록을 해시로 대조해 재사용합니다. [재사용 조건과 재개 방법](docs/lead/review-policy.md#검증본-변경과-자료-재사용)

한 번 승인한 수신처·모델·자료 범위와 예산을 같은 프로젝트의 세션과 작업트리가 공유합니다. 예시 정책은 하루 100회, 월 2,000회, 작업당 3회까지 허용합니다. 검증과 증거 등록 후 자동 리뷰를 실행하고 중복 호출을 막습니다. 기본은 비활성이며 Gemini API는 별도 승인이 필요합니다. [전결 설정과 철회](docs/lead/review-policy.md#프로젝트-외부-리뷰-전결)

## 문샷 기획

`$gs-moonshot 가방이 가득 찼을 때 버릴 물건을 고르는 재미를 세 가지 방식으로 바꿔 줘`처럼 요청합니다. 기존 선택을 깊게 만드는 **10X**, 핵심 규칙을 뒤집는 **Moonshot**, 제작 제약 하나를 풀어 보는 **Impossible**을 비교합니다.

[팀 배정](docs/lead/studio.md#문샷-기획과-반론)에서는 `moonshot-director`가 먼저 제안하고 `devils-advocate`가 각 안의 반례와 판단을 바꿀 증거를 제시합니다. 반론만 실패하면 기존 제안을 재사용합니다. 단독 검토에서는 한 모델이 두 관점을 비교합니다. 실험까지 요청하면 총괄이 검증할 가설을 고르고 `gs-experiment`로 연결합니다.

## Dream Loop

`$gs-dream-loop 목표 이미지와 현재 게임 화면을 같은 카메라에서 비교해 줘`처럼 요청합니다. 목표 이미지·시점·반복 한도를 먼저 승인하고, 실제 게임 캡처를 독립 Codex 세션에서 비교합니다. 화면별 점수와 FPS 기준을 확인하고 수정한 빌드에서 다시 캡처합니다. [실행 절차와 Blender → Godot 예제](docs/dream-loop.md)

## 왜 쓰나

AI에게 게임을 맡기면 두 가지가 자주 무너집니다.

1. **"됐습니다"를 믿을 수 없습니다.** 그래서 작업마다 **기계가 돌리는 검사**를 먼저 정하고, 그 검사가 통과해야 끝난 것으로 봅니다.
2. **만들고 나서야 재미없다는 걸 압니다.** 그래서 큰 것을 만들기 전에 **작은 실험**으로 "이 선택이 정말 결과를 바꾸는가"부터 확인합니다(v3, 시험 중).

## 설치

### 배포본으로 설치하거나 업데이트하기

Node.js 24 이상과 Git이 필요합니다. 저장소 루트에서 `npm run distribute -- ../hf-studio-0.7.0`을 실행하거나 GitHub Actions의 hf-game-studio 아티팩트 안에 있는 tar.gz를 풉니다. 새 폴더에 빌드하며 Git이 추적하는 실행 자료를 사용합니다. 아래 명령은 **배포 폴더**에서 실행합니다. 한 호스트에는 한 가지 방식만 사용하세요.

**Codex와 Claude Code의 로컬 플러그인**

```bash
codex plugin marketplace add .
codex plugin add hf-game-studio@hf-studio
```

```bash
claude plugin marketplace add .
claude plugin install hf-game-studio@hf-studio
```

새 세션에서 총괄 스킬과 보조 스킬 21개를 확인합니다. Claude Code에서는 `/hf-game-studio:hf-game-studio`로 호출합니다. 로컬 마켓을 계속 쓰려면 배포 폴더를 보관하세요. 마켓 갱신은 호스트의 플러그인 관리 기능을 사용합니다.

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
- [웹 본편](docs/lead/web.md)은 2D `--game=phaser`, 3D `--game=babylon`으로 `game/`에 설치한다.
- Godot 4.7 본편도 깔려면 `--godot`

### Claude Code가 아닌 도구에서

스킬을 그 도구의 스킬 폴더에 받고, `HFGS_HOST`로 리드가 누구인지 알려 줍니다(Claude Code와 Codex는 자동 감지 가능).

| 리드 | 스킬을 받는 곳 | 환경변수 | 설치 |
|---|---|---|---|
| Codex | `~/.codex/skills/hf-game-studio` | 세션 자동 감지 또는 `HFGS_HOST=codex` | `setup.mjs <게임 저장소> --host=codex` |
| Antigravity | `~/.gemini/config/skills/hf-game-studio` | `HFGS_HOST=agy`, `HFGS_HOST_MODEL=<모델 ID>` | `setup.mjs <게임 저장소> --host=agy` |
| Gemini CLI | `~/.gemini/skills/hf-game-studio` | `HFGS_HOST=gemini` | `setup.mjs <게임 저장소> --host=gemini` |

리드에 따라 리뷰어와 글 담당이 달라집니다. Codex가 리드면 Claude가 리뷰하고, Antigravity나 Gemini CLI가 리드면 글을 리드가 직접 씁니다. Codex는 현재 스레드의 세션 기록에서 총괄 모델을 확인합니다. 자동으로 확인할 수 없는 경우 `HFGS_HOST_MODEL`에 실제 모델을 지정합니다. Claude Opus·Fable, GPT Sol·Astra, Gemini Neon·Carbon만 총괄할 수 있습니다. 자세한 것은 [SKILL.md](SKILL.md)의 "호스트"에 있습니다. Codex 전문가의 파일 읽기는 `node scripts/studio.mjs smoke codex`로 확인할 수 있습니다. 실제 호출 비용이 발생할 수 있습니다.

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

### 여러 작업을 동시에 진행하기

서로 기다릴 것이 없는 작업이 여럿이면 "웨이브로 돌려 줘"라고 하면 됩니다. 리드가 작업을 웨이브로 나누고, 작업마다 따로 둔 작업 폴더(git 워크트리)에서 리드와 같은 모델의 워커가 동시에 만든 뒤, 검사와 리뷰가 끝난 것만 본 저장소로 들입니다. 그림·소리처럼 사람이 골라야 하는 일은 차례로 합니다. 워커 수가 늘면 토큰 사용량도 늘어납니다. 자세한 것은 [docs/lead/waves.md](docs/lead/waves.md)에 있습니다.

### Parallel Studio로 이어서 실행하기

Codex Persistent 모드에서는 [Parallel Studio](docs/lead/persistent.md)를 사용할 수 있습니다. 범위, 예산, 병렬 워커와 로컬 통합 커밋을 한 번에 승인하면 독립 작업의 시작 검사와 구현을 병렬로 진행합니다. 아트가 승인을 기다리는 동안에도 규칙과 UI 작업은 계속됩니다. 승인한 아트가 통합되면 갤러리가 자동 배정됩니다. 기본 통합 방식은 순차입니다. `orchestration.integration`을 `"batch"`로 승인하면 함께 반환된 독립 작업을 한 임시 트리에서 검사하고 작업별 커밋을 한 번에 반영합니다. 반영 전 일괄 검사가 실패하면 제출 순서대로 하나씩 다시 검증합니다.

### 이미지·효과음 후보 생성과 반입

예를 들어 `$hf-game-studio 초상화 후보 두 장을 만들고 내가 고를 때까지 게임에 넣지 마`라고 요청합니다. 총괄은 [애셋 도구](scripts/assets.mjs)로 후보를 만들고 사용자가 그림을 보거나 소리를 들은 뒤 고른 파일만 반입합니다.

1. **요청** — 후보 수는 기본 1개, 최대 8개입니다. `PIXEL_STATIC`에서 `krea2_pixel64`를 명시하면 생성 해상도는 `[64,64]`이고, 미지정이면 `resolution: null`을 유지합니다. 게임의 납품 크기 128을 생성 크기로 쓰지 않습니다. 실험 워크플로는 `workflow_id`를 지정하고 사용자 동의를 받은 경우에만 `--allow-experimental`로 실행합니다.
2. **중단과 복구** — 제출 전 `HFGS_HOME/assets/<task_id>.json`에 의도를 기록합니다. 중단되면 `generate`를 반복하지 말고 `status`로 기존 실행을 확인합니다. `run_id` 수신 전에 응답이 끊기면 `UNKNOWN`으로 멈춥니다. 해당 의도 ID, 시드, 워크플로와 제출 시각을 서버 기록과 수동 대조하세요. 서버 전체에서 정확히 한 번 실행됐다고 보장할 수 없습니다.
3. **선택** — `result_v1`의 QA와 납품 역할을 확인합니다. 투명 이미지는 `TRANSPARENT_DELIVERY`, 효과음은 `AUDIO_WAV`만 허용합니다. 실패한 원본은 진단용입니다. Pixel64는 마스터 승인과 해당 투명 납품본의 승인 근거도 필요합니다.
4. **반입** — 사용자가 확인한 후보의 SHA-256과 실행 기록을 다시 대조합니다. 대상 경로나 기존 파일, 매니페스트 규격이 바뀌면 중단합니다. 반입 후에도 엔진의 `game_ready`는 자동으로 바뀌지 않습니다.

여러 작업 JSON을 한 `generate` 호출에 넘기면 같은 게임 저장소의 작업들이 MCP 세션 하나를 공유합니다. 참조 편집에는 `reference_images` 배열의 첫 항목에 원본, 나머지에 기준본을 적습니다. 다중 참조는 해당 Asset Pipeline 워크플로가 지원하는 장수까지 전달됩니다. 기본 검수 자료는 어두운 체크무늬 PNG 비교 시트와 원본 링크·SHA-256을 담은 Markdown입니다. 기존 HTML은 `sheet TASK.json --format html`로 만들 수 있습니다.

장기 생성은 `assets.mjs batch BATCH.json`으로 시작하고 다음 세션에서 `progress ID`로 확인한 뒤 `resume ID`로 이어갑니다. 기존 `generate`도 배치 ID를 기록합니다. 제출한 후보는 다시 생성하지 않으며 사용자 승인과 원본 해시 검증을 거쳐야 반입됩니다. [애셋 작업 형식과 절차](docs/lead/assets.md)

직접 실행할 때는 스튜디오 루트에서 아래 명령을 사용합니다. 마지막 명령은 사용자가 해당 후보를 승인한 경우에만 실행합니다.

```bash
node scripts/assets.mjs generate TASK.json --repo GAME --candidates 2 --seed 42
node scripts/assets.mjs status TASK.json --repo GAME
node scripts/assets.mjs sheet TASK.json --repo GAME
node scripts/assets.mjs pick TASK.json 1 --repo GAME --approved --sha256 CANDIDATE_SHA256
```

일반 PNG를 같은 비율로 최근접 축소했다면 `--from FILE --conversion RECORD.json`을 함께 지정합니다. 변환본은 게임 저장소 밖에 두고, 기록에는 `operation` 값 `nearest-downscale`, `run_id`, `input_sha256`, `output_sha256`, `reviewed_by`, 사용자의 실제 확인을 나타내는 `approved_by_user`가 필요합니다. Pixel64와 효과음에는 이 경로를 사용할 수 없습니다.

### PNG와 웹 화면 검사

PNG 매니페스트에 `"min_alpha_ratio": 0.15`를 지정하면 완전 투명 픽셀이 전체의 15% 이상인지 확인합니다. Phaser 화면 검사는 `--ready-selector`로 장면 준비를 기다리고 `--steps steps.json`으로 같은 페이지에서 클릭·상태 대기·중간 캡처를 실행합니다. 작업 파일에서는 각각 `screenshot.ready_selector`와 `screenshot.steps`를 사용합니다. [Phaser 설정과 시나리오 예제](docs/lead/prototype.md)

### 실험 카드와 실행 계약

| 스킬 | 하는 일 |
|---|---|
| `/gs-inspect` | 설계 문서와 코드를 대조해 어긋난 곳과 다음에 확인할 질문을 냄 |
| `/gs-dream-loop` | [목표 화면과 실제 캡처 비교](docs/dream-loop.md), Blender·Godot 예제, 독립 비평과 재검증 |
| `/gs-moonshot` | 핵심 규칙을 바꿀 세 가지 제안과 반례, 최소 실험을 비교 |
| `/gs-visual-review` | 화면의 시선 유도와 장면 판독성 |
| `/gs-ui-review` | 입력 동선과 오류 복구 |
| `/gs-playtest` | 선택과 실패 후 복귀 재현 |
| `/gs-consistency` | 규칙별 문서·데이터·구현·실행 대조 |
| `/gs-save-audit` | 저장 버전 이행·복구·중복 정산 감사 |
| `/gs-data-audit` | 데이터 스키마·참조·고정값 감사 |
| `/gs-asset-audit` | 파일 규격·사용처·출처 감사 |
| `/gs-research` | 비슷한 게임이 그 문제를 어떻게 풀었는지 출처와 함께 조사 |
| `/gs-experiment` | 질문 하나를 실험 카드로 만들고, 가설·틀렸다고 볼 조건·측정을 구현 전에 적음 |

실험은 싼 것부터 합니다. 시뮬레이션으로 답이 나오면 화면을 만들지 않습니다.

```text
시뮬레이션 → 필요시 프로토타입 → Phaser / Babylon.js / Godot 본편
```

## 지켜지는 규칙

- **검사는 먼저 실패해야 합니다.** 손대기 전에 이미 통과하는 검사는 아무것도 확인하지 못하므로 `task.mjs start`가 거절합니다.
- **검사 기준은 못 고칩니다.** 스키마, 애셋 규격, 용어집을 작업 도중 바꾸면 `task.mjs verify`가 실패합니다.
- **정한 범위 밖 파일을 고치면 `task.mjs verify`가 실패합니다.**
- **작업 리뷰는 검증 범위로 제한합니다.** 검증된 변경·수용 기준·검사 결과와 허용된 정본 발췌 및 승인된 증거를 전달합니다.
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
