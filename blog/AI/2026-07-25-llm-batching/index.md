---
slug: llm-batching
title: "[Serving 최적화 #04] GPU를 쉬지 않게 하는 Batching: Static, Dynamic, Continuous"
authors: [me]
tags: [ai, llm, serving, inference]
date: 2026-07-25
---

import GpuUtilDesktop from './img/gpu-util-activity-vs-efficiency.svg';
import GpuUtilMobile from './img/gpu-util-activity-vs-efficiency-mobile.svg';
import BatchSequenceDesktop from './img/batch-vs-sequence.svg';
import BatchSequenceMobile from './img/batch-vs-sequence-mobile.svg';
import LinearBatchDesktop from './img/linear-batch-example.svg';
import LinearBatchMobile from './img/linear-batch-example-mobile.svg';
import PaddingPackedDesktop from './img/padding-vs-packed-batch.svg';
import PaddingPackedMobile from './img/padding-vs-packed-batch-mobile.svg';
import PrefillDecodeDesktop from './img/prefill-decode-one-gpu-flow.svg';
import PrefillDecodeMobile from './img/prefill-decode-one-gpu-flow-mobile.svg';
import DynamicBatchDesktop from './img/dynamic-batching-arrival.svg';
import DynamicBatchMobile from './img/dynamic-batching-arrival-mobile.svg';
import ContinuousBatchDesktop from './img/continuous-batching-refill.svg';
import ContinuousBatchMobile from './img/continuous-batching-refill-mobile.svg';
import BatchResourceDesktop from './img/batch-size-gpu-memory.svg';
import BatchResourceMobile from './img/batch-size-gpu-memory-mobile.svg';
import ThroughputLatencyDesktop from './img/throughput-latency-tradeoff.svg';
import ThroughputLatencyMobile from './img/throughput-latency-tradeoff-mobile.svg';
import EngineBatchingDesktop from './img/engine-batching-controls.svg';
import EngineBatchingMobile from './img/engine-batching-controls-mobile.svg';

## 1. GPU는 언제 놀고, GPU-Util이 높아도 왜 느릴 수 있을까요?

[이전 글](/llm-serving-metrics)에서는 사용자가 느끼는 속도와 서버 전체의 처리 능력을 TTFT, TPOT, Latency, Throughput으로 나누어 살펴봤습니다. 이제 한 단계 안쪽으로 들어가 보겠습니다. 서버의 GPU는 그동안 얼마나 바쁘게 일하고 있었을까요?

LLM 서버를 처음 운영하면 `nvidia-smi`의 `GPU-Util`부터 확인하게 됩니다. 이 값이 낮으면 GPU가 쉬고 있는 것 같고, 90%를 넘으면 성능을 거의 다 끌어낸 것처럼 보입니다. 그런데 실제 서비스에서는 다음과 같은 일이 함께 나타납니다.

```text
GPU-Util은 낮은데 요청 몇 명이 보낸 질문은 금방 끝납니다.
GPU-Util은 95%인데 사용자는 첫 토큰을 오래 기다립니다.
GPU-Util은 계속 높은데 초당 처리 토큰은 더 늘지 않습니다.
```

서로 모순된 결과가 아닙니다. `GPU-Util`이 답하는 질문과 사용자가 궁금한 질문이 다르기 때문입니다.

:::note 처음 만나는 용어: CUDA Kernel과 SM

- <strong>CUDA Kernel</strong>은 CPU가 GPU에 실행을 맡기는 계산 함수입니다. 행렬 곱셈, Attention, 정규화 같은 모델 연산은 여러 Kernel 실행으로 이어집니다.
- <strong>SM(Streaming Multiprocessor)</strong>은 GPU 안에서 Thread를 실행하는 계산 단위입니다. Kernel 하나가 실행 중이더라도 모든 SM과 Tensor Core가 충분한 일을 받았다고 볼 수는 없습니다.

:::

<div className="responsive-tech-figure">
  <GpuUtilDesktop className="desktop-tech-figure" />
  <GpuUtilMobile className="mobile-tech-figure" />
</div>

<style>{`
  .responsive-tech-figure svg {
    display: block;
    width: 100%;
    height: auto;
  }

  .responsive-tech-figure .mobile-tech-figure {
    display: none;
  }

  @media (max-width: 600px) {
    .responsive-tech-figure .desktop-tech-figure {
      display: none;
    }

    .responsive-tech-figure .mobile-tech-figure {
      display: block;
    }
  }
`}</style>

<!--truncate-->

### GPU-Util은 GPU 성능을 몇 퍼센트 썼다는 뜻이 아닙니다

NVIDIA의 NVML 문서는 GPU Utilization을 **측정 구간 동안 하나 이상의 Kernel이 실행된 시간의 비율**로 정의합니다.[^1] 제품에 따라 측정 구간은 약 1초에서 1/6초 사이입니다.

1초를 측정한다고 가정해 보겠습니다. 작은 Kernel이 0.9초 동안 이어지면 `GPU-Util`은 약 90%로 보일 수 있습니다. 하지만 이 숫자만으로는 Kernel이 몇 개의 SM을 사용했는지, Tensor Core가 얼마나 계산했는지, HBM에서 데이터를 기다린 시간이 얼마나 되는지 알 수 없습니다. 반대로 GPU 전체를 넓게 사용하는 계산이 0.2초 만에 끝나고 나머지 0.8초가 비어 있다면 약 20%로 표시될 수 있습니다.

따라서 `GPU-Util 95%`는 “측정 시간 대부분에 Kernel이 하나 이상 실행되고 있었다”에 가깝습니다. “GPU의 최고 연산 성능을 95% 사용했다”거나 “응답 속도가 최대치의 95%에 도달했다”는 뜻은 아닙니다.

### GPU가 실제로 쉬는 구간과 덜 채워진 구간은 다릅니다

GPU가 실제로 쉬는 때는 실행 중인 Kernel이 없는 구간입니다. 요청이 적어 대기열이 비었을 수도 있고, CPU가 Tokenization을 처리하거나 Scheduler가 다음 실행 묶음을 준비하느라 GPU에 일을 전달하지 못했을 수도 있습니다. Nsight Systems에서는 이런 구간을 CUDA GPU 작업 사이의 `gap`으로 확인할 수 있습니다.[^4]

반면 Kernel은 계속 실행되지만 작업 크기가 작아 일부 SM만 바쁜 때도 있습니다. Decode에서 요청 하나만 처리한다면, 매 반복마다 그 요청의 다음 토큰 위치 하나를 계산합니다. 모델은 크더라도 동시에 처리할 위치가 하나뿐이면 GPU의 많은 계산 단위에 일을 나눠 주기 어렵습니다. 이때 `GPU-Util`은 높게 유지되면서 `SM Active`나 `Tensor Active`는 기대보다 낮을 수 있습니다.

<details>
<summary><strong>직접 확인하기: nvidia-smi, DCGM, Nsight Systems</strong></summary>

가장 가볍게 시작하려면 `nvidia-smi` 값을 1초마다 기록합니다.[^2]

```bash
nvidia-smi --query-gpu=timestamp,index,utilization.gpu,utilization.memory,memory.used --format=csv -l 1
```

다음은 출력 형식을 보여 주기 위해 단순화한 예시입니다. 종료할 때는 `Ctrl+C`를 누릅니다.

```text
timestamp, index, utilization.gpu [%], utilization.memory [%], memory.used [MiB]
2026/08/01 14:20:01.000, 0, 18 %,  5 %, 22480 MiB
2026/08/01 14:20:02.000, 0, 93 %, 76 %, 22524 MiB
2026/08/01 14:20:03.000, 0, 11 %,  3 %, 22524 MiB
```

`utilization.memory`는 GPU 메모리 용량 사용률이나 HBM 대역폭 사용률이 아닙니다. 측정 구간 중 Device Memory를 읽거나 쓴 시간의 비율입니다. 할당된 용량은 `memory.used`로 따로 봐야 합니다.

GPU 내부를 더 나누어 볼 때는 NVIDIA DCGM의 Profiling Field를 사용할 수 있습니다.[^3]

```bash
dcgmi dmon --entity-id gpu:0 --field-id 1002,1004,1005 --delay 1000
```

- `1002`: `SM Active`
- `1004`: `Tensor Active`
- `1005`: `DRAM Active`

