export const CATEGORIES = [
  {
    id: "AI",
    label: "AI · LLM",
    shortLabel: "AI",
    mark: "AI",
    href: "/tags/ai",
    description: "LLM의 원리부터 에이전트와 AI 도구 활용까지 다룹니다.",
    accent: "violet",
  },
  {
    id: "Cloud",
    label: "Cloud · MLOps",
    shortLabel: "Cloud",
    mark: "CL",
    href: "/tags/cloud",
    description: "클라우드 환경과 MLOps 파이프라인을 직접 구축합니다.",
    accent: "blue",
  },
  {
    id: "Infra",
    label: "Infra · DevOps",
    shortLabel: "Infra",
    mark: "IN",
    href: "/tags/infra",
    description: "GPU, Kubernetes, Linux 기반 인프라 운영을 정리합니다.",
    accent: "teal",
  },
  {
    id: "Python",
    label: "Python · Tools",
    shortLabel: "Python",
    mark: "PY",
    href: "/tags/python",
    description: "개발 흐름을 단순하게 만드는 Python 도구를 살펴봅니다.",
    accent: "amber",
  },
];

export const SERIES = [
  {
    id: "serving-optimization",
    label: "LLM Serving 최적화",
    eyebrow: "핵심 개념 시리즈",
    description: "Autoregressive Decoding부터 KV Cache, 지표와 Batching까지 순서대로 이해합니다.",
    match: {titlePrefix: "[Serving 최적화"},
    accent: "violet",
  },
  {
    id: "k3s-serving",
    label: "K3s 기반 LLM 서빙",
    eyebrow: "구축 시리즈",
    description: "WSL2와 K3s 환경을 만들고 Ollama·vLLM을 배포하는 과정을 모았습니다.",
    match: {tag: "K3s"},
    accent: "teal",
  },
  {
    id: "openclaw",
    label: "OpenClaw 구축기",
    eyebrow: "실전 기록",
    description: "설치부터 모델 연결과 운영 중 만난 문제까지 실제 경험을 따라갑니다.",
    match: {tag: "OpenClaw"},
    accent: "blue",
  },
  {
    id: "local-llm-infra",
    label: "로컬 LLM 구축기",
    eyebrow: "구축 시리즈",
    description: "개인 PC에서 Qwen4-35B-A3B 초고속 서빙과 통합 대시보드, 외부 API 연동까지 직접 구축합니다.",
    match: {titlePrefix: "[로컬 LLM 구축기"},
    accent: "teal",
  },
];

export function getCategory(categoryId) {
  return CATEGORIES.find(({id}) => id === categoryId);
}

export function matchesSeries(post, series) {
  if (series.match.titlePrefix) {
    return post.title.startsWith(series.match.titlePrefix);
  }
  return post.tags.some(({label}) => label === series.match.tag);
}
