---
slug: local-qwen4-basalt-serving
title: "[로컬 LLM 구축기 #1] RTX 5060 Ti 16GB에서 Qwen4-35B-A3B 1M 컨텍스트와 200 tok/s 서빙, 3대 엔진 통합 대시보드 구축"
authors: [me]
tags: [ai, llm, serving, qwen, multimodal, gpu, nvidia, basalt, llama-swap, opencode]
date: 2026-12-11
---

로컬 코딩 에이전트(OpenCode, Unsloth Studio, Hermes 등)를 개인 PC에서 돌리다 보면 두 가지 벽에 부딪힙니다.

1. 긴 컨텍스트(256K ~ 1M)와 멀티모달을 열어두고 싶은데 16GB VRAM 그래픽카드에서는 금세 메모리가 넘쳐 속도가 바닥으로 떨어집니다.
2. 엔진마다 장단점이 달라(`LM Studio`, `llama-server`, `Basalt`) 매번 터미널 명령어를 외워서 켜고 끄기가 번거롭습니다.

이 글은 `RTX 5060 Ti 16GB` (Blackwell) 단일 GPU 환경에서 `Qwen/Qwen4-35B-A3B` (35B MoE, 활성 3B, 1M 컨텍스트, 멀티모달) 모델을 가장 빠르고 품질 손실 없이 서빙하는 최적해를 찾고 어느 PC에서든 이 글만 보고 그대로 재현할 수 있도록 정리한 기록입니다.

<!--truncate-->

> **시리즈 안내: 내 PC로 만드는 프라이빗 코딩 에이전트 LLM 인프라**
> - **1편 (현재 글)**: 로컬 PC에서 `Qwen4-35B-A3B`를 1M 컨텍스트와 초고속으로 서빙하기 (엔진별 튜닝 파라미터, 실측 벤치마크, 품질 검증, 3대 엔진 통합 대시보드, 에이전트 연동, 트러블슈팅)
> - **2편 (예정)**: 구축한 로컬 통합 API(`llama-swap`)를 외부 네트워크에서도 안전하게 연동하기 (API Key 인증, Cloudflare Tunnel / Tailscale, 보안 아키텍처)

---

## 0. 기준 PC 사양과 목표 (Hardware & Goals)

### 기준 PC 사양 (재현 기준선)

| 항목 | 사양 | 비고 |
| :--- | :--- | :--- |
| **OS** | Windows 11 (x64) | WDDM 환경, 페이지파일 64GB 확보 |
| **CPU** | AMD Ryzen 7 8745HS (8C/16T) | Zen 4, AVX-512 지원 |
| **RAM** | 64GB DDR5-5600 | 실측 읽기 대역폭 약 54~55 GB/s |
| **GPU** | NVIDIA GeForce RTX 5060 Ti 16GB | Blackwell (`sm_120`, 네이티브 NVFP4), PCIe Gen4 ×4 (~3.9 GB/s) |
| **디스플레이** | 내장 GPU(Radeon 780M) 출력 | RTX 5060 Ti VRAM 디스플레이 점유 0 MiB (16GB 온전히 추론 활용) |
| **CUDA / SSD** | CUDA 13.x / NVMe SSD | 모델 파일(~67GB)은 별도 작업 디렉터리(`<LLM_ROOT>`)에 분리 |

---

## 1. 서빙 엔진 여정과 1:1:1 실측 벤치마크 (Engine Benchmarks)

같은 하드웨어와 같은 모델인데도 서빙 엔진과 튜닝 파라미터에 따라 체감 속도가 최대 15배(Prefill은 50배 이상) 벌어졌습니다.

### 왜 3가지 엔진을 모두 테스트했는가?
1. **`LM Studio`**: 가장 편한 GUI지만 기본값으로 1M 컨텍스트를 띄우면 Windows WDDM 공유 메모리 스필오버가 발생해 13.5 tok/s까지 추락했습니다.
2. **`llama-server` (`llama.cpp`)**: `AVX-512` + `q8_0 KV` + `--n-cpu-moe` + `MTP` 추측 디코딩으로 직접 튜닝하니 40.5~48.5 tok/s까지 끌어올렸습니다.
3. **`Basalt v0.7.2` (Blackwell NVFP4)**: Blackwell 네이티브 NVFP4와 적응형 VRAM 익스퍼트 캐시(10,240개 중 핫 익스퍼트 68%를 16GB VRAM에 동적 유지), 탄력적 KV 풀(Elastic KV Pool) 조합으로 208 tok/s와 장문 프리필 8,044 tok/s를 돌파했습니다.

### 3대 엔진 동일 프롬프트 실측 비교표