평균값만으로 원인을 찾기 어렵다면 실제 실행을 Nsight Systems로 기록합니다.

```bash
nsys profile --trace=cuda,nvtx,osrt --output=llm-gap <추론 실행 명령>
nsys analyze --rule gpu_gaps --rule gpu_time_util llm-gap.nsys-rep
```

`gpu_gaps`는 GPU 작업 사이의 긴 빈 구간을 찾고, `gpu_time_util`은 Kernel이 실행된 시간 비율을 분석합니다. 같은 `.nsys-rep` 파일을 Nsight Systems UI에서 열면 CPU Thread, CUDA API, CUDA GPU 작업을 같은 시간축에 놓고 볼 수 있습니다.

DCGM Profiling과 Nsight Systems의 GPU Hardware Metrics는 같은 성능 카운터를 두고 충돌할 수 있습니다. `--gpu-metrics-devices`까지 수집하려면 NVIDIA 안내에 따라 먼저 `dcgmi profile --pause`를 실행하고, 수집을 마친 뒤 `dcgmi profile --resume`으로 되돌립니다.[^3]

</details>

### GPU-Util이 높은데도 응답은 느릴 수 있습니다

Prefill과 Decode는 같은 GPU를 쓰지만, GPU 안에서 일이 흐르는 모양은 다릅니다. Prefill은 여러 입력 토큰 위치를 한꺼번에 계산합니다. Decode는 활성 요청마다 다음 토큰 위치를 하나씩 계산하면서 모델 가중치와 기존 KV Cache를 반복해서 읽습니다. Decode가 메모리 대역폭의 영향을 크게 받는 상황에서는 Kernel이 계속 실행되어 `GPU-Util`이 높아도 계산기가 데이터를 기다릴 수 있습니다.[^9]

GPU 밖의 대기 시간도 `GPU-Util`에는 드러나지 않습니다. 실행 중인 Batch가 GPU를 계속 사용하면 값은 높게 유지되지만, 새 요청이 대기열에서 차례를 기다리면 그 요청의 TTFT는 길어집니다. 한꺼번에 처리하는 요청을 무리하게 늘리면 서버 전체 Output Token Throughput은 높아져도 각 Decode 반복이 무거워져 TPOT가 나빠질 수 있습니다.

:::warning GPU-Util 하나만으로 병목을 판정하지 않습니다

`GPU-Util`이 낮다고 항상 최적화에 실패한 것은 아닙니다. 요청이 드문 서비스라면 정상일 수 있습니다. 반대로 값이 높다고 성능이 좋은 것도 아닙니다. 대기열, GPU 내부 자원, 메모리 흐름, 사용자 체감 시간을 함께 봐야 합니다.

:::

운영에서는 다음 네 층을 함께 보면 원인 범위를 빠르게 줄일 수 있습니다.

| 확인할 층 | 먼저 볼 값 | 해석할 질문 |
| --- | --- | --- |
| GPU 활동 시간 | `GPU-Util`, Nsight의 GPU gap | GPU에 일이 전달되지 않은 시간이 있는가? |
| 내부 계산과 메모리 | `SM Active`, `Tensor Active`, `DRAM Active` | Kernel은 떠 있지만 특정 자원을 기다리는가? |
| Scheduler 상태 | Running·Waiting 요청 수, KV Cache 사용률 | GPU에 들어오기 전부터 요청이 밀렸는가? |
| 서비스 결과 | p95 TTFT·TPOT, 요청·Token Throughput | GPU를 더 바쁘게 만든 결과가 사용자와 서버 모두에 이득인가? |

<details>
<summary><strong>운영 지표를 실제로 확인하는 짧은 예시</strong></summary>

vLLM은 기본 HTTP 서버의 `/metrics`에 Prometheus 지표를 노출합니다.[^5] 우선 원시 값을 확인할 때는 다음처럼 필요한 이름만 찾을 수 있습니다.

```bash
curl -s http://127.0.0.1:8000/metrics \
  | grep -E 'num_requests_(running|waiting)|kv_cache_usage|time_to_first_token|inter_token_latency'
```

Prometheus에서는 최근 5분의 p95 TTFT를 다음처럼 계산할 수 있습니다. `histogram_quantile`의 결과 단위는 초입니다.

```promql
histogram_quantile(
  0.95,
  sum(rate(vllm:time_to_first_token_seconds_bucket[5m])) by (le)
)
```

같은 시간대의 `vllm:num_requests_waiting`, `vllm:num_requests_running`, `vllm:kv_cache_usage_perc`를 겹쳐 보면 “GPU가 느린지”와 “GPU에 들어오기 전부터 밀렸는지”를 구분하기 쉬워집니다. 엔진마다 지표 이름과 측정 범위가 다르므로, 정확한 엔진별 명령은 9절에서 다시 확인합니다.

</details>

Batching은 이 가운데 **한 번에 계산할 일이 너무 적은 문제**를 줄입니다. 다만 요청이 없는데 Batch 크기만 키운다고 GPU가 채워지지는 않습니다. 먼저 서로 다른 요청의 무엇을 한 묶음으로 계산하는지부터 살펴보겠습니다.

## 2. Batching은 무엇을 함께 계산하나요?

세 사용자가 비슷한 시각에 요청을 보냈다고 해 보겠습니다. GPU가 요청 A를 끝낸 뒤 B, C를 차례로 처리하면 같은 모델 가중치를 사용한 작은 계산을 세 번 따로 실행하게 됩니다.

Batching은 세 사용자의 문장을 긴 문장 하나로 이어 붙이는 기능이 아닙니다. **각 요청에서 지금 계산할 부분만 모아 같은 모델 연산을 함께 실행하는 방식**입니다. 계산 결과와 KV Cache는 어느 요청에서 왔는지 계속 구분합니다.

### Batch와 Sequence의 관계

먼저 세 단어만 구분해 보겠습니다.

| 용어 | 이 글에서 뜻하는 것 | 언제 생기고 사라지나요? |
| --- | --- | --- |
| Request | 사용자가 서버에 보낸 질문 한 건 | API 요청이 들어오면 생기고 응답을 돌려주면 끝납니다. |
| Sequence | 모델이 이어서 완성하고 있는 답변 한 줄 | Prompt를 처리할 때 시작해 답변 생성이 끝날 때까지 이어집니다. |
| Batch | 이번 한 차례의 모델 계산에 함께 넣은 작업 묶음 | 계산을 시작할 때 만들고, 한 차례가 끝나면 사라집니다. |

일반적인 채팅에서는 Request A가 들어오면 Sequence A가 만들어집니다. Sequence A에는 A의 Prompt, 지금까지 생성한 토큰, 다음 계산에 필요한 KV Cache 상태가 연결됩니다. 답변이 완성될 때까지 이 흐름은 계속 살아 있습니다.

Batch는 더 짧게 존재합니다. Scheduler가 “이번 차례에는 A, B, C를 함께 계산하자”고 정하면 세 Sequence가 Batch 1에 들어갑니다. 계산이 끝났다고 A, B, C의 답변이 모두 끝난 것은 아닙니다. 아직 생성 중인 Sequence는 다음 Batch에도 다시 들어갑니다.

<div className="responsive-tech-figure">
  <BatchSequenceDesktop className="desktop-tech-figure" />
  <BatchSequenceMobile className="mobile-tech-figure" />
</div>

그림에서 Sequence B는 Batch 1, 2, 3에 계속 등장합니다. 같은 요청이 세 번 복제된 것이 아닙니다. **하나의 답변을 조금씩 이어 쓰기 위해 같은 Sequence가 여러 계산 차례를 지나가는 것**입니다. 반대로 Batch 2처럼 완료된 A를 빼거나, 새로 도착한 D를 넣으면 Batch 구성은 달라집니다. 뒤에서 살펴볼 Static Batching은 이 구성을 고정하고, Continuous Batching은 계산 차례마다 다시 조정합니다.

:::note 한 문장으로 다시 정리하면

<strong>Sequence는 끝날 때까지 이어지는 작업이고, Batch는 그 작업들 가운데 이번에 함께 계산할 대상을 잠시 모은 묶음입니다.</strong>

:::

<details>
<summary><strong>조금 더 깊게: vLLM의 max_num_seqs는 무엇을 세나요?</strong></summary>

