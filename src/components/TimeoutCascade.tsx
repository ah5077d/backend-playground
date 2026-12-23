import { useEffect, useRef, useState } from 'react';
import { Icon, Modes } from './pg';
import './cascade.css';

type Mode = 'none' | 'timeout' | 'breaker';
type Req = { kind: 'order' | 'view'; left: number; willFail: boolean };
type Point = { order: number; orderFail: number; view: number; viewFail: number };
type Sim = {
  t: number; a: Req[]; b: Req[];
  history: Point[];
  breaker: { state: 'closed' | 'open' | 'half'; until: number; recent: boolean[] };
};

const POOL_A = 12, POOL_B = 8, TICK_MS = 250, TIMEOUT_TICKS = 4; // 타임아웃 1초
const ORDER_PER_TICK = 2, VIEW_PER_TICK = 2, HISTORY = 48;

function initial(): Sim {
  return { t: 0, a: [], b: [], history: [], breaker: { state: 'closed', until: 0, recent: [] } };
}

function step(s: Sim, mode: Mode, latencyTicks: number): Sim {
  const n: Sim = { t: s.t + 1, a: [], b: [], history: s.history, breaker: { ...s.breaker, recent: [...s.breaker.recent] } };
  const pt: Point = { order: 0, orderFail: 0, view: 0, viewFail: 0 };
  const recordC = (ok: boolean) => { n.breaker.recent.push(ok); if (n.breaker.recent.length > 10) n.breaker.recent.shift(); };

  // 진행 중인 요청 1틱 진행
  for (const r of s.a) {
    const left = r.left - 1;
    if (left > 0) { n.a.push({ ...r, left }); continue; }
    if (r.kind === 'view') pt.view++;
    else if (r.willFail) { pt.orderFail++; } else pt.order++;
    if (r.kind === 'order') recordC(!r.willFail);
  }
  n.b = n.a.filter((r) => r.kind === 'order'); // B 스레드는 A의 주문 요청과 같이 묶여 있음

  // 서킷 브레이커 상태
  if (mode === 'breaker') {
    const br = n.breaker;
    if (br.state === 'open' && n.t >= br.until) br.state = 'half';
    const fails = br.recent.filter((x) => !x).length;
    if (br.state === 'closed' && br.recent.length >= 6 && fails / br.recent.length >= 0.5) { br.state = 'open'; br.until = n.t + 12; br.recent = []; }
  }

  // 새 요청 도착
  const arrivals: Req['kind'][] = [];
  for (let i = 0; i < ORDER_PER_TICK; i++) arrivals.push('order');
  for (let i = 0; i < VIEW_PER_TICK; i++) arrivals.push('view');
  for (const kind of arrivals) {
    if (n.a.length >= POOL_A) { if (kind === 'view') pt.viewFail++; else pt.orderFail++; continue; } // A 스레드 없음 → 즉시 503
    if (kind === 'view') { n.a.push({ kind, left: 1, willFail: false }); continue; }
    if (mode === 'breaker' && n.breaker.state === 'open') { pt.orderFail++; continue; } // 빠른 실패: C를 부르지 않음
    const slow = latencyTicks > TIMEOUT_TICKS && mode !== 'none';
    const dur = mode === 'none' ? latencyTicks : Math.min(latencyTicks, TIMEOUT_TICKS);
    const req: Req = { kind, left: Math.max(1, dur), willFail: slow };
    if (mode === 'breaker' && n.breaker.state === 'half') {
      n.breaker.state = slow ? 'open' : 'closed';
      n.breaker.until = n.t + 12;
      if (!slow) n.breaker.recent = [];
    }
    n.a.push(req); n.b.push(req);
  }
  n.history = [...s.history, pt].slice(-HISTORY);
  return n;
}

const LABEL: Record<Mode, string> = { none: '타임아웃 없음', timeout: '타임아웃 1초', breaker: '타임아웃 + 서킷 브레이커' };

