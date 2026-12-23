import { useMemo, useState } from 'react';
import { Controls, Modes, useStepper } from './pg';
import './nplusone.css';

type Mode = 'lazy' | 'join' | 'batch';
const BATCH = 10;

function queries(mode: Mode, n: number): { sql: string; phase: 'posts' | 'authors' }[] {
  if (mode === 'join') {
    return [{ phase: 'posts', sql: `SELECT p.*, m.* FROM post p\n  JOIN member m ON m.id = p.author_id\n LIMIT ${n}` }];
  }
  const out: { sql: string; phase: 'posts' | 'authors' }[] = [{ phase: 'posts', sql: `SELECT * FROM post LIMIT ${n}` }];
  if (mode === 'lazy') {
    for (let i = 1; i <= n; i++) out.push({ phase: 'authors', sql: `SELECT * FROM member WHERE id = ${100 + i}` });
  } else {
    for (let s = 0; s < n; s += BATCH) {
      const ids = Array.from({ length: Math.min(BATCH, n - s) }, (_, k) => 101 + s + k);
      out.push({ phase: 'authors', sql: `SELECT * FROM member\n WHERE id IN (${ids.join(', ')})` });
    }
  }
  return out;
}

const CODE: Record<Mode, { lines: string[]; postsLine: number; authorsLine: number }> = {
  lazy: {
    lines: [
      'List<Post> posts = postRepository',
      '    .findAll(PageRequest.of(0, n));',
      'for (Post p : posts) {',
      '    // 지연 로딩: 여기서 한 명씩 조회',
      '    p.getAuthor().getName();',
      '}',
    ],
    postsLine: 1, authorsLine: 4,
  },
  join: {
    lines: [
      '@Query("select p from Post p',
      '        join fetch p.author")',
      'List<Post> findAllWithAuthor(Pageable pageable);',
      '',
      'for (Post p : posts) {',
      '    // 이미 로딩됨: 쿼리 없음',
      '    p.getAuthor().getName();',
      '}',
    ],
    postsLine: 1, authorsLine: 6,
  },
  batch: {
    lines: [
      '# application.yml',
      'spring.jpa.properties:',
      '  hibernate.default_batch_fetch_size: 10',
      '',
      'List<Post> posts = postRepository',
      '    .findAll(PageRequest.of(0, n));',
      'for (Post p : posts) {',
      '    // 10명씩 IN 으로 묶어 조회',
      '    p.getAuthor().getName();',
      '}',
    ],
    postsLine: 5, authorsLine: 8,
  },
};

const LABEL: Record<Mode, string> = { lazy: '지연 로딩 (N+1)', join: 'fetch join', batch: '배치 조회 (IN)' };

export default function NPlusOne() {
  const [mode, setMode] = useState<Mode>('lazy');
  const [n, setN] = useState(10);
  const qs = useMemo(() => queries(mode, n), [mode, n]);
  const st = useStepper(qs.length, Math.max(110, Math.round(2600 / qs.length)), [mode, n]);
  const shownQs = qs.slice(0, st.shown);
  const curPhase = st.shown > 0 ? qs[st.shown - 1].phase : null;
  const code = CODE[mode];
  const counts = (['lazy', 'join', 'batch'] as Mode[]).map((m) => ({ m, c: queries(m, n).length }));
  const max = Math.max(...counts.map((x) => x.c));

  return (
    <div className="pg np not-content">
      <div className="pg-bar">
        <Modes label="조회 방식" value={mode} onChange={setMode}
          options={(['lazy', 'join', 'batch'] as Mode[]).map((m) => ({ value: m, label: LABEL[m] }))} />
        <label className="pg-field">게시글 수
          <input type="range" min={3} max={30} value={n} onChange={(e) => setN(Number(e.target.value))} aria-label="게시글 수" />
          <b>{n}개</b>
        </label>
      </div>

      <div className="np-stage">
        <div className="np-code" aria-label="실행하는 코드">
          {code.lines.map((l, i) => (
            <div key={i} className={`np-line ${curPhase === 'posts' && i === code.postsLine ? 'on' : ''} ${curPhase === 'authors' && i === code.authorsLine ? 'on' : ''}`}>
              <span className="pg-mono">{l || '\u00a0'}</span>
            </div>
          ))}
        </div>

        <div className="np-log">
          <div className="np-log-head">
            <span>DB로 나간 쿼리</span>
            <strong>{st.shown}<small>개</small></strong>
          </div>
          <ol>
            {shownQs.map((q, i) => (
              <li key={`${mode}-${n}-${i}`} className={`q-${q.phase} ${i === st.shown - 1 ? 'now' : ''}`}>
                <span className="no">{i + 1}</span>
                <code className="pg-mono">{q.sql}</code>
              </li>
            ))}
            {st.shown === 0 && <li className="np-empty">게시글 {n}개와 각 글쓴이 이름을 화면에 보여 줍니다. 재생을 눌러 DB로 쿼리가 몇 번 나가는지 보세요.</li>}
          </ol>
        </div>
      </div>

      {st.done && (
        <div className="pg-result" role="status">
          <p>
            게시글 {n}개를 보여 주는 데 쿼리 <b className={qs.length > 2 + Math.ceil(n / BATCH) ? 'bad' : 'good'}>{qs.length}개</b>가 나갔습니다.
            {mode === 'lazy' && <> 목록 1번 + 글쓴이 {n}번, 그래서 <b>N+1</b>입니다.</>}
            {mode === 'join' && <> 게시글과 글쓴이를 조인해서 한 번에 가져왔습니다.</>}
            {mode === 'batch' && <> 목록 1번 + 글쓴이를 {BATCH}명씩 묶어 {qs.length - 1}번 가져왔습니다.</>}
          </p>
          <p>쿼리 한 번에 네트워크 왕복이 1ms만 걸려도, 목록 화면 하나에 {qs.length}ms가 쿼리 왕복에만 쓰입니다. 게시글이 늘수록 지연 로딩만 같이 늘어납니다.</p>
        </div>
      )}

      <div className="np-compare" aria-label="같은 게시글 수에서 방식별 쿼리 수">
        {counts.map(({ m, c }) => (
          <div key={m} className={`np-bar ${m === mode ? 'on' : ''}`}>
            <span className="name">{LABEL[m]}</span>
            <span className="track"><i style={{ width: `${(c / max) * 100}%` }} /></span>
            <span className="val">{c}</span>
          </div>
        ))}
      </div>

      <Controls st={st} />
    </div>
  );
}