vLLM의 `--max-num-seqs`는 **한 번의 Scheduler 반복에서 처리할 수 있는 Sequence 수의 상한**입니다.[^6] 고정된 Batch Size가 아니므로, 상한이 256이어도 대기 중인 요청이 10개라면 실제 Batch에는 그보다 적은 Sequence가 들어갑니다.

Sequence 수와 이번에 계산할 Token 위치 수는 별개입니다. 그래서 vLLM은 한 반복의 Token 위치 상한인 `--max-num-batched-tokens`도 둡니다.[^6] 예를 들어 생성 중인 A, B, C가 새 위치 하나씩 내놓는 Decode Batch라면 `3 Sequences`, `3 Batched Tokens`입니다. Prefill에서는 Sequence 하나가 여러 Token 위치를 내놓을 수 있습니다. 이 차이는 다음 절에서 그림으로 다시 보겠습니다.

일반적인 채팅은 Request 하나가 Sequence 하나로 이어집니다. 다만 한 Prompt에서 출력 후보를 여러 개 만들도록 `n > 1`을 지정하면 Request 하나가 여러 Sequence를 만들 수도 있습니다.[^7]

</details>

### Batch 안에서는 무엇을 모을까요?

실제 모델 계산에 들어가는 단위는 문장 전체가 아니라 **이번에 처리할 Token 위치**입니다. 각 위치는 모델 안에서 숫자 한 줄로 바뀝니다. 서로 다른 Sequence에서 나온 숫자 줄을 위아래로 쌓으면 GPU가 같은 가중치와 연산을 더 큰 입력에 적용할 수 있습니다.

예를 들어 Decode 중인 A, B, C가 있다면 각 Sequence가 새 Token 위치 하나씩 내놓습니다. 세 줄을 모아 계산한 뒤 첫째 줄의 결과는 A로, 둘째 줄은 B로, 셋째 줄은 C로 돌려보냅니다. 함께 계산해도 문맥과 출력은 섞이지 않습니다.

<details>
<summary><strong>조금 더 깊게: Hidden Size와 Linear 연산으로 보면</strong></summary>

토큰은 모델 안에서 문자가 아니라 숫자 묶음으로 표현됩니다. 이 숫자 묶음의 너비를 **Hidden Size**라고 부릅니다. Hidden Size가 4,096라면 토큰 위치 하나를 실수 4,096개로 표현한다는 뜻입니다.

**Linear 연산**은 이 숫자 묶음에 가중치 행렬을 곱해 새로운 숫자 묶음으로 바꾸는 계산입니다. Transformer의 Attention과 MLP 안에서 여러 번 사용됩니다. 이해를 위해 Hidden Size가 4이고 출력 너비가 3인 작은 예시부터 보겠습니다.

<div className="responsive-tech-figure">
  <LinearBatchDesktop className="desktop-tech-figure" />
  <LinearBatchMobile className="mobile-tech-figure" />
</div>

그림에서 토큰 위치 하나는 숫자 4개짜리 한 줄입니다. A, B, C의 위치를 모으면 세 줄짜리 입력 `X_batch`가 됩니다. 세 줄 모두 같은 가중치 `W`를 사용하므로 GPU는 이를 한 번의 큰 행렬 곱셈으로 다루기 좋습니다.

$$
\begin{aligned}
X_{\text{batch}} &\in \mathbb{R}^{N \times H} \\
W &\in \mathbb{R}^{H \times D} \\
Y = X_{\text{batch}}W &\in \mathbb{R}^{N \times D}
\end{aligned}
$$

- $N$은 이번 실행에 모은 토큰 위치 수이며 단위는 개입니다.
- $H$는 입력 Hidden Size, $D$는 해당 Linear 연산의 출력 너비입니다. 둘 다 한 토큰 위치가 가진 숫자의 개수입니다.
- $W$는 모든 요청이 함께 사용하는 모델 가중치입니다.
- $Y$의 각 행과 이후 Attention 정보, KV Cache는 어느 요청에서 왔는지 계속 구분합니다.

예를 들어 $H$와 $D$가 모두 4,096이라면, 위치 하나의 입력은 `[1, 4096]`입니다. 여덟 위치를 모으면 `[8, 4096]`이 되고, 같은 `[4096, 4096]` 가중치와 곱합니다. 실제 Transformer Forward는 Attention, MLP, 정규화 등 여러 Kernel로 이루어지므로 “Batch 하나가 Kernel 하나”라는 뜻은 아닙니다. 각 연산이 Batch로 모인 입력을 차례로 처리합니다.

</details>

<details>
<summary><strong>조금 더 깊게: 입력 길이가 다르면 Padding이 필요하지 않나요?</strong></summary>

구현 방식에 따라 다릅니다. 가장 단순한 방식은 가장 긴 입력에 맞춰 짧은 Sequence 뒤에 **Padding**을 붙이고, **Attention Mask**로 Padding 위치를 보지 못하게 가리는 것입니다. 길이가 4, 2, 3인 입력 세 개를 길이 4에 맞추면 12칸 중 3칸이 Padding입니다.

<div className="responsive-tech-figure">
  <PaddingPackedDesktop className="desktop-tech-figure" />
  <PaddingPackedMobile className="mobile-tech-figure" />
</div>

최신 LLM 서빙 엔진은 처리할 토큰 위치만 연속으로 모으고, Sequence의 시작 위치와 길이를 별도 Metadata로 넘기는 **Packed 형태**를 많이 사용합니다. vLLM V1 Model Runner도 Scheduler가 정한 요청별 토큰 수를 이용해 연속된 입력과 위치 정보를 준비합니다.[^8] 이 경우 위 예시는 Padding을 빼고 실제 토큰 9개만 모을 수 있습니다. 다만 정확한 메모리 배치와 지원 방식은 Attention Backend와 Kernel 구현에 따라 달라집니다.

</details>

:::warning Batch는 사용자의 문맥을 섞지 않습니다

함께 쓰는 것은 모델 가중치와 연산 호출입니다. 요청별 Attention 범위, 위치 정보, Activation, KV Cache와 출력은 분리되어야 합니다. Batch Size를 키운다고 요청 A가 요청 B의 Prompt를 읽는 구조가 되지는 않습니다.

:::

지금까지는 여러 Sequence가 한 Batch에 들어갈 수 있다는 관계를 봤습니다. 이제 Batch 안에 실제로 들어가는 Token 위치 수를 살펴보겠습니다. Prefill과 Decode는 바로 이 수가 크게 다릅니다.

## 3. Prefill과 Decode는 Batch에서 어떻게 만날까요?

[Autoregressive Decoding 글](/llm-autoregressive-decoding)에서 살펴봤듯 LLM 추론은 Prompt를 읽는 Prefill과 다음 Token을 반복해서 만드는 Decode로 나뉩니다. 여기서는 먼저 요청 A 하나만 따라가 보겠습니다.

요청 A의 Prompt가 6개 Token으로 나뉘었다고 하겠습니다. 엔진에는 답변 흐름인 **Sequence A 하나**가 생깁니다.

- Prefill에서는 Sequence A의 Prompt 위치 6개를 계산합니다. 따라서 `Sequence 1개`, `Batched Token 6개`입니다.
- Prefill이 끝나면 Sequence A는 사라지지 않습니다. 같은 흐름이 Decode로 넘어갑니다.
- Decode에서는 다음 Token을 놓을 새 위치 하나를 계산합니다. A만 생성 중이라면 `Sequence 1개`, `Batched Token 1개`입니다.

Sequence 수는 계속 1개인데 Batched Token 수가 6개에서 1개로 줄었습니다. **Sequence는 답변의 흐름을 세고, Batched Token은 이번 계산에 넣은 위치를 세기 때문**입니다.

<div className="responsive-tech-figure">
  <PrefillDecodeDesktop className="desktop-tech-figure" />
  <PrefillDecodeMobile className="mobile-tech-figure" />
</div>

이번에는 A뿐 아니라 B와 C도 답변을 생성 중이라고 해 보겠습니다. Decode 반복에서 A, B, C가 새 위치 하나씩 내놓으면 `Sequence 3개`, `Batched Token 3개`가 됩니다. 활성 Sequence가 많아질수록 Decode Batch에도 함께 계산할 숫자 줄이 늘어납니다.