export default function TimeoutCascade() {
  const [mode, setMode] = useState<Mode>('none');
  const [latency, setLatency] = useState(0.25);
  const [sim, setSim] = useState<Sim>(initial);
  const [running, setRunning] = useState(false);
  const ref = useRef({ mode, latency });
  ref.current = { mode, latency };

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      setSim((s) => step(s, ref.current.mode, Math.max(1, Math.round((ref.current.latency * 1000) / TICK_MS))));
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [running]);

  function reset(m = mode) { setSim(initial()); setMode(m); }

  const last = sim.history.slice(-8);
  const rate = (ok: number, fail: number) => (ok + fail === 0 ? null : Math.round((ok / (ok + fail)) * 100));
  const orderRate = rate(last.reduce((s, p) => s + p.order, 0), last.reduce((s, p) => s + p.orderFail, 0));
  const viewRate = rate(last.reduce((s, p) => s + p.view, 0), last.reduce((s, p) => s + p.viewFail, 0));
  const aBusy = sim.a.length, bBusy = sim.b.length;

  return (
    <div className="pg tc not-content">
      <div className="pg-bar">
        <Modes label="보호 장치" value={mode} onChange={(m) => reset(m)}
          options={(['none', 'timeout', 'breaker'] as Mode[]).map((m) => ({ value: m, label: LABEL[m] }))} />
        <label className="pg-field">외부 결제사 응답 시간
          <input type="range" min={0.25} max={6} step={0.25} value={latency} onChange={(e) => setLatency(Number(e.target.value))} aria-label="외부 결제사 응답 시간" />
          <b>{latency.toFixed(2)}초</b>
        </label>
      </div>

      <div className="tc-flow">
        <Service name="주문 서버" sub="상품 조회도 같이 처리" busy={aBusy} pool={POOL_A} rate={[['상품 조회', viewRate], ['주문', orderRate]]} />
        <span className="tc-link" aria-hidden="true" />
        <Service queue={Math.max(0, bBusy - POOL_B)} name="결제 서버" sub={mode === 'breaker' ? `서킷 ${sim.breaker.state === 'open' ? '열림 · 바로 실패' : sim.breaker.state === 'half' ? '반열림 · 1건 시험' : '닫힘 · 정상 호출'}` : '외부 결제사 호출'} busy={bBusy} pool={POOL_B} breaker={mode === 'breaker' ? sim.breaker.state : undefined} />
        <span className="tc-link" aria-hidden="true" />
        <div className={`tc-ext ${latency > 1 ? 'slow' : ''}`}>
          <strong>외부 결제사</strong>
          <span>{latency > 1 ? `느림 · ${latency.toFixed(2)}초` : `정상 · ${latency.toFixed(2)}초`}</span>
        </div>
      </div>

      <div className="tc-chart" aria-label="최근 12초 처리 결과">
        {Array.from({ length: HISTORY }, (_, i) => sim.history[i - (HISTORY - sim.history.length)]).map((p, i) => (
          <div key={i} className="tc-col">
            {p && <>
              <i className="ok" style={{ height: `${(p.order + p.view) * 20}%` }} />
              <i className="fail" style={{ height: `${(p.orderFail + p.viewFail) * 20}%` }} />
            </>}
          </div>
        ))}
      </div>
      <div className="tc-legend"><span className="ok">성공</span><span className="fail">실패 (스레드 없음 · 타임아웃 · 서킷 열림)</span><span className="time pg-mono">{(sim.t * TICK_MS / 1000).toFixed(1)}s</span></div>

      <p className="pg-note">
        {sim.t === 0 ? '재생한 뒤, 외부 결제사 응답 시간을 3초 이상으로 끌어올려 보세요. 외부 결제사와 상관없는 상품 조회가 어떻게 되는지 보면 됩니다.'
          : mode === 'none' && latency > 1 && aBusy >= POOL_A ? '주문 요청이 외부 결제사를 기다리며 주문 서버 스레드를 전부 붙잡았습니다. 결제와 상관없는 상품 조회까지 실패합니다.'
          : mode === 'timeout' && latency > 1 ? '1초가 지나면 포기하고 스레드를 돌려줍니다. 주문은 실패해도 상품 조회는 대부분 살아남습니다.'
          : mode === 'breaker' && sim.breaker.state === 'open' ? '실패가 계속되자 서킷이 열렸습니다. 외부 결제사를 부르지 않고 바로 실패시켜 스레드를 거의 쓰지 않습니다.'
          : '정상 상태입니다. 스레드가 금방 반납돼서 여유가 있습니다.'}
      </p>

      <div className="pg-controls">
        <button className="icon" onClick={() => reset()} aria-label="처음으로" title="처음으로">{Icon.reset}</button>
        <button className="icon main" onClick={() => setRunning((r) => !r)} aria-label={running ? '일시정지' : '재생'} title={running ? '일시정지' : '재생'}>{running ? Icon.pause : Icon.play}</button>
        <span className="tc-hint">요청: 0.25초마다 주문 {ORDER_PER_TICK}건 + 상품 조회 {VIEW_PER_TICK}건 · 주문 서버 스레드 {POOL_A}개 · 결제 서버 {POOL_B}개</span>
      </div>
    </div>
  );
}

function Service({ name, sub, busy, pool, rate, breaker, queue = 0 }: {
  queue?: number; name: string; sub: string; busy: number; pool: number; rate?: [string, number | null][]; breaker?: string;
}) {
  return (
    <div className={`tc-svc ${busy >= pool ? 'full' : ''} ${breaker ? `br-${breaker}` : ''}`}>
      <strong>{name}</strong>
      <span className="sub">{sub}</span>
      <div className="tc-threads" style={{ gridTemplateColumns: `repeat(${pool}, 1fr)` }} aria-label={`스레드 ${pool}개 중 ${busy}개 사용 중`}>
        {Array.from({ length: pool }, (_, i) => <i key={i} className={i < busy ? 'busy' : ''} />)}
      </div>
      <span className="sub">스레드 {Math.min(busy, pool)}/{pool}{queue > 0 && <b className="tc-q"> · 대기 {queue}</b>}</span>
      {rate && (
        <div className="tc-rates">
          {rate.map(([label, r]) => (
            <span key={label} className={r === null ? '' : r < 50 ? 'bad' : r < 95 ? 'warn' : 'good'}>{label} {r === null ? '-' : `${r}%`}</span>
          ))}
        </div>
      )}
    </div>
  );
}