| 엔진 & 튜닝 구성 | 양자화 포맷 | 최대 컨텍스트 | Prefill (`PP`, 4.9K / 39.5K) | 생성 속도 (`TG`) | 19.7K 입력 대기 (`TTFT`) | 피크 VRAM / RAM |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **LM Studio 기본값** | Unsloth `UD-Q4_K_XL` | 1M | 62.8 / - tok/s | 13.5 tok/s | - | 16.0 GiB / 63.0 GB |
| **LM Studio 최대 튜닝** | Unsloth `UD-Q4_K_XL` | 1M | 122.3 / 78.9 tok/s | 26.3 ~ 31.4 tok/s | 151.8초 | 16.0 GiB / 32.5 GB |
| **`llama-server` 1M 최적** | Unsloth `UD-Q4_K_XL` | 1M | 208.9 / 137.6 tok/s | 30.7 ~ 33.7 tok/s | 142.5초 | 16.0 GiB / 35.8 GB |
| **`llama-server` 256K + MTP** | Unsloth `UD-Q4_K_XL` | 256K | 257.4 ~ 337.7 tok/s | 40.5 ~ 48.5 tok/s | ~65초 | 15.1 GiB / 27.9 GB |
| **`Basalt` 256K + MTP (추천)** | NVFP4 (`int8` dense) | 256K | **2,259 / 8,044 tok/s** | **168 ~ 208.4 tok/s** *(Think 192)* | **3.17초** | **15.2 GiB** / 44.7 GB |
| **`Basalt` 1M + 멀티모달 + MTP (기본)** | NVFP4 (`int8` dense) | **1M (1,048,576)** | **2,175 / 6,433 tok/s** | **146 ~ 198.1 tok/s** | **3.22초** | **15.2 GiB** / 32.6 GB |
| *(`basalt-bench` 구조화 DFlash2)* | *NVFP4* | *64K* | *16K: 5,418 / 64K: 7,009* | *평균 274.2 (구조화 376)* | *16K: 3.1초* | *15.3 GiB / 34.0 GB* |

![입력 컨텍스트 확장에 따른 3대 엔진 생성 속도 비교 그래프](./img/engine-context-speed-chart.svg)

> **Tip**: Basalt는 `158,308` 토큰(중대형 코드베이스 수준)을 한 번에 넣어도 21.9초 만에 응답을 시작해 99.3 tok/s로 출력합니다. `--vision dynamic` 옵션을 켜면 1M 컨텍스트(`int8 KV`)에서도 평소 텍스트 작업 시 VRAM 추가 점유를 0으로 유지하다가 이미지가 들어올 때만 GPU 슬롯을 잠시 빌려 처리한 뒤 반납합니다.

### 엔진별 실제 튜닝 파라미터 상세 (재현용 기준값)

다른 PC에서 직접 값을 바꿔가며 튜닝하실 때 기준점으로 삼을 수 있도록 엔진별로 실제 변경한 파라미터와 이유를 정리했습니다.

#### ① LM Studio 기본값 → 최대 튜닝 (`13.5 → 31.4 tok/s`, RAM `63.0 → 32.5 GB`)

| 설정 항목 (UI / 내부 키) | 기본값 | 튜닝 적용값 | 변경 이유 및 효과 |
| :--- | :---: | :---: | :--- |
| **Parallel Sessions** (`numParallelSessions`) | `4` | **`1`** | 병렬 슬롯 4개의 KV와 체크포인트 VRAM 낭비 제거 |
| **Context Checkpoints** (`contextCheckpoints`) | `32` | **`2`** | DeltaNet 상태 체크포인트의 숨은 VRAM 점유 회수 |
| **GPU Offload** (`offloadRatio`) | 자동 | **`1.0` (100%)** | 어텐션과 DeltaNet 40개 전 레이어 GPU 고정 |
| **CPU Expert Layers Ratio** (`numCpuExpertLayersRatio`) | 자동 | **`0.8`** | MoE 익스퍼트 80%를 CPU로 넘겨 16GB VRAM 스필오버 방지 |
| **K / V Cache Quantization** | `f16` | **`q4_0` / `q4_0`** | 1M 컨텍스트 KV 캐시를 16GB VRAM 안에 수용 |
| **Flash Attention / Offload KV / Unified KV** | 일부 OFF | **모두 `ON`** | 장문 KV 메모리 절감 및 어텐션 가속 |
| **Try mmap** (`tryMmap`) / **Auto Fit** | `ON` | **모두 `OFF`** | Windows 페이지 폴트 지연 제거 및 시스템 RAM 피크 절반 절감 |
| **CPU Threads / Eval Batch / Physical Batch** | 자동 | **`8` / `2048` / `512`** | 물리 코어 수에 맞춘 생성 스레드와 배치 크기 최적화 |
| **Speculative Decoding (MTP)** (`draftMtp`) | `ON` 가능 | **`OFF`** | LM Studio는 드래프트 CPU MoE 분리 미지원(켜면 5.5 tok/s 추락) |
| **Arguments Override** | 없음 | **`--mmproj` 비활성화** + **`-ot per_layer_token_embd=CPU`** + **`--load-mode none`** | 비전 프로젝터(1.66 GiB)와 20B Engram 테이블(10.73 GiB)을 GPU에서 분리해 어텐션 공간 확보 |