Prefill은 한 Sequence에서도 Prompt의 여러 위치를 계산하므로 한 차례의 계산량이 비교적 큽니다. 같은 모델 가중치를 읽은 뒤 여러 위치의 결과를 만들고, 각 위치의 K/V를 KV Cache에 기록합니다. Decode는 Sequence마다 새 위치 하나를 계산하면서 기존 KV Cache를 반복해서 읽고 새 K/V 한 칸을 덧붙입니다.[^9]

이 차이 때문에 GPU를 쓰는 모양도 달라집니다. Prefill은 한 번에 계산할 위치가 많아 큰 행렬 연산을 만들기 쉽습니다. Decode는 Sequence 수가 적으면 한 차례에 처리할 위치도 적습니다. 반대로 활성 Sequence를 너무 많이 모으면 KV Cache 읽기와 한 반복의 실행 시간이 늘어날 수 있습니다. Prefill이라고 항상 계산 자원이 가득 차고 Decode라고 항상 메모리만 기다리는 것은 아닙니다. 실제 비율은 모델, GPU, 정밀도와 Kernel에 따라 달라집니다.

### Prefill과 Decode가 같은 Batch에 들어갈 수도 있을까요?

가능하지만 모든 엔진과 설정이 그렇게 실행하는 것은 아닙니다. Scheduler가 Prefill을 한 차례 실행하고 다음 차례에 Decode를 실행할 수도 있습니다. 이 경우 같은 GPU를 번갈아 쓰더라도 두 단계는 서로 다른 Batch입니다.

혼합 실행을 지원하면 Prefill의 여러 위치와 Decode의 한 칸짜리 위치를 같은 Token Budget에 넣을 수 있습니다. 예를 들어 다음 묶음에는 Sequence가 3개이고 Token 위치가 8개 있습니다.

```text
이번 Token Budget: 8개

요청 A의 Prefill Chunk: 6개 토큰
요청 B의 Decode:       1개 토큰
요청 C의 Decode:       1개 토큰
---------------------------------
이번에 계산할 위치:    8개 토큰
```

<details>
<summary><strong>조금 더 깊게: 혼합 Batch가 등장한 배경</strong></summary>

Orca는 2022년에 요청 전체가 아니라 생성 반복마다 실행 대상을 다시 고르는 Iteration-level Scheduling과, 함께 묶을 수 있는 Transformer 연산만 묶는 Selective Batching을 제안했습니다.[^10] 혼합 Batch에서도 요청별 Attention 경계가 사라지는 것은 아닙니다. Sequence 길이와 위치 정보는 Metadata로 따로 전달됩니다.

긴 Prefill 전체를 Decode와 한꺼번에 섞으면 이미 생성 중인 요청의 다음 Token이 오래 멈출 수 있습니다. Sarathi-Serve는 긴 Prefill을 Chunk로 나누어 Decode와 함께 넣고, Decode를 덜 방해하면서 한 반복의 작업량을 채우는 방식을 제시했습니다.[^11]

</details>

:::note Continuous Batching과 Prefill·Decode 혼합은 같은 말이 아닙니다

Continuous Batching의 핵심은 요청 전체가 끝날 때까지 Batch 구성을 고정하지 않고, 생성 반복마다 완료된 Sequence를 빼고 새 Sequence를 받을 수 있다는 점입니다. Prefill과 Decode를 같은 Model Forward에 실제로 섞는지는 Scheduler 정책과 Chunked Prefill 지원에 따라 달라집니다.

:::

이 구분은 시리즈의 **Prefill/Decode Disaggregation** 편에서도 이어집니다. 같은 GPU에서 두 단계를 함께 처리하면 계산 중심의 Prefill과 반복적인 KV Cache 읽기 중심의 Decode가 자원과 실행 시간을 나눠 씁니다. #24에서는 두 흐름을 서로 다른 Worker로 보낼 때 KV Cache를 어떻게 옮기고, 어떤 지표를 각각 최적화해야 하는지 살펴볼 예정입니다.

이제 도착 시각이 다른 요청을 어떻게 한 묶음으로 만들고, 생성 도중 생긴 빈자리를 어떻게 다시 쓸 수 있는지 살펴보겠습니다.

## 4. Dynamic Batching은 무엇을 개선하고 무엇을 남길까요?

실제 서비스에서 요청은 같은 순간에 가지런히 도착하지 않습니다. A가 먼저 오고, 2ms 뒤에 B, 다시 3ms 뒤에 C가 올 수 있습니다. 도착할 때마다 바로 실행하면 작은 Batch를 여러 번 보내게 됩니다. 반대로 항상 요청 8개가 모일 때까지 기다리면 트래픽이 적을 때 첫 요청이 지나치게 오래 대기합니다.

Dynamic Batching은 **모델을 실행하기 직전에 대기열을 확인하고, 그때 모여 있는 요청으로 Batch를 만드는 방식**입니다. 보통 다음 두 조건 가운데 하나를 만족하면 실행합니다.

- Batch가 허용한 크기나 Token 예산에 도달했습니다.
- 더 기다릴 수 있는 시간이 끝났습니다.

예를 들어 최대 4개를 묶되 첫 요청을 6ms보다 오래 기다리게 하지 않는다고 하겠습니다. 0ms에 A, 2ms에 B, 5ms에 C가 도착하면 6ms에 `[A, B, C]`를 실행할 수 있습니다. 네 번째 요청이 오지 않았더라도 시간 제한이 끝났으므로 세 개만 보냅니다.

<div className="responsive-tech-figure">
  <DynamicBatchDesktop className="desktop-tech-figure" />
  <DynamicBatchMobile className="mobile-tech-figure" />
</div>

NVIDIA Triton의 Dynamic Batcher도 현재 대기 중인 요청으로 가능한 큰 Batch를 만들며, 필요하면 `max_queue_delay_microseconds`만큼 기다려 더 많은 요청을 받을 수 있습니다. 기본 설정은 Batch를 채우려고 일부러 기다리지 않습니다.[^12] 즉, Dynamic Batching은 반드시 지연 시간을 추가하는 기능이 아니라 **현재 대기열에 맞춰 실행 크기를 바꾸는 Scheduler 정책**입니다.

이 방식은 요청이 정확히 동시에 들어와야 한다는 조건을 없애고, 작은 CUDA 연산을 여러 번 실행하는 일을 줄여 줍니다. 트래픽이 충분하고 짧은 수집 시간이 허용될 때 초기 Batch를 크게 만들기 쉽습니다. 하지만 두 가지 문제는 남습니다.

첫째, 요청이 드물면 기다려도 함께 묶을 요청이 없습니다. 이때는 Batch가 작게 실행되거나, 설정한 대기 시간만큼 Latency만 늘 수 있습니다.

둘째, **요청 단위로 만든 Batch를 생성이 끝날 때까지 고정한다면** 출력 길이 차이는 해결되지 않습니다. A가 100개, B가 10개, C가 60개 Token을 생성할 때 B의 자리는 먼저 비지만, 새 요청 D가 그 자리에 들어오지 못합니다. Dynamic Batching은 “출발할 때 누구를 태울지”는 개선하지만, 그 자체만으로 “운행 중 생긴 빈자리를 교체하는 문제”까지 해결하지는 않습니다.

:::warning 제품마다 Dynamic Batching이라는 이름의 범위가 다릅니다

일반적인 추론 서버에서는 실행 직전 요청을 모으는 기능을 Dynamic Batching이라고 부릅니다. LLM 엔진 문서에서는 생성 반복마다 Batch를 다시 만드는 Continuous Batching까지 Dynamic Batching이라고 부르기도 합니다. 이 글은 두 동작을 구분하기 위해 요청 수집 단계는 Dynamic, 생성 반복 단계는 Continuous라고 부르겠습니다.

:::

Dynamic Batching은 특정 LLM 논문 한 편에서 처음 발명된 기법이라기보다, 온라인 추론 서버에서 요청 도착 시간을 흡수하는 일반적인 Scheduler 방식에 가깝습니다. LLM에서는 다음 단계가 더 중요합니다. 답변 길이가 다른 Sequence를 생성 도중에도 교체할 수 있어야 합니다.

## 5. Continuous Batching은 빈자리를 어떻게 다시 채울까요?

