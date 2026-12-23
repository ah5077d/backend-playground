# Backend Playground

**눈으로 보고 직접 조작하며 배우는 백엔드** — https://ah5077d.github.io/backend-playground/

프론트엔드에는 컴포넌트를 눌러 보며 배우는 문서가 많은데, 백엔드는 대부분 글입니다.
동시성, 트랜잭션, DB, 인프라처럼 **"실제로 무슨 일이 일어나는지"** 그림이 안 그려지는 개념을 재생·조작할 수 있게 만들었습니다.

## 플레이그라운드

| 주제 | 다루는 것 |
|---|---|
| [동시 출금과 락](https://ah5077d.github.io/backend-playground/concurrency/withdraw-lock/) | 락 없음 · 비관적 락 · 낙관적 락 |
| [트랜잭션 격리 수준](https://ah5077d.github.io/backend-playground/concurrency/isolation-level/) | Dirty · Non-repeatable · Phantom Read |
| [데드락](https://ah5077d.github.io/backend-playground/concurrency/deadlock/) | 잠금 순서 · InnoDB 감지 · 재시도 |
| [N+1 문제](https://ah5077d.github.io/backend-playground/db/n-plus-one/) | 지연 로딩 · fetch join · batch size |
| [인덱스 탐색](https://ah5077d.github.io/backend-playground/db/index-btree/) | B+Tree 탐색 · 풀 스캔 · 범위 조회 |
| [커넥션 풀 고갈](https://ah5077d.github.io/backend-playground/db/connection-pool/) | 트랜잭션 안 외부 호출 · HikariCP |
| [캐시 전략과 스탬피드](https://ah5077d.github.io/backend-playground/cache/cache-stampede/) | Cache-aside · 갱신 락 · TTL jitter |
| [롤링 업데이트와 Probe](https://ah5077d.github.io/backend-playground/infra/rolling-update/) | maxSurge · maxUnavailable · readinessProbe |
| [타임아웃 연쇄](https://ah5077d.github.io/backend-playground/network/timeout-cascade/) | 타임아웃 · 서킷 브레이커 |
| [멱등성과 중복 요청](https://ah5077d.github.io/backend-playground/api/idempotency/) | 멱등 키 · 유니크 제약 |
| [JWT 해부](https://ah5077d.github.io/backend-playground/security/jwt/) | 헤더 · 페이로드 · 서명 검증 |

모든 페이지는 **조작해 보기 → 왜 이런 일이 → 코드 (Spring) → 언제 무엇을 쓰나** 순서입니다.

## 로컬 실행

```bash
npm install
npm run dev      # http://localhost:4321/backend-playground/
```

Astro + Starlight, 플레이그라운드는 React 컴포넌트(`src/components`)입니다. 서버 없이 정적 사이트로 GitHub Pages 에 배포됩니다.

## 기여

틀린 내용이나 보고 싶은 주제는 이슈로 남겨 주세요.