#### ② `llama-server` 1M 최적 & 256K + MTP (`30.7 → 48.5 tok/s`, Prefill `209 ~ 338 tok/s`)

| 플래그 / 변수 | 1M 최적값 | 256K + MTP 최적값 | 변경 이유 및 튜닝 팁 |
| :--- | :---: | :---: | :--- |
| **VRAM 누수 차단** | `-np 1 -ngl 999 --no-mmproj --ctx-checkpoints 0` | 동일 | 비전, 체크포인트, 여분 슬롯을 비워 약 3.5 GiB 이상 VRAM 회수 |
| **메모리 적재 방식** | `--load-mode none -ot per_layer_token_embd=CPU -fa on` | 동일 | 20B Engram 테이블 CPU 고정 + 정렬된 RAM 버퍼 직접 적재 |
| **KV 캐시 양자화** | `-c 1048576 -ctk q4_0 -ctv q4_0` | **`-c 262144 -ctk q8_0 -ctv q8_0`** | 1M은 `q4_0`로 용량 확보, 256K는 무손실급 `q8_0`로 품질 극대화 |
| **CPU MoE 레이어 수** | **`--n-cpu-moe 36`** | **`--n-cpu-moe 30`** | 핵심 튜닝 변수입니다. `nvidia-smi` 기준 VRAM이 `15,850 MiB` 이하로 유지되는 최소값을 찾습니다(낮출수록 빠르지만 넘치면 WDDM 스필오버 발생) |
| **비대칭 스레드 / 배치** | `-t 8 -tb 16 -b 2048 -ub 1024` | 동일 | 생성(`-t`)은 물리 코어 수, Prefill(`-tb`)은 전체 논리 스레드 + Zen 4 AVX-512 자동 활용 |
| **MTP 추측 디코딩** | 미사용 | **`--spec-type draft-mtp --spec-draft-n-max 2 --spec-draft-p-min 0.2 --spec-draft-cpu-moe -ctkd q8_0 -ctvd q8_0 --spec-draft-n-ubatch 128`** | `--spec-draft-cpu-moe`로 드래프트 MoE를 CPU에 두어 16GB 안에서 수락률 68~94% 달성 |
| **MoE VRAM 캐시** (`--moe-cache-mib`) | **`0` (비활성화)** | **`0` (비활성화)** | PCIe 4.0 ×4 환경에서 `768`을 주면 캐시 미스 전송 비용 때문에 `8.02 tok/s`로 하락해 비활성화 확정 |

#### ③ `Basalt v0.7.2` 튜닝 파라미터 (`146 ~ 208.4 tok/s`, 구조화 `376 tok/s`, Prefill `8,044 tok/s`)

| 플래그 / 변수 | 1M + 멀티모달 (기본 1순위) | 256K + MTP (텍스트 최고속) | 256K + DFlash2 (구조화 최고속) | 역할 및 타 PC 조정 가이드 |
| :--- | :---: | :---: | :---: | :--- |
| **컨텍스트 / KV** | `--max-context 1048576 --kv int8` | `--max-context 262144 --kv int8` | `--max-context 262144 --kv int8` | RAM이 32GB 이하로 빠듯한 PC는 `--kv q4_0` 사용 |
| **추측 디코더** | `--drafter mtp` | `--drafter mtp` | `--drafter dflash2` | 일반 코딩과 추론은 `mtp`, JSON이나 표 대량 생성은 `dflash2` 유리 |
| **PCIe 스왑 조절** | 기본값 | 기본값 | **`--adapt-swaps 12`** | Step 3의 `basalt-probe`가 해당 PC의 PCIe 대역폭에 맞춰 권장하는 숫자로 교체 |
| **Engram 테이블 I/O** | **`--ple-io ram`** | **`--ple-io ram`** | **`--ple-io ram`** | 64GB RAM 환경은 `ram` 권장, 32GB RAM PC는 `--ple-io direct`(NVMe 직접 읽기)로 절약 |
| **멀티모달 비전** | **`--vision dynamic --media-cache`** | 미사용 | 미사용 | 평상시 VRAM 추가 점유 0, 이미지 입력 시에만 GPU 슬롯 임시 대여 |
| **외국어 혼입 차단** | **`--script-filter auto`** | **`--script-filter auto`** | **`--script-filter auto`** | 프롬프트에 없는 문자계에 `-10` 페널티(한국어는 `ban-cjk` 금지) |

---

## 2. "NVFP4인데 품질이 안 떨어질까?" — 실전 에이전트 12문항 품질 검증 (Quality Eval)

속도가 5배 빨라도 코딩 품질이 떨어지면 에이전트로 쓸 수 없습니다. OpenCode/Hermes 실사용을 가정해 6개 영역 12문항 자동 채점 스위트(`temperature=0.0`, Python `exec()` 단위테스트, OpenAI 툴콜링 스키마, 44.6K 로그 멀티홉, 순수 JSON, 논리 추론, 한국어 5중 제약 및 CJK 누수 검사)로 `Basalt (NVFP4)`와 `llama-server (Unsloth UD-Q4_K_XL)`을 1:1 비교했습니다.