Continuous Batching은 **Token 생성 반복이 끝날 때마다 실행 대상을 다시 고르는 방식**입니다. Iteration-level Batching 또는 In-flight Batching이라고도 부릅니다. 한 요청의 답변 전체가 끝날 때까지 Batch 구성을 붙잡아 두지 않습니다.[^13]

Batch 1에 A, B, C가 들어갔다고 하겠습니다. 첫 Decode 반복 뒤에도 세 요청이 모두 생성 중이라면 다음 반복에도 A, B, C가 들어갑니다. 몇 번 뒤 B가 EOS Token을 만들거나 최대 출력 길이에 도달하면 B는 완료됩니다. Scheduler는 B의 상태를 빼고, 메모리와 Token 예산이 허용하면 대기 중인 D를 다음 반복에 넣습니다.

<div className="responsive-tech-figure">
  <ContinuousBatchDesktop className="desktop-tech-figure" />
  <ContinuousBatchMobile className="mobile-tech-figure" />
</div>

그림은 각 Scheduler 반복에서 관리하는 대상을 보여 줍니다. D의 Prefill을 A와 C의 Decode와 같은 Model Forward에 섞는지는 엔진 정책에 따라 다릅니다. 혼합 실행을 하지 않는 엔진은 D의 Prefill을 별도 실행한 뒤, 다음 Decode Batch부터 D를 넣을 수 있습니다.

그림의 `빈자리`는 GPU 메모리에 고정된 좌석 하나가 있다는 뜻이 아닙니다. Scheduler가 관리하는 **동시 Sequence 수, 한 반복의 Batched Token 수, 남은 KV Cache 공간**을 쉽게 표현한 말입니다. B가 끝나면 B의 KV Cache를 해제할 수 있고, 확보한 예산 안에서 D의 Prefill을 예약합니다. Prefill을 마친 D는 이후 Decode 대상으로 계속 유지됩니다.

동작을 단순화하면 다음 순서를 반복합니다.

```text
1. 방금 계산을 마친 Sequence 가운데 완료된 요청을 제거합니다.
2. 계속 생성할 Sequence를 다음 반복에 다시 예약합니다.
3. 남은 Sequence·Token·KV Cache 예산으로 대기 요청을 받습니다.
4. 이번 Batch를 실행하고, 요청별 결과와 상태를 갱신합니다.
```

이 생각을 LLM 서빙 구조로 분명하게 제시한 대표 연구가 2022년 OSDI에 발표된 Orca입니다. Orca는 요청 전체가 아닌 생성 반복 단위로 Scheduler가 개입하는 `Iteration-level Scheduling`을 제안했습니다.[^10] 이후 엔진들은 Continuous Batching, In-flight Batching 같은 이름으로 같은 계열의 동작을 구현했습니다.

새 요청이 생겼다고 매 반복마다 무조건 넣는 것은 아닙니다. 새 Sequence를 시작하려면 Prompt를 처리하는 Prefill이 필요하고, KV Cache 공간도 확보해야 합니다. 긴 Prefill을 통째로 넣으면 이미 생성 중인 요청의 다음 Decode가 늦어질 수 있습니다. 그래서 Scheduler는 Decode를 우선하거나, Prefill을 Chunk로 나누거나, 일정 횟수 뒤에 대기 요청을 받는 정책을 함께 사용합니다.

Continuous Batching의 직접적인 이점은 **먼저 끝난 요청의 자원을 다음 요청이 바로 이어받는 것**입니다. 길이가 제각각인 채팅 요청이 계속 들어오는 환경에서 GPU의 빈 실행 구간과 대기 시간을 줄이고 서버 전체 Output Token Throughput을 높일 수 있습니다. 반면 요청이 하나뿐이면 채울 빈자리가 없으므로 단일 요청의 생성 속도를 자동으로 높여 주지는 않습니다. 너무 많은 Sequence를 동시에 유지하면 각 Decode 반복이 길어져 TPOT가 나빠질 수도 있습니다.

:::note Dynamic은 출발 전, Continuous는 생성 도중을 봅니다

Dynamic Batching은 실행 직전 대기열에서 초기 묶음을 만듭니다. Continuous Batching은 생성 반복마다 완료된 Sequence를 빼고 다음 대상을 다시 고릅니다. 실제 LLM 엔진은 두 생각을 하나의 Scheduler 안에서 함께 사용합니다.

:::

## 6. Batching을 키우면 CUDA 연산과 GPU 메모리는 어떻게 달라질까요?

“Batch를 키운다”는 말은 하나의 설정만 뜻하지 않습니다. 동시에 실행할 Sequence 수를 늘릴 수도 있고, 한 반복에 처리할 Token 위치 수를 늘릴 수도 있습니다. Dynamic Batching이라면 더 큰 묶음을 만들기 위해 요청 수집 시간을 늘리는 방법도 있습니다. 세 조정은 GPU와 사용자에게 서로 다른 영향을 줍니다.

먼저 CUDA 연산을 보겠습니다. 요청을 하나씩 실행하면 Transformer의 각 Layer에서 작은 행렬 연산과 여러 Kernel을 요청 수만큼 따로 호출합니다. 여러 위치를 한 Batch로 모으면 비슷한 Kernel 호출 흐름에 더 큰 입력을 넣을 수 있습니다. CPU와 Driver의 Kernel 실행 비용을 여러 요청이 나누어 부담하고, 작은 행렬-벡터 연산이 더 큰 행렬-행렬 연산에 가까워집니다.[^14][^15]

<div className="responsive-tech-figure">
  <BatchResourceDesktop className="desktop-tech-figure" />
  <BatchResourceMobile className="mobile-tech-figure" />
</div>

Hidden Size와 출력 너비가 모두 4,096인 FP16 Linear 연산을 다시 예로 들겠습니다. 가중치 행렬은 Batch 크기와 상관없이 다음과 같이 약 32MiB입니다.

$$
4096 \times 4096 \times 2\ \text{bytes} = 32\ \text{MiB}
$$

Token 위치가 하나라면 이 연산은 약 3,360만 FLOP을 수행합니다. 여덟 위치를 한 번에 넣으면 약 2억 6,840만 FLOP으로 계산량은 8배가 되지만, 가중치 행렬의 크기는 그대로입니다. GPU Kernel은 Tile 안에서 같은 가중치 데이터를 여러 행 계산에 재사용할 기회를 얻습니다. 이 때문에 Batch가 너무 작을 때보다 메모리에서 읽어 온 데이터당 계산량, 즉 **연산 집약도**가 높아질 수 있습니다.[^14]

다만 “Batch 8이면 HBM에서 가중치를 정확히 8분의 1만 읽는다”는 뜻은 아닙니다. 실제 전송량은 GPU Cache, Kernel Tile, 연산 결합과 모델 구조에 따라 달라집니다. Batch를 키우면 계산 효율이 좋아질 가능성이 커진다고 이해하는 편이 정확합니다.

메모리는 항목별로 다르게 변합니다.

| GPU 메모리 항목 | Batch를 키웠을 때 | 이유 |
| --- | --- | --- |
| 모델 가중치 | 거의 고정 | 같은 모델 Parameter를 모든 Sequence가 공유합니다. |
| Activation·임시 Workspace | 대체로 증가 | 이번 반복에 동시에 계산할 Token 위치와 Tensor 크기가 커집니다. |
| KV Cache | 활성 Sequence와 누적 길이에 따라 증가 | 각 Sequence의 문맥에 맞는 K/V가 필요합니다. 공통 Prefix를 공유한 Block은 예외입니다. |
| Scheduler·입출력 Buffer | 구현에 따라 증가 | 더 큰 실행 Shape와 Metadata를 담을 공간이 필요합니다. |

위 Linear 연산의 입력과 출력만 계산하면 FP16에서 Token 위치 하나당 각각 `4096 × 2 bytes = 8KiB`입니다. 입력과 출력을 합쳐 N=1이면 약 16KiB, N=8이면 약 128KiB입니다. 이것은 Linear 한 번의 단순 예시일 뿐입니다. 실제 추론에서는 여러 Layer의 임시 Tensor, Attention Workspace와 엔진 Buffer가 추가됩니다.

