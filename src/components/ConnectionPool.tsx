import { useEffect, useRef, useState } from 'react';
import { Icon, Modes } from './pg';
import './pool.css';

type Mode = 'inside' | 'outside';
type Phase = 'db1' | 'ext' | 'db2';
type Req = { phase: Phase; left: number; waited: number };
type Point = { ok: number; fail: number };
type Sim = { t: number; conns: (Req | null)[]; queue: Req[]; ext: Req[]; history: Point[]; waitSum: number; waitN: number; okTotal: number; failTotal: number };

const TICK_MS = 100, ARRIVALS = 3, DB_TICKS = 1, TIMEOUT_TICKS = 20, HISTORY = 50; // connectionTimeout 2초

const init = (pool: number): Sim => ({ t: 0, conns: Array(pool).fill(null), queue: [], ext: [], history: [], waitSum: 0, waitN: 0, okTotal: 0, failTotal: 0 });

function step(s: Sim, mode: Mode, pool: number, extTicks: number): Sim {
  const conns = s.conns.length === pool ? s.conns.map((c) => (c ? { ...c } : null)) : [...s.conns.slice(0, pool), ...Array(Math.max(0, pool - s.conns.length)).fill(null)];
  let queue = s.queue.map((r) => ({ ...r, waited: r.waited + 1 }));
  const ext: Req[] = [];
  const pt: Point = { ok: 0, fail: 0 };
  let { waitSum, waitN } = s;

  // 커넥션을 쥔 요청 진행
  conns.forEach((c, i) => {
    if (!c) return;
    c.left -= 1;
    if (c.left > 0) return;
    if (c.phase === 'db1') {
      if (mode === 'inside') { conns[i] = { ...c, phase: 'ext', left: extTicks }; }       // 커넥션 쥔 채 외부 호출
      else { conns[i] = null; ext.push({ ...c, phase: 'ext', left: extTicks }); }          // 반납하고 외부 호출
    } else if (c.phase === 'ext') { conns[i] = { ...c, phase: 'db2', left: DB_TICKS }; }
    else { conns[i] = null; pt.ok++; }
  });
  // 커넥션 없이 외부 호출 중인 요청 (outside 모드)
  for (const r of s.ext) {
    const left = r.left - 1;
    if (left > 0) ext.push({ ...r, left });
    else queue.push({ phase: 'db2', left: DB_TICKS, waited: 0 });   // 저장하려고 커넥션 다시 요청
  }
  // 새 요청
  for (let i = 0; i < ARRIVALS; i++) queue.push({ phase: 'db1', left: DB_TICKS, waited: 0 });
  // 대기 시간 초과
  const timedOut = queue.filter((r) => r.waited >= TIMEOUT_TICKS).length;
  pt.fail += timedOut;
  queue = queue.filter((r) => r.waited < TIMEOUT_TICKS);
  // 빈 커넥션 배정 (먼저 온 순서)
  for (let i = 0; i < conns.length && queue.length; i++) {
    if (conns[i]) continue;
    const r = queue.shift()!;
    waitSum += r.waited; waitN++;
    conns[i] = { ...r };
  }
  return {
    t: s.t + 1, conns, queue, ext, history: [...s.history, pt].slice(-HISTORY), waitSum, waitN,
    okTotal: s.okTotal + pt.ok, failTotal: s.failTotal + pt.fail,
  };
}