| 평가 항목 (12문항 무절단 `max_tokens=8192`) | Basalt (`NVFP4 + int8 dense`) | llama-server (`UD-Q4_K_XL`) |
| :--- | :---: | :---: |
| **종합 점수 (120점 만점)** | **120.0 / 120.0 (100%)** | 109.7 / 120.0 (91.4%) |
| **만점 문항 수** | **12 / 12** | 10 / 12 |
| **제한 `max_tokens` (1K~2K) 1차 방어율** | **9 / 12 만점** (`answer_room` 자동 보호) | 6 / 12 만점 (4문항 `<think>` 중 빈 응답) |
| **12문항 총 소요 시간** | **126.9초 (2분 7초)** | 786.6초 (13분 7초, 6.2배 느림) |
| **44.6K 분산 로그 장애 추적 (`T08`)** | **10.0점 (7.5초)** | 10.0점 (147.4초, 19.7배 느림) |

- **품질 열화 없음**: 툴콜링(`T01~02`), 장문 멀티홉(`T07~08`), JSON과 논리(`T09~10`), 디버깅(`T05~06`) 모두 동급 만점이었고 DAG 위상 정렬(`T04`)에서는 오히려 Basalt가 8/8 단위테스트를 모두 통과했습니다(`llama-server`는 딕셔너리 초기화 순서 버그로 `KeyError`).
- **원인**: Basalt의 `.basalt` 팩은 MoE 익스퍼트만 Blackwell 네이티브 NVFP4(16원소 블록 FP8 스케일링)로 압축하고 품질에 민감한 Dense 레이어, 어텐션, 라우터, 출력 헤드(`head_i8`), 임베딩은 고정밀로 보존합니다.
- **최종 결정**: 주력 1순위는 `Basalt (1M Full + 멀티모달 + int8 KV + MTP)`로 확정하되 `llama-server`와 `LM Studio`도 한 대시보드에서 원클릭으로 전환할 수 있게 통합 구성했습니다.

---

## 3. 다른 PC에서도 그대로 따라 하는 구축 가이드 (Step-by-Step)

아래 순서대로 진행하면 Windows 11과 NVIDIA GPU 환경(특히 Blackwell RTX 50 시리즈) 어디서든 동일한 3대 엔진 통합 인프라를 재현할 수 있습니다.

> **Note**: 아래 명령어와 설정 파일의 경로 변수는 본인 PC 환경에 맞게 치환해 사용하세요.
> - `<LLM_ROOT>`: 모델과 엔진을 모아둘 루트 폴더 (예: `D:\LLM` 또는 `C:\LLM`, YAML 안에서는 슬래시 `/` 표기 사용 예: `D:/LLM`)
> - `<CUDA_BIN>`: CUDA Toolkit의 `bin\x64` 폴더 (예: `C:\Program Files\NVIDIA GPU Computing Toolkit\CUDA\v13.3\bin\x64`)

### Step 1. 디렉터리 구조 설계 및 모델 준비
OS 드라이브 용량 압박을 피하려면 여유 공간이 넉넉한 드라이브 아래에 `<LLM_ROOT>` 폴더를 만들고 엔진과 모델을 한곳에 모읍니다.

```text
<LLM_ROOT>\
├── basalt\basalt-v0.7.2-windows-x64\     # Basalt 엔진
├── llama-server\                         # llama.cpp (CUDA 13 + CPU AVX-512)
├── llama-swap\                           # 3대 엔진 통합 프록시 & 대시보드
│   ├── llama-swap.exe
│   ├── config.yaml
│   ├── activity.sqlite                   # 요청 tok/s와 캡처 영구 저장
│   ├── run_lmstudio_engine.ps1           # LM Studio 래퍼 (선택)
│   └── stop_lmstudio_engine.ps1
├── models\
│   ├── basalt\Qwen4-35B-A3B-NVFP4.basalt (32.02 GiB)
│   └── unsloth\Qwen4-35B-A3B-GGUF\       (UD-Q4_K_XL 2분할, 33.75 GiB)
└── Start-LlamaSwap.bat                   # 원클릭 실행 배치파일
```

### Step 2. 사전 환경 확인 (CUDA & 포트 충돌 회피)
1. **CUDA 13.x Toolkit** 설치 후 `<CUDA_BIN>` 경로 확인.
2. **Windows Hyper-V / WinNAT 예약 포트 확인** *(필수!)*:
   ```powershell
   netsh interface ipv4 show excludedportrange protocol=tcp
   netsh int ipv4 show dynamicport tcp
   ```
   > Windows에서 WSL2/Docker/Hyper-V를 쓰면 `5800`이나 `8080` 대역이 예약 포트로 막히는 경우가 많습니다. 예약 대역을 완전히 피한 `18080 ~ 18234` 포트를 사용합니다.

