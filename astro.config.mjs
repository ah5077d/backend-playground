// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import react from '@astrojs/react';

export default defineConfig({
  site: 'https://ah5077d.github.io',
  base: '/backend-playground',
  integrations: [
    starlight({
      title: 'Backend Playground',
      description: '눈으로 보고 직접 조작하며 배우는 백엔드 — 동시성, 트랜잭션, DB, 인프라',
      defaultLocale: 'root',
      locales: { root: { label: '한국어', lang: 'ko' } },
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/ah5077d/backend-playground' }],
      customCss: ['./src/styles/custom.css'],
      lastUpdated: true,
      editLink: { baseUrl: 'https://github.com/ah5077d/backend-playground/edit/main/' },
      sidebar: [
        { label: '시작하기', items: [{ label: '이 사이트 사용법', slug: 'guide' }] },
        {
          label: '동시성 · 트랜잭션',
          items: [{ label: '동시 출금과 락', slug: 'concurrency/withdraw-lock' }],
        },
        {
          label: 'DB',
          items: [
            { label: 'N+1 문제', slug: 'db/n-plus-one' },
            { label: '인덱스 탐색', slug: 'db/index-btree' },
          ],
        },
        { label: '인프라', items: [{ label: '롤링 업데이트와 Probe', slug: 'infra/rolling-update' }] },
        { label: '네트워크', items: [{ label: '타임아웃 연쇄', slug: 'network/timeout-cascade' }] },
        { label: '보안', items: [{ label: 'JWT 해부', slug: 'security/jwt' }] },
      ],
    }),
    react(),
  ],
});