export default function ConnectionPool() {
  const [mode, setMode] = useState<Mode>('inside');
  const [pool, setPool] = useState(10);
  const [latency, setLatency] = useState(0.1);
  const [sim, setSim] = useState<Sim>(() => init(10));
  const [running, setRunning] = useState(false);
  const ref = useRef({ mode, pool, latency });
  ref.current = { mode, pool, latency };

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      const c = ref.current;
      setSim((s) => step(s, c.mode, c.pool, Math.max(1, Math.round((c.latency * 1000) / TICK_MS))));
    }, TICK_MS * 1.5);
    return () => window.clearInterval(id);
  }, [running]);

  const reset = (m = mode, p = pool) => { setMode(m); setPool(p); setSim(init(p)); };
  const busy = sim.conns.filter(Boolean).length;
  const holding = sim.conns.filter((c) => c?.phase === 'ext').length;
  const recent = sim.history.slice(-10);
  const okR = recent.reduce((a, p) => a + p.ok, 0), failR = recent.reduce((a, p) => a + p.fail, 0);
  const avgWait = sim.waitN ? (sim.waitSum / sim.waitN) * TICK_MS : 0;
  const maxBar = ARRIVALS * 2;

  let note: string;
  if (sim.t === 0) note = '재생한 뒤 외부 API 응답 시간을 올려 보세요. 커넥션 칸이 어떤 색으로 차는지 보면 됩니다.';
  else if (failR > 0) note = mode === 'inside'
    ? '커넥션이 외부 응답을 기다리는 동안 반납되지 않아 풀이 바닥났습니다. 대기 줄이 2초를 넘긴 요청은 커넥션을 못 얻고 실패합니다.'
    : '외부 호출을 밖으로 뺐는데도 실패한다면 요청량에 비해 풀이 정말 작은 것입니다.';
  else if (holding > 0 && busy >= pool * 0.7) note = '커넥션 대부분이 DB 일은 안 하고 외부 응답만 기다리고 있습니다. 곧 바닥납니다.';
  else note = mode === 'outside' ? '외부 호출 동안 커넥션을 반납하니, DB를 실제로 쓰는 짧은 시간만 커넥션을 씁니다.' : '아직 여유가 있습니다.';

  return (
    <div className="pg cp not-content">
      <div className="pg-bar">
        <Modes label="외부 API 호출 위치" value={mode} onChange={(m) => reset(m)} options={[{ value: 'inside', label: '트랜잭션 안에서 호출' }, { value: 'outside', label: '트랜잭션 밖에서 호출' }]} />
        <div className="cp-fields">
          <label className="pg-field">풀 크기
            <input type="range" min={4} max={30} value={pool} onChange={(e) => reset(mode, Number(e.target.value))} aria-label="커넥션 풀 크기" />
            <b>{pool}</b>
          </label>
          <label className="pg-field">외부 API 응답
            <input type="range" min={0.1} max={2} step={0.1} value={latency} onChange={(e) => setLatency(Number(e.target.value))} aria-label="외부 API 응답 시간" />
            <b>{latency.toFixed(1)}초</b>
          </label>
        </div>
      </div>

      <div className="cp-stage">
        <div className="cp-queue" aria-label={`커넥션을 기다리는 요청 ${sim.queue.length}개`}>
          <span className="cp-label">커넥션 대기 줄</span>
          <div className="cp-qbar"><i style={{ width: `${Math.min(100, (sim.queue.length / 60) * 100)}%` }} /></div>
          <b className={sim.queue.length > 20 ? 'bad' : ''}>{sim.queue.length}</b>
        </div>
        <div className="cp-pool">
          <span className="cp-label">HikariCP 커넥션 {busy}/{pool}</span>
          <div className="cp-conns">
            {sim.conns.map((c, i) => <i key={i} className={c ? c.phase : ''} title={c ? (c.phase === 'ext' ? '트랜잭션 열린 채 외부 응답 대기' : 'DB 쿼리 중') : '비어 있음'} />)}
          </div>
          <div className="cp-legend"><span className="db">DB 쿼리 중</span><span className="ext">외부 응답 기다리며 쥐고 있음</span><span className="free">비어 있음</span></div>
        </div>
        <div className="cp-stats">
          <div><span>최근 1초 성공</span><b>{okR}</b></div>
          <div><span>최근 1초 실패</span><b className={failR ? 'bad' : ''}>{failR}</b></div>
          <div><span>평균 대기</span><b>{Math.round(avgWait)}ms</b></div>
        </div>
      </div>

      <div className="cp-chart" aria-hidden="true">
        {Array.from({ length: HISTORY }, (_, i) => sim.history[i - (HISTORY - sim.history.length)]).map((p, i) => (
          <div key={i} className="cp-col">{p && <><i className="ok" style={{ height: `${(p.ok / maxBar) * 100}%` }} /><i className="fail" style={{ height: `${(Math.min(p.fail, maxBar) / maxBar) * 100}%` }} /></>}</div>
        ))}
      </div>

      <p className="pg-note" aria-live="polite">{note}</p>
      <div className="pg-controls">
        <button className="icon" onClick={() => reset()} aria-label="처음으로" title="처음으로">{Icon.reset}</button>
        <button className="icon main" onClick={() => setRunning((r) => !r)} aria-label={running ? '일시정지' : '재생'} title={running ? '일시정지' : '재생'}>{running ? Icon.pause : Icon.play}</button>
        <span className="cp-hint">0.1초마다 요청 {ARRIVALS}개 · 요청마다 DB 쿼리 → 외부 API → DB 저장 · connectionTimeout 2초 · 시간은 1.5배 느리게 재생</span>
      </div>
    </div>
  );
}
