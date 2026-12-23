import { useEffect, useRef, useState } from 'react';
import { Icon, Modes } from './pg';
import './cache.css';

type Mode = 'none' | 'aside' | 'lock';
type Point = { db: number; hit: number; slow: number };
type Sim = { t: number; cachedUntil: number; refreshing: number; dbBusy: number[]; history: Point[]; hits: number; total: number };

const TICK_MS = 100, ARRIVALS = 8, DB_CAP = 10, HISTORY = 60;
const init = (): Sim => ({ t: 0, cachedUntil: -1, refreshing: 0, dbBusy: [], history: [], hits: 0, total: 0 });

// DB 쿼리 시간: 동시에 도는 쿼리가 DB_CAP을 넘으면 느려진다
const queryTicks = (concurrent: number) => (concurrent <= DB_CAP ? 4 : 4 + Math.ceil((concurrent - DB_CAP) / 2));

function step(s: Sim, mode: Mode, ttlTicks: number): Sim {
  const t = s.t + 1;
  const dbBusy = s.dbBusy.map((x) => x - 1).filter((x) => x > 0);
  let refreshing = s.refreshing;
  let cachedUntil = s.cachedUntil;
  if (refreshing > 0) {
    refreshing -= 1;
    if (refreshing === 0 && mode !== 'none') cachedUntil = t + ttlTicks;   // 첫 조회가 끝나면 캐시에 저장
  }
  const pt: Point = { db: 0, hit: 0, slow: 0 };
  const cached = mode !== 'none' && t < cachedUntil;
  for (let i = 0; i < ARRIVALS; i++) {
    if (cached) { pt.hit++; continue; }
    if (mode === 'lock' && refreshing > 0) { pt.hit++; continue; }      // 락 못 얻은 요청: 잠깐 기다렸다 새 값 / 이전 값 사용
    const dur = queryTicks(dbBusy.length + 1);
    dbBusy.push(dur);
    pt.db++;
    if (dur > 4) pt.slow++;
    if (mode !== 'none' && refreshing === 0) refreshing = dur;
  }
  return { t, cachedUntil, refreshing, dbBusy, history: [...s.history, pt].slice(-HISTORY), hits: s.hits + pt.hit, total: s.total + ARRIVALS };
}