KV Cache는 순간적인 Batch 크기만으로 결정되지 않습니다. 예를 들어 이번 반복에서 8개 Sequence만 계산하더라도 각 Sequence가 이미 2,000개 Token의 문맥을 가지고 있다면 1만 6,000개 Token 위치의 K/V를 유지해야 합니다. 공통 Prefix 공유가 없고 길이 분포가 비슷한 상태에서 동시 Sequence를 32개로 늘린다면 KV Cache 요구량도 대략 네 배 방향으로 커집니다. 정확한 바이트 수는 모델의 Layer 수, KV Head 수, Head Dimension, 저장 정밀도와 Prefix Cache 공유량에 따라 달라집니다.

따라서 Batch를 키울수록 계속 이득을 보는 것은 아닙니다. GPU를 채우기 전에는 Prefill의 Input Token Throughput이나 Decode의 Output Token Throughput이 빠르게 늘 수 있지만, 그 뒤에는 증가 폭이 작아집니다. 반면 한 반복의 실행 시간, Activation과 KV Cache 압력은 계속 커질 수 있습니다. 메모리가 부족해지면 새 요청을 받지 못하고, 엔진 정책에 따라 KV Cache Preemption과 재계산이 발생해 오히려 처리량이 떨어질 수 있습니다.

## 7. Output Token Throughput을 높이면 TTFT와 TPOT는 왜 나빠질 수 있을까요?

Batching의 목표를 “가장 큰 Batch”로 잡으면 운영 지표가 쉽게 어긋납니다. 서버는 1초에 더 많은 출력 Token을 만들지만, 각 사용자는 첫 Token과 다음 Token을 더 오래 기다릴 수 있습니다. 서버 전체의 Output Token Throughput과 요청 하나의 생성 속도는 같은 값이 아닙니다.

:::note 이 절에서 말하는 Throughput의 종류

[이전 글](/llm-serving-metrics)에서는 Throughput을 Request, Input Token, Output Token, Total Token의 네 종류로 나눴습니다. 이 절의 `Throughput`은 그중 **Output Token Throughput**을 뜻합니다. 측정 시간 동안 서버가 생성한 모든 요청의 출력 Token 수를 더한 뒤, 측정 시간(초)으로 나눈 값입니다. 단위는 Token/s입니다.

예를 들어 10초 동안 여러 요청에 걸쳐 출력 Token 1만 5천 개를 생성했다면 1,500 Token/s입니다. 이는 Request Throughput이나 입력까지 더한 Total Token Throughput이 아닙니다. TPOT를 초/Token 단위로 나타냈을 때 그 역수인 $1/\text{TPOT}$, 즉 요청 하나의 생성 속도와도 다릅니다.

:::

<div className="responsive-tech-figure">
  <ThroughputLatencyDesktop className="desktop-tech-figure" />
  <ThroughputLatencyMobile className="mobile-tech-figure" />
</div>

TTFT가 나빠지는 경로는 두 가지입니다. Dynamic Batcher가 더 큰 묶음을 만들려고 잠시 기다리면 그 시간이 첫 Token 전에 더해집니다. GPU가 이미 큰 Batch를 실행 중이라면 새 요청은 Scheduler 대기열에서 실행 기회를 기다립니다. Continuous Batching이 빈자리를 빨리 만들더라도, 동시 Sequence 한도를 이미 채웠거나 KV Cache가 부족하면 바로 들어갈 수 없습니다.

TPOT는 Decode 한 반복의 길이에 영향을 받습니다. 활성 Sequence가 늘면 한 반복에서 처리할 위치와 읽어야 할 KV Cache가 늘어납니다. 여기에 긴 Prefill까지 같은 실행에 들어오면 기존 요청은 다음 Decode 결과가 나올 때까지 더 오래 기다릴 수 있습니다. 즉, GPU가 한 번에 더 많은 사용자의 일을 처리하는 동안 각 사용자의 Token 간격은 길어질 수 있습니다.

하지만 Batch 관련 값을 키우면 TTFT와 TPOT가 항상 함께 나빠지는 것은 아닙니다. 예를 들어 vLLM의 Chunked Prefill 정책에서는 `max_num_batched_tokens`를 작게 잡으면 Prefill이 Decode를 덜 막아 ITL·TPOT에 유리하고, 크게 잡으면 한 번에 더 많은 Prefill Token을 처리해 TTFT와 Input Token Throughput에 유리할 수 있습니다.[^16] 반대로 `max_num_seqs`를 지나치게 키우면 Decode 한 반복이 무거워져 TPOT가 나빠질 수 있습니다. 어떤 제한을 바꿨는지 구분해야 합니다.

아래 숫자는 경향을 설명하기 위한 가상 예시입니다. 실제 성능값이 아닙니다.

| 동시 실행 상한 | Output Token Throughput | p95 TTFT | p95 TPOT | 해석 |
| ---: | ---: | ---: | ---: | --- |
| 8 Sequences | 800 Token/s | 180ms | 30ms | GPU에 여유가 남습니다. |
| 32 Sequences | 1,500 Token/s | 320ms | 45ms | 처리량 증가가 큰 구간입니다. |
| 128 Sequences | 1,550 Token/s | 900ms | 85ms | 처리량은 거의 그대로인데 대기가 커졌습니다. |

이 예시에서 128은 Output Token Throughput만 보면 가장 큰 값입니다. 하지만 사용자가 첫 Token을 900ms 기다리고 이후 Token도 85ms 간격으로 받는다면 서비스 목표에 맞지 않을 수 있습니다. 운영에서는 p95 TTFT와 TPOT의 허용 범위를 먼저 정한 뒤, 그 범위 안에서 Output Token Throughput이 가장 높은 지점을 찾는 편이 안전합니다.

부하 테스트에서는 다음 순서로 값을 같이 봅니다.

1. 요청 도착률과 동시성을 조금씩 높입니다.
2. Output Token Throughput이 계속 늘어나는지 확인합니다.
3. 같은 구간의 p95 TTFT와 TPOT, Waiting 요청 수를 확인합니다.
4. Output Token Throughput 증가가 멈추거나 Latency 목표를 넘는 직전의 설정을 후보로 잡습니다.
5. 짧은 요청과 긴 요청을 섞어 길이 불균형에서도 같은 결과가 나오는지 다시 확인합니다.

평균값만 보면 일부 긴 대기 요청이 가려집니다. Batch 정책을 조정할 때는 p50뿐 아니라 p95와 p99를 함께 보고, 입력·출력 길이 분포도 고정해야 합니다. 이제 이 원칙을 vLLM, SGLang과 TGI의 실제 제한값과 지표에 연결해 보겠습니다.

## 8. vLLM, SGLang, TGI에서는 무엇을 조정하고 확인할까요?

2026년 8월 2일에 확인한 최신 안정 버전은 vLLM `0.26.0`, SGLang `0.5.16`, TGI `3.3.7`입니다. RC와 nightly는 제외했습니다.[^17][^19][^21] 세 엔진 모두 요청을 생성 도중에 합류시키는 Continuous Batching 계열의 Scheduler를 사용하지만, 제한을 표현하는 단위와 기본값은 서로 다릅니다.

:::note 숫자를 복사하기 전에 설치 버전부터 확인합니다

아래 옵션은 명시한 버전의 공식 문서와 해당 Tag의 소스를 기준으로 확인했습니다. 이 글을 작성한 환경에는 세 엔진이 설치되어 있지 않아 로컬 `--help` 출력까지 실행하지는 못했습니다. 실제 서버에서는 `vllm --version`, `python -m sglang.launch_server --help`, `text-generation-launcher --version`으로 버전을 확인한 뒤 같은 버전의 도움말을 우선해야 합니다.

:::

<div className="responsive-tech-figure">
  <EngineBatchingDesktop className="desktop-tech-figure" />
  <EngineBatchingMobile className="mobile-tech-figure" />
</div>

그림의 세 열은 같은 질문을 서로 다른 이름으로 표현한 것입니다. **동시에 몇 요청을 실행할지**, **한 번에 몇 Token을 계산하거나 메모리에 둘지**, **대기 요청을 언제 합류시킬지**를 구분해서 봐야 합니다. 이름에 `concurrent`, `batch`, `running`이 들어간다고 모두 현재 GPU Batch의 Sequence 수를 뜻하지는 않습니다.

### vLLM은 Sequence 수와 한 반복의 Token 예산을 따로 제한합니다