### Step 3. Basalt 설치 및 내 PC PCIe 대역폭 자동 프로빙
Basalt 릴리스(`basalt-v0.7.2-windows-x64`)를 `<LLM_ROOT>\basalt\`에 풀고 `basalt-probe`로 현재 PC의 VRAM 적재 가능 익스퍼트 수와 PCIe 대역폭 최적 `--adapt-swaps` 값을 측정합니다.

```powershell
$LLM_ROOT = "D:\LLM"  # 본인 PC 경로로 변경
$CUDA_BIN = "C:\Program Files\NVIDIA GPU Computing Toolkit\CUDA\v13.3\bin\x64"

$env:PATH = "$CUDA_BIN;$env:PATH"
& "$LLM_ROOT\basalt\basalt-v0.7.2-windows-x64\bin\basalt-probe.exe" "$LLM_ROOT\models\basalt\Qwen4-35B-A3B-NVFP4.basalt"
```
- 기준 PC(RTX 5060 Ti 16GB + PCIe 4.0 ×4) 결과: 6,953 / 10,240 익스퍼트(68%) VRAM 상주, DFlash2 권장값 `--adapt-swaps 12`. (PCIe 4.0 ×16이나 5.0 ×16 보드라면 더 큰 값이 나오므로 `basalt-probe` 출력값을 그대로 `config.yaml`에 넣습니다.)

### Step 4. `llama-swap` 3대 엔진 통합 컨트롤 타워 구축

![llama-swap 3대 엔진 통합 컨트롤 타워 구조](./img/llama-swap-architecture.svg)

**설계 포인트**
- **자동 배타 전환**: UI에서 다른 엔진의 `Load`를 누르면 기존 엔진을 자동 종료해 VRAM을 `0 MiB`로 비운 뒤 새 엔진을 올립니다.
- **`Warm Selector` (`Qwen/Qwen4-35B-A3B`)**: 에이전트에는 모델명 하나만 고정해 두면 대시보드에서 켜 둔 엔진이 무엇이든 자동 라우팅되고 모두 꺼져 있으면 1순위(`Basalt 1M + 멀티모달`)가 자동 기동됩니다.

<details>
<summary>(클릭) &lt;LLM_ROOT&gt;\llama-swap\config.yaml 전체 설정 보기</summary>

```yaml
healthCheckTimeout: 240
logLevel: info
startPort: 18090
globalTTL: 0
unloadTimeout: 15
sendLoadingState: true

store:
  path: "<LLM_ROOT>/llama-swap/activity.sqlite"   # 예: "D:/LLM/llama-swap/activity.sqlite"
  persistCaptures: true

# API Key 인증 (로컬 전용으로 편하게 쓸 때는 주석 처리, 외부 공개나 보안 필요 시 해제)
apiKeys:
  - "sk-your-secret-key-here"

macros:
  llm_root: "D:/LLM"                              # ← 본인 PC의 <LLM_ROOT> 경로로 변경 (슬래시 / 사용)
  cuda_bin: "C:\\Program Files\\NVIDIA GPU Computing Toolkit\\CUDA\\v13.3\\bin\\x64"
  basalt_bin: "${llm_root}/basalt/basalt-v0.7.2-windows-x64/bin/basalt.exe"
  basalt_model: "${llm_root}/models/basalt/Qwen4-35B-A3B-NVFP4.basalt"
  llama_bin: "${llm_root}/llama-server/llama-server.exe"
  gguf_model: "${llm_root}/models/unsloth/Qwen4-35B-A3B-GGUF/Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf"
  llama_common: >
    --host 127.0.0.1 --port 18082
    -np 1 -ngl 999 --ctx-checkpoints 0
    --load-mode none -ot per_layer_token_embd=CPU
    -fa on --jinja --reasoning-format deepseek
    --metrics --slots
    --temp 1.0 --top-p 0.95 --top-k 20 --min-p 0.0

selectors:
  "Qwen/Qwen4-35B-A3B":
    strategy: warm
    name: "Qwen4-35B-A3B (자동 라우팅: 현재 ON 엔진 우선 / 기본 Basalt 1M+멀티모달)"
    targets:
      - "basalt-qwen4-1m-vision-mtp"
      - "basalt-qwen4-256k-mtp"
      - "basalt-qwen4-256k-dflash2"
      - "basalt-qwen4-1m-full"
      - "llama-qwen4-256k-mtp"
      - "llama-qwen4-1m-balanced"
      - "lmstudio-qwen4-1m"