export default function CacheStampede() {
  const [mode, setMode] = useState<Mode>('aside');
  const [ttl, setTtl] = useState(3);
  const [sim, setSim] = useState<Sim>(init);
  const [running, setRunning] = useState(false);
  const ref = useRef({ mode, ttl });
  ref.current = { mode, ttl };

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setSim((s) => step(s, ref.current.mode, Math.round((ref.current.ttl * 1000) / TICK_MS))), TICK_MS * 1.5);
    return () => window.clearInterval(id);
  }, [running]);

  const reset = (m = mode) => { setMode(m); setSim(init()); };
  const cached = mode !== 'none' && sim.t < sim.cachedUntil;
  const ttlLeft = cached ? (sim.cachedUntil - sim.t) * TICK_MS / 1000 : 0;
  const ttlTicks = Math.round((ttl * 1000) / TICK_MS);
  const peak = Math.max(0, ...sim.history.map((p) => p.db));
  const dbNow = sim.dbBusy.length;
  const hitRate = sim.total ? Math.floor((sim.hits / sim.total) * 100) : 0;
  const chartMax = ARRIVALS * 2;

  let note: string;
  if (sim.t === 0) note = '재생해 보세요. 인기 상품 하나에 요청이 계속 들어옵니다. 캐시가 만료되는 순간 DB에 무슨 일이 생기는지 보면 됩니다.';
  else if (mode === 'none') note = '모든 요청이 DB로 갑니다. 동시 쿼리가 DB 여유분을 넘으면서 쿼리가 점점 느려집니다.';
  else if (!cached && mode === 'aside' && dbNow > 0) note = '캐시가 만료됐습니다. 값을 채우는 동안 들어온 요청이 전부 캐시 미스가 나서 한꺼번에 DB로 몰렸습니다(캐시 스탬피드).';
  else if (!cached && mode === 'lock' && sim.refreshing > 0) note = '캐시가 만료됐지만, 락을 얻은 요청 하나만 DB에 가고 나머지는 기다리거나 이전 값을 씁니다.';
  else note = '캐시가 살아 있어서 DB에 가지 않습니다.';

  return (
    <div className="pg cs not-content">
      <div className="pg-bar">
        <Modes label="캐시 방식" value={mode} onChange={(m) => reset(m)} options={[{ value: 'none', label: '캐시 없음' }, { value: 'aside', label: 'Cache-aside' }, { value: 'lock', label: 'Cache-aside + 갱신 락' }]} />
        <label className="pg-field">TTL
          <input type="range" min={1} max={8} step={1} value={ttl} onChange={(e) => setTtl(Number(e.target.value))} aria-label="캐시 TTL(초)" />
          <b>{ttl}초</b>
        </label>
      </div>

      <div className="cs-flow">
        <div className="cs-box">
          <strong>요청</strong>
          <span>0.1초마다 {ARRIVALS}개 · 같은 상품</span>
        </div>
        <span className="cs-arrow" aria-hidden="true" />
        <div className={`cs-box cache ${mode === 'none' ? 'off' : cached ? 'hit' : 'miss'}`}>
          <strong>Redis 캐시</strong>
          <span>{mode === 'none' ? '사용 안 함' : cached ? `있음 · ${ttlLeft.toFixed(1)}초 남음` : sim.refreshing > 0 ? '만료 · 채우는 중' : '비어 있음'}</span>
          {mode !== 'none' && <div className="cs-ttl"><i style={{ width: `${cached ? ((sim.cachedUntil - sim.t) / ttlTicks) * 100 : 0}%` }} /></div>}
        </div>
        <span className="cs-arrow" aria-hidden="true" />
        <div className={`cs-box db ${dbNow > DB_CAP ? 'over' : ''}`}>
          <strong>MySQL</strong>
          <span>동시 쿼리 {dbNow}개 · 여유 {DB_CAP}개</span>
          <div className="cs-dbbar"><i style={{ width: `${Math.min(100, (dbNow / (DB_CAP * 3)) * 100)}%` }} /><em style={{ left: `${100 / 3}%` }} /></div>
        </div>
      </div>

      <div className="cs-chart" aria-label="0.1초마다 DB로 간 요청 수">
        <em className="cs-cap" style={{ bottom: `${(ARRIVALS / chartMax) * 100}%` }}><span>요청 전부 DB로</span></em>
        {Array.from({ length: HISTORY }, (_, i) => sim.history[i - (HISTORY - sim.history.length)]).map((p, i) => (
          <div key={i} className="cs-col">{p && <i className={p.slow ? 'slow' : ''} style={{ height: `${(p.db / chartMax) * 100}%` }} />}</div>
        ))}
      </div>
      <div className="cs-legend">
        <span>DB로 간 요청 (0.1초 단위)</span>
        <span className="slow">DB 여유 초과로 느려진 쿼리 포함</span>
        <span className="right">DB를 거치지 않은 요청 <b>{hitRate}%</b> · 최근 DB 최대 <b>{peak}</b></span>
      </div>

      <p className="pg-note" aria-live="polite">{note}</p>
      <div className="pg-controls">
        <button className="icon" onClick={() => reset()} aria-label="처음으로" title="처음으로">{Icon.reset}</button>
        <button className="icon main" onClick={() => setRunning((r) => !r)} aria-label={running ? '일시정지' : '재생'} title={running ? '일시정지' : '재생'}>{running ? Icon.pause : Icon.play}</button>
        <span className="cs-hint">DB 쿼리 0.4초 · 동시 쿼리가 {DB_CAP}개를 넘으면 느려짐 · 시간은 1.5배 느리게 재생</span>
      </div>
    </div>
  );
}