vLLM `0.26.0`에서 `--max-num-seqs`는 한 Scheduler 반복에 처리할 최대 Sequence 수이고, `--max-num-batched-tokens`는 같은 반복에 처리할 최대 Token 수입니다. 두 옵션의 CLI 기본값은 `None`, 즉 엔진이 실행 환경에 맞춰 정하는 자동값입니다. 반면 `--gpu-memory-utilization`은 모델 실행기에 내어 줄 GPU 메모리 비율이며 기본값은 `0.92`입니다.[^17]

처음에는 자동값으로 실행해 시작 로그를 남긴 뒤, 아래처럼 설치 버전의 옵션을 확인합니다.

```bash
vllm serve --help \
  | grep -E 'max-num-seqs|max-num-batched-tokens|gpu-memory-utilization|performance-mode'
```

다음 명령은 옵션을 어디에 넣는지 보여 주는 **동작 확인용 예시**입니다. `64`, `4096`, `0.90`이 모든 모델과 GPU에 맞는 권장값이라는 뜻은 아닙니다.

```bash
vllm serve <model_id> \
  --max-num-seqs 64 \
  --max-num-batched-tokens 4096 \
  --gpu-memory-utilization 0.90
```

`max-num-seqs`를 높였는데 `num_requests_waiting`이 줄고 Output Token Throughput이 계속 오른다면 동시 실행 여유를 활용한 것입니다. 반대로 `iteration_tokens_total`이 기존 Token 상한에 닿지 않거나 KV Cache 사용률만 높아진다면 상한을 더 키워도 이득이 적습니다. `/metrics`에서는 다음 항목을 먼저 찾을 수 있습니다.[^18]

```bash
curl -s http://127.0.0.1:8000/metrics \
  | grep -E 'iteration_tokens_total|num_requests_(running|waiting)|kv_cache_usage_perc|generation_tokens|time_to_first_token|inter_token_latency'
```

Prometheus에서 서버 전체 Output Token Throughput은 Counter의 초당 증가량으로 계산합니다. 여러 Replica를 합칠 때는 `model_name`, `instance` 같은 Label의 중복 집계 여부도 확인해야 합니다.

```promql
sum(rate(vllm:generation_tokens_total[1m]))
```

<details>
<summary><strong>vLLM 0.26의 performance-mode는 언제 볼까요?</strong></summary>

`--performance-mode`의 기본값은 `balanced`입니다. `interactivity`는 작은 Batch의 요청별 Latency를, `throughput`은 높은 동시성의 전체 Token/s를 우선하는 실행 설정을 묶어 적용합니다.[^17] 여러 내부 선택이 함께 바뀌므로 처음부터 이 값과 개별 Batch 상한을 동시에 바꾸면 원인을 찾기 어렵습니다. 기본 모드에서 입력·출력 길이와 동시성을 고정해 기준값을 만든 뒤 비교하는 편이 낫습니다.

</details>

### SGLang은 실행 요청 수와 KV 메모리 풀을 함께 봅니다

SGLang `0.5.16`의 `--max-running-requests`는 동시에 실행할 최대 요청 수입니다. `--chunked-prefill-size`는 긴 Prefill을 나눌 때 Chunk 하나의 최대 Token 수이며, `-1`이면 Chunked Prefill을 끕니다. 두 값은 기본적으로 하드웨어에 맞춰 자동 계산됩니다. `--mem-fraction-static`도 자동값이며, 모델 가중치와 KV Cache 메모리 풀에 사용할 GPU 메모리 비율을 정합니다.[^19]

`--max-total-tokens`는 이름만 보면 요청별 상한처럼 보이지만, SGLang에서는 **메모리 풀에 담을 총 Token 수**입니다. 기본값은 자동 계산이고 공식 소스도 주로 개발과 디버깅에 쓰는 옵션이라고 설명합니다. 보통은 이 값을 직접 고정하기보다 시작 로그의 `max_total_num_tokens`, `chunked_prefill_size`, `max_running_requests`, `available_gpu_mem`을 먼저 확인합니다.

아래 예시에서는 동시 실행 요청과 Prefill Chunk만 바꾸고 Prometheus 지표를 켭니다. 여기의 숫자도 비교 실험을 시작하기 위한 예시입니다.

```bash
python -m sglang.launch_server \
  --model-path <model_id> \
  --port 30000 \
  --max-running-requests 64 \
  --chunked-prefill-size 4096 \
  --enable-metrics
```

`sglang:num_running_reqs`와 `sglang:num_queue_reqs`는 실행 중인 요청과 대기 요청을 나눠 보여 줍니다. `sglang:token_usage`가 메모리 풀 압력을, `sglang:gen_throughput`이 현재 생성 처리량을 보여 줍니다. TTFT와 Token 간격은 Histogram으로 함께 확인합니다.[^20]

```bash
curl -s http://127.0.0.1:30000/metrics \
  | grep -E 'num_(running|queue)_reqs|token_usage|gen_throughput|generation_tokens_total|time_to_first_token|inter_token_latency'
```

Prefill 중 OOM이 난다면 `chunked-prefill-size`를 줄이는 방향을, Decode 중 OOM이나 잦은 Request Retraction이 보인다면 `max-running-requests`를 줄이는 방향을 먼저 시험합니다. `mem-fraction-static`을 높이면 KV Cache 풀은 커지지만 Activation과 CUDA Graph가 쓸 여유가 줄어 OOM 위험이 커집니다.[^19]

### TGI는 요청 수신 상한과 실제 Batch 예산을 구분해야 합니다

TGI `3.3.7`의 `--max-concurrent-requests`는 기본값이 `128`이지만, **GPU에서 동시에 실행하는 Batch size가 아닙니다.** 서버가 받아들일 동시 요청 수의 상한이며, 초과 요청을 오래 쌓아 두는 대신 거절해 Backpressure를 거는 값입니다. 실제 Batch의 메모리 예산은 `--max-batch-total-tokens`가 정하고, 지정하지 않으면 엔진이 자동으로 계산합니다.[^21]

`--waiting-served-ratio`는 실행 중인 요청 수와 대기 요청 수의 비율을 보고 새 Prefill을 고려할 시점을 정하며 `3.3.7` 기본값은 `0.3`입니다. `--max-waiting-tokens`는 실행 중인 Batch가 몇 Token을 생성하면 대기 요청 합류를 강제로 다시 검토할지 정하며 기본값은 `20`입니다. 너무 작으면 새 Prefill이 Decode를 자주 끊어 TPOT가 나빠질 수 있고, 너무 크면 새 요청의 Queue Time과 TTFT가 길어집니다.[^21]

```bash
text-generation-launcher \
  --model-id <model_id> \
  --max-concurrent-requests 128 \
  --waiting-served-ratio 0.3 \
  --max-waiting-tokens 20
```

여기서 `--max-total-tokens`는 `--max-batch-total-tokens`와 다릅니다. 앞의 값은 **요청 하나의 입력 Token과 최대 출력 Token을 합친 예산**, 뒤의 값은 **실행 Batch 전체가 차지할 수 있는 Token 예산**입니다. 두 값을 바꿔 놓고 같은 Batch 옵션이라고 해석하면 메모리와 동시성 변화를 잘못 읽게 됩니다.

TGI는 기본 `9000` 포트의 `/metrics`에서 현재 Batch 크기, Batch Token 수, 다음 Batch 크기와 Queue를 보여 줍니다.[^22]

```bash
curl -s http://127.0.0.1:9000/metrics \
  | grep -E 'tgi_batch_(current_size|current_max_tokens|next_size|forward_duration)|tgi_queue_size|tgi_request_(queue_duration|duration|mean_time_per_token_duration|generated_tokens)'
```

<details>
<summary><strong>TGI 문서의 기본값이 서로 다르게 보일 때</strong></summary>

과거 Architecture 문서에는 `waiting_served_ratio` 기본값이 `1.2`로 남아 있지만, `3.3.7` Tag의 Launcher 소스와 현재 Launcher Reference에는 `0.3`으로 정의되어 있습니다.[^21] 설치한 버전의 `text-generation-launcher --help`를 가장 먼저 확인해야 하는 이유입니다.

또한 TGI는 현재 Maintenance Mode이며 GitHub 저장소도 2026년 3월 21일에 Archive되었습니다. 기존 배포를 바로 중단해야 한다는 뜻은 아니지만, 새 기능을 기준으로 엔진을 선택한다면 공식 안내가 권하는 vLLM이나 SGLang도 함께 검토할 필요가 있습니다.[^23]