models:
  "basalt-qwen4-1m-vision-mtp":
    name: "[Basalt] Qwen4-35B-A3B (1M Full / 멀티모달 / int8 / MTP 기본 1순위)"
    proxy: "http://127.0.0.1:18081"
    checkEndpoint: "/health"
    compat:
      ignoreWebsockets: true
    env:
      - "PATH=${cuda_bin};${env.PATH}"
    cmd: >
      ${basalt_bin} serve ${basalt_model}
      --host 127.0.0.1 --port 18081
      --alias basalt-qwen4-1m-vision-mtp
      --max-context 1048576 --kv int8
      --drafter mtp --ple-io ram
      --vision dynamic --media-cache
      --script-filter auto
    cmdStop: >
      powershell -NoProfile -Command "Stop-Process -Id ${PID} -Force -ErrorAction SilentlyContinue; Get-Process basalt -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue"

  "basalt-qwen4-256k-mtp":
    name: "[Basalt] Qwen4-35B-A3B (256K / int8 / MTP 텍스트 전용 최고속도 208 t/s)"
    proxy: "http://127.0.0.1:18081"
    checkEndpoint: "/health"
    compat:
      ignoreWebsockets: true
    env:
      - "PATH=${cuda_bin};${env.PATH}"
    cmd: >
      ${basalt_bin} serve ${basalt_model}
      --host 127.0.0.1 --port 18081
      --alias basalt-qwen4-256k-mtp
      --max-context 262144 --kv int8
      --drafter mtp --ple-io ram
      --script-filter auto
    cmdStop: >
      powershell -NoProfile -Command "Stop-Process -Id ${PID} -Force -ErrorAction SilentlyContinue; Get-Process basalt -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue"

  "basalt-qwen4-256k-dflash2":
    name: "[Basalt] Qwen4-35B-A3B (256K / int8 / DFlash2 구조화 376 t/s)"
    proxy: "http://127.0.0.1:18081"
    checkEndpoint: "/health"
    compat:
      ignoreWebsockets: true
    env:
      - "PATH=${cuda_bin};${env.PATH}"
    cmd: >
      ${basalt_bin} serve ${basalt_model}
      --host 127.0.0.1 --port 18081
      --alias basalt-qwen4-256k-dflash2
      --max-context 262144 --kv int8
      --drafter dflash2 --adapt-swaps 12 --ple-io ram
      --script-filter auto
    cmdStop: >
      powershell -NoProfile -Command "Stop-Process -Id ${PID} -Force -ErrorAction SilentlyContinue; Get-Process basalt -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue"

  "basalt-qwen4-1m-full":
    name: "[Basalt] Qwen4-35B-A3B (1M Full Context / q4_0 / RAM 절약 + DFlash2)"
    proxy: "http://127.0.0.1:18081"
    checkEndpoint: "/health"
    compat:
      ignoreWebsockets: true
    env:
      - "PATH=${cuda_bin};${env.PATH}"
    cmd: >
      ${basalt_bin} serve ${basalt_model}
      --host 127.0.0.1 --port 18081
      --alias basalt-qwen4-1m-full
      --max-context 1048576 --kv q4_0
      --drafter dflash2 --adapt-swaps 12 --ple-io direct
      --script-filter auto
    cmdStop: >
      powershell -NoProfile -Command "Stop-Process -Id ${PID} -Force -ErrorAction SilentlyContinue; Get-Process basalt -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue"

  "llama-qwen4-256k-mtp":
    name: "[llama-server] Qwen4-35B-A3B (256K / Unsloth GGUF / q8_0 + MTP)"
    proxy: "http://127.0.0.1:18082"
    checkEndpoint: "/health"
    cmd: >
      ${llama_bin} -m ${gguf_model} --no-mmproj
      ${llama_common}
      --alias llama-qwen4-256k-mtp
      -c 262144 -ctk q8_0 -ctv q8_0 --n-cpu-moe 30
      --spec-type draft-mtp --spec-draft-n-max 2 --spec-draft-p-min 0.2
      --spec-draft-cpu-moe -ctkd q8_0 -ctvd q8_0 --spec-draft-n-ubatch 128
      -t 8 -tb 16 -b 2048 -ub 1024

  "llama-qwen4-1m-balanced":
    name: "[llama-server] Qwen4-35B-A3B (1M Full Context / Unsloth GGUF)"
    proxy: "http://127.0.0.1:18082"
    checkEndpoint: "/health"
    cmd: >
      ${llama_bin} -m ${gguf_model} --no-mmproj
      ${llama_common}
      --alias llama-qwen4-1m-balanced
      -c 1048576 -ctk q4_0 -ctv q4_0 --n-cpu-moe 36
      -t 8 -tb 16 -b 2048 -ub 1024

  "lmstudio-qwen4-1m":
    name: "[LM Studio] Qwen4-35B-A3B (1M Full Context / 튜닝 설정)"
    proxy: "http://127.0.0.1:18234"
    checkEndpoint: "/v1/models"
    useModelName: "qwen4-35b-a3b"
    unloadTimeout: 25
    cmd: >
      powershell -NoProfile -ExecutionPolicy Bypass
      -File ${llm_root}/llama-swap/run_lmstudio_engine.ps1
      -Port 18234 -ModelKey qwen4-35b-a3b -ContextLength 1048576
    cmdStop: >
      powershell -NoProfile -ExecutionPolicy Bypass
      -File ${llm_root}/llama-swap/stop_lmstudio_engine.ps1
      -WrapperPid ${PID}