</details>

### 옵션보다 먼저 같은 부하를 재현해야 합니다

세 엔진 모두 처음부터 상한을 크게 고정하기보다 자동값을 기준선으로 삼는 편이 안전합니다. 같은 모델과 정밀도, 입력·출력 길이 분포, 요청 도착률을 유지한 채 다음 순서로 한 값씩 바꿉니다.

1. 시작 로그에서 엔진이 계산한 Sequence·Token·KV Cache 한도를 기록합니다.
2. Output Token Throughput과 p95 TTFT·TPOT, Running·Waiting, KV 사용률을 함께 저장합니다.
3. 대기열이 쌓이면서 GPU 메모리에 여유가 있을 때만 동시 실행 상한을 한 단계 올립니다.
4. 긴 Prefill이 Decode를 막는다면 Prefill Token 예산이나 Chunk 크기를 따로 조정합니다.
5. Output Token Throughput이 거의 늘지 않거나 p95 Latency가 허용 범위를 넘으면 직전 설정으로 돌아갑니다.

옵션 이름은 달라도 판단 기준은 같습니다. **실제 Batch가 커졌는지**, **그 결과 서버 전체의 Output Token Throughput이 늘었는지**, **사용자의 TTFT와 TPOT가 감당할 범위인지**를 한 화면에서 확인해야 합니다.

## 9. Batch를 채웠다면 KV Cache를 담을 자리도 필요합니다

이번 글에서 살펴본 Batching은 **어떤 Sequence를 같은 모델 연산에 넣을지** 정하는 방법입니다. Continuous Batching은 생성이 끝난 Sequence를 반복 중간에 내보내고 대기 요청을 넣어, GPU가 처리할 일을 계속 채웁니다.

그런데 동시에 실행하는 Sequence가 많아지면 각 요청의 KV Cache도 함께 늘어납니다. 요청마다 입력과 출력 길이가 다르므로 캐시는 서로 다른 속도로 커지고, 끝나는 시점도 제각각입니다. 요청별 최대 길이에 맞춰 큰 연속 공간을 미리 잡으면 쓰지 않는 영역이 생깁니다. 빈 공간이 여러 곳에 흩어져 새 요청의 캐시를 놓기 어려워질 수도 있습니다.

여기서 Batching 다음의 질문이 나옵니다.

```text
이번 반복에 어떤 Sequence를 넣을지
정했다면,
각 Sequence의 KV Cache는
GPU 메모리 어디에 어떻게 나누어 둘까요?
```

다음 글에서 다룰 **PagedAttention**은 KV Cache를 고정 크기 Block으로 나누고, 물리적으로 이어지지 않은 공간도 한 Sequence의 Cache처럼 사용할 수 있게 관리합니다. 토큰 하나의 계산량을 없애는 기법이라기보다, KV Cache를 배치할 때 생기는 예약 낭비와 파편화를 줄여 더 많은 Sequence가 Batch에 들어갈 여지를 만드는 방식입니다.

다음 글에서는 운영체제의 Paging과 무엇이 비슷하고 다른지부터 시작해, Block이 할당되고 확장되는 과정, vLLM에서 이 구조가 등장한 배경과 엔진별 KV Block 관리 방식까지 이어서 살펴보겠습니다.

## 참고 자료

[^1]: NVIDIA, [NVML `nvmlUtilization_t`](https://docs.nvidia.com/deploy/nvml-api/structnvmlUtilization__t.html). 확인일: 2026-08-01.
[^2]: NVIDIA, [`nvidia-smi`](https://docs.nvidia.com/deploy/nvidia-smi/index.html). 확인일: 2026-08-01.
[^3]: NVIDIA, [DCGM Profiling Metrics](https://docs.nvidia.com/datacenter/dcgm/latest/learn/modules/profiling.html), [Feature Overview](https://docs.nvidia.com/datacenter/dcgm/latest/user-guide/feature-overview.html). 확인일: 2026-08-01.
[^4]: NVIDIA, [Nsight Systems Analysis Guide](https://docs.nvidia.com/nsight-systems/AnalysisGuide/index.html). 확인일: 2026-08-01.
[^5]: vLLM, [Production Metrics](https://docs.vllm.ai/en/stable/usage/metrics/), [Metrics Design](https://docs.vllm.ai/en/stable/design/metrics/). 확인일: 2026-08-01.
[^6]: vLLM, [SchedulerConfig](https://docs.vllm.ai/en/stable/api/vllm/config/scheduler/). 확인일: 2026-08-01.
[^7]: vLLM, [SamplingParams](https://docs.vllm.ai/en/stable/api/vllm/sampling_params/). 확인일: 2026-08-01.
[^8]: vLLM, [V1 GPU Model Runner](https://github.com/vllm-project/vllm/blob/main/vllm/v1/worker/gpu/model_runner.py). 확인일: 2026-08-01.
[^9]: NVIDIA Developer Blog, [Demystifying AI Inference Deployments for Trillion Parameter Large Language Models](https://developer.nvidia.com/blog/demystifying-ai-inference-deployments-for-trillion-parameter-large-language-models/). 확인일: 2026-08-01.
[^10]: Gyeong-In Yu 외, [Orca](https://www.usenix.org/conference/osdi22/presentation/yu), OSDI 2022.
[^11]: Amey Agrawal 외, [Sarathi-Serve](https://www.usenix.org/conference/osdi24/presentation/agrawal), OSDI 2024.
[^12]: NVIDIA, [Triton Dynamic Batcher](https://docs.nvidia.com/deeplearning/triton-inference-server/user-guide/docs/user_guide/batcher.html). 확인일: 2026-08-02.
[^13]: NVIDIA, [Triton Continuous/Inflight Batching](https://docs.nvidia.com/deeplearning/triton-inference-server/user-guide/docs/user_guide/batcher.html#continuous-inflight-batching-with-iterative-sequences). 확인일: 2026-08-02.
[^14]: NVIDIA, [Matrix Multiplication Background](https://docs.nvidia.com/deeplearning/performance/dl-performance-matrix-multiplication/index.html). 확인일: 2026-08-02.
[^15]: NVIDIA, [TensorRT Performance Best Practices](https://docs.nvidia.com/deeplearning/tensorrt/latest/performance/best-practices.html). 확인일: 2026-08-02.
[^16]: vLLM, [Optimization and Tuning](https://docs.vllm.ai/en/stable/configuration/optimization/). 확인일: 2026-08-02.
[^17]: vLLM, [v0.26.0 Release](https://github.com/vllm-project/vllm/releases/tag/v0.26.0), [`vllm serve`](https://docs.vllm.ai/en/v0.26.0/cli/serve/), [SchedulerConfig](https://github.com/vllm-project/vllm/blob/v0.26.0/vllm/config/scheduler.py). 확인일: 2026-08-02.
[^18]: vLLM, [Production Metrics 0.26.0](https://docs.vllm.ai/en/v0.26.0/usage/metrics/). 확인일: 2026-08-02.
[^19]: SGLang, [v0.5.16 Release](https://github.com/sgl-project/sglang/releases/tag/v0.5.16), [ServerArgs](https://github.com/sgl-project/sglang/blob/v0.5.16/python/sglang/srt/server_args.py), [Hyperparameter Tuning](https://docs.sglang.io/docs/advanced_features/hyperparameter_tuning). 확인일: 2026-08-02.
[^20]: SGLang, [Metrics Collector 0.5.16](https://github.com/sgl-project/sglang/blob/v0.5.16/python/sglang/srt/observability/metrics_collector.py). 확인일: 2026-08-02.
[^21]: Hugging Face, [TGI v3.3.7 Release](https://github.com/huggingface/text-generation-inference/releases/tag/v3.3.7), [Launcher Source](https://github.com/huggingface/text-generation-inference/blob/v3.3.7/launcher/src/main.rs), [Launcher Reference](https://huggingface.co/docs/text-generation-inference/reference/launcher). 확인일: 2026-08-02.
[^22]: Hugging Face, [TGI Metrics](https://huggingface.co/docs/text-generation-inference/en/reference/metrics). 확인일: 2026-08-02.
[^23]: Hugging Face, [TGI Maintenance Mode](https://huggingface.co/docs/text-generation-inference/main/index). 확인일: 2026-08-02.