```

</details>

#### 원클릭 실행 배치파일 (`<LLM_ROOT>\Start-LlamaSwap.bat`)
`%~dp0`를 사용하면 드라이브 문자가 바뀌어도 배치파일이 놓인 폴더를 자동으로 인식합니다.

```bat
@echo off
chcp 65001 >nul
set "LLM_ROOT=%~dp0"
title 3대 엔진 통합 컨트롤 타워 - llama-swap (http://127.0.0.1:18080/ui)
start "" "http://127.0.0.1:18080/ui"
"%LLM_ROOT%llama-swap\llama-swap.exe" -config "%LLM_ROOT%llama-swap\config.yaml" -listen "127.0.0.1:18080" -watch-config
pause
```

#### 기동 검증
```powershell
Invoke-RestMethod -Uri "http://127.0.0.1:18080/v1/models" -Headers @{ Authorization = "Bearer sk-your-secret-key-here" }
```
- **접속 주소**: 통합 대시보드 `http://127.0.0.1:18080/ui`, 통합 API `http://127.0.0.1:18080/v1`, Basalt 자체 통계 UI `http://127.0.0.1:18081`

### Step 5. 로컬 코딩 에이전트 연동

#### A. OpenCode (V2.5+ 기준: `%USERPROFILE%\.config\opencode\opencode.json`)
Qwen4-35B-A3B의 네이티브 추론 단계(`xhigh` / `high` / `low` / `off`), 1M 컨텍스트, 이미지 첨부, `reasoning_content` 표시까지 모두 활성화한 설정입니다.

<details>
<summary>(클릭) opencode.json 전체 설정 보기</summary>

```json
{
  "$schema": "https://opencode.ai/config.json",
  "model": "llama-swap/Qwen/Qwen4-35B-A3B",
  "providers": {
    "llama-swap": {
      "name": "llama-swap",
      "package": "@opencode/ai/providers/openai-compatible",
      "settings": {
        "baseURL": "http://127.0.0.1:18080/v1"
      },
      "models": {
        "Qwen/Qwen4-35B-A3B": {
          "name": "Qwen4-35B-A3B",
          "limit": {
            "context": 1048576,
            "output": 65536
          },
          "compatibility": {
            "reasoningField": "reasoning_content"
          },
          "capabilities": {
            "tools": true,
            "input": ["text", "image"],
            "output": ["text"],
            "temperature": true,
            "reasoning": {
              "supported": true,
              "toggle": true,
              "effort": ["xhigh", "high", "low", "off"]
            }
          },
          "body": {
            "reasoning_effort": "xhigh"
          },
          "variants": [
            { "id": "xhigh", "body": { "reasoning_effort": "xhigh" } },
            { "id": "high",  "body": { "reasoning_effort": "high" } },
            { "id": "low",   "body": { "reasoning_effort": "low" } },
            {
              "id": "off",
              "body": {
                "reasoning_effort": "off",
                "chat_template_kwargs": { "enable_thinking": false }
              }
            }
          ]
        }
      }
    }
  }
}
```

</details>

*(API Key는 OpenCode UI의 프로바이더 인증 설정에 입력하거나 `settings.apiKey`로 지정합니다.)*

#### B. Unsloth Studio (Desktop) 연동
1. `Settings → Connections → Add Connection` → **OpenAI-Compatible** 선택
2. **Base URL**: `http://127.0.0.1:18080/v1` / **API Key**: `config.yaml`에 설정한 키 입력
3. `Load Models` 클릭 후 **`Qwen/Qwen4-35B-A3B`** 선택

> **Warning**: Unsloth Studio 내부에서 자체 GGUF 모델을 동시에 로드하면 16GB VRAM이 충돌하므로 반드시 `llama-swap` 연결 모델만 사용해야 합니다.

---

## 4. 실전 트러블슈팅 모음 (Troubleshooting)

구축 과정에서 실제로 부딪혀 해결한 이슈들입니다. 다른 PC에서 재현할 때 아래 6가지만 확인해도 시행착오를 크게 줄일 수 있습니다.

### 1) Windows WDDM 공유 메모리 스필오버 (속도 13.5 tok/s 추락)
- **증상**: 16GB VRAM에 35B MoE + 1M 컨텍스트를 기본값으로 올리면 에러 없이 실행되지만 Windows WDDM이 초과분을 PCIe로 시스템 RAM에 조용히 넘겨 생성 속도가 13 tok/s까지 추락합니다.
- **해결**: `llama-server`에서는 `--n-cpu-moe`와 `-ot per_layer_token_embd=CPU`로 VRAM을 `15.1 GiB` 이하로 고정하고 `Basalt`에서는 적응형 익스퍼트 캐시와 `--ple-io ram`을 써서 PCIe 스필오버를 막았습니다.

### 2) Hyper-V / WinNAT 예약 포트 충돌
- **증상**: 기본 포트(`5800`, `8080` 등) 바인딩 시 `access permissions`나 `bind failed` 에러가 납니다.
- **해결**: `netsh interface ipv4 show excludedportrange protocol=tcp`로 예약 대역을 확인한 뒤 Windows 동적 포트 대역(`1024~15000`)과 Hyper-V 예약 대역 밖인 `18080~18234`로 모든 엔진 포트를 고정했습니다.

### 3) Qwen4 특유의 중국어(한자)와 타언어 혼입 (`값切换`, `持有`, `临界`)
- **원인**: Qwen4-35B-A3B 출력 헤드(`lm_head`)의 교차 스크립트 확률 겹침에서 나오는 베이스 모델 고유 이슈입니다(`presence_penalty`를 높이면 오히려 악화되므로 `0` 유지를 권장합니다).
- **해결 (1단계 — 즉시 적용)**: Basalt v0.7.2 내장 `--script-filter auto` (`ScriptGuard`)를 켭니다. 프롬프트에 없는 문자계에 `-10` 로짓 페널티를 걸어 속도 손실 없이 누수를 억제합니다.
  - **절대 주의**: `--script-filter ban-cjk`를 쓰면 한글까지 `-inf`로 차단되어 영어로만 답변하므로 한국어 환경에서는 반드시 `auto`만 써야 합니다.
- **해결 (2단계 — 근본 가중치 패치)**: 커뮤니티의 `LPFchan/Qwen4-35B-A3B-Multilingual-Fix-LoRA` (출력 헤드 `lm_head`만 보정하는 Rank-37 LoRA)를 `llama-server --lora`로 장착하거나 `head_i8`에 병합된 `mlfix` `.basalt` 팩을 쓸 수 있습니다.

### 4) OpenCode 데스크톱(V2.5) vs 구형 CLI(V1.19) 스키마 충돌
- **증상**: 데스크톱 앱은 정상인데 터미널에서 `opencode run`을 실행하면 `path=["providers"] kind=unsupported action="Omitted native setting that cannot be represented in V1"` 경고가 뜨며 실패합니다.
- **원인**: 데스크톱 서비스는 V2(`providers`, `variants: [...]`)인데 PATH에 구형 V1 CLI(`1.19.x`)가 남아 있었습니다.
- **해결**: 데스크톱 앱 기준 V2 스키마를 유지하고 터미널 CLI도 쓸 경우 `opencode upgrade`로 버전을 맞춥니다. OpenCode UI에 추론 블록이 안 보일 때는 `compatibility.reasoningField: "reasoning_content"`를 적으면 서버를 건드리지 않고 해결됩니다.

### 5) `llama-swap -watch-config` 핫 리로드 실패 및 UI 로그인 팝업
- **증상**: `config.yaml`을 수정했는데 실행 중인 프로세스에 반영되지 않고 `/logs`에 `environment variable 'LLAMA_SWAP_API_KEY' is not set` 경고가 남습니다.
- **해결**: `apiKeys:` 아래에 미설정 환경변수 예시 줄(`${env.LLAMA_SWAP_API_KEY}`)을 제거(주석 내 `${env.*}` 표현 포함)해야 `-watch-config`가 정상 동작합니다.
- **UI 로그인 팁**: `apiKeys:`를 켜면 `/ui` 접속 시 브라우저 Basic Auth 팝업이 뜹니다. ID는 공란이나 `admin` 등 아무 문자열을 넣고 Password란에 설정한 API Key를 입력하면 통과됩니다.

### 6) LM Studio 래퍼 실행 시 레이스 컨디션
- **증상**: `llama-swap`에서 LM Studio 프로필로 전환할 때 서버는 떴지만 모델이 아직 로드되지 않아 요청이 실패합니다.
- **해결**: PowerShell 래퍼에서 `lms load`를 먼저 완료한 뒤 `lms server start --port 18234`를 띄우도록 순서를 고정하고 `cmdStop`에서 `lms unload`를 호출해 VRAM을 비웁니다.

---

## 5. 마치며 & 다음 편 예고 (Conclusion)

16GB VRAM 단일 GPU 환경에서도 Blackwell NVFP4 + Basalt + `llama-swap` 조합으로 1M 컨텍스트와 멀티모달, 150~200 tok/s 수준의 로컬 에이전트 인프라를 꾸렸습니다. 집 PC 앞에서는 API 과금 걱정 없이 OpenCode와 Unsloth Studio로 대형 코드베이스를 바로 다룰 수 있습니다.

로컬 환경이 자리 잡으니 다음 목표가 자연스럽게 보입니다.

> "집에 있는 이 로컬 서빙 서버(`127.0.0.1:18080/v1`)를 카페의 노트북이나 외부 환경에서도 안전하게 붙여서 쓸 수 없을까?"

다음 시리즈 2편에서는 `llama-swap`에 내장된 API Key 인증을 활용해 집 공유기 포트포워딩 없이 외부에서 로컬 LLM API에 안전하게 접속하는 방법(Cloudflare Tunnel + 경로별 보안 정책 vs Tailscale/`tailcat` 프라이빗 VPN, `/ui` 관리 페이지 외부 차단, HTTPS 인증서 및 레이트 리밋 구성 등)을 직접 테스트하고 정리해 보겠습니다.
