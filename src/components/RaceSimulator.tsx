import { useEffect, useMemo, useRef, useState } from 'react';
import './race-simulator.css';

type Lane = 'A' | 'B';
type Kind = 'begin' | 'read' | 'check' | 'write' | 'commit' | 'wait' | 'fail' | 'retry' | 'reject';

type Step = {
  lane: Lane;
  kind: Kind;
  text: string;
  sql?: string;
  /** 이 단계가 끝난 뒤 DB 상태 */
  db?: Partial<DbState>;
  note?: string;
};

type DbState = { balance: number; version: number; lockOwner: Lane | null; waiting: Lane | null };

type Mode = 'none' | 'pessimistic' | 'optimistic';

const START = 1000;
const AMOUNT = 700;

const SCENARIOS: Record<Mode, { label: string; steps: Step[]; paid: number; final: number; verdict: 'bad' | 'good'; summary: string }> = {
  none: {
    label: '락 없음',
    verdict: 'bad',
    paid: 1400,
    final: 300,
    summary: '두 요청이 모두 잔액 1,000을 보고 통과했습니다. 1,000밖에 없던 지갑에서 1,400이 나갔는데 잔액은 300이 남아 있습니다. B가 A의 변경을 덮어써서 출금 한 건이 장부에서 사라진 것입니다 (Lost Update).',
    steps: [
      { lane: 'A', kind: 'begin', text: 'BEGIN' },
      { lane: 'B', kind: 'begin', text: 'BEGIN' },
      { lane: 'A', kind: 'read', text: '잔액 조회 → 1,000', sql: 'SELECT balance FROM wallet WHERE id = 1' },
      { lane: 'B', kind: 'read', text: '잔액 조회 → 1,000', sql: 'SELECT balance FROM wallet WHERE id = 1', note: 'A가 아직 안 바꿨으니 B도 1,000을 봅니다' },
      { lane: 'A', kind: 'check', text: '1,000 ≥ 700 → 통과' },
      { lane: 'B', kind: 'check', text: '1,000 ≥ 700 → 통과', note: '둘 다 "잔액 충분"이라고 판단' },
      { lane: 'A', kind: 'write', text: '잔액 = 1,000 − 700 = 300', sql: 'UPDATE wallet SET balance = 300 WHERE id = 1', db: { balance: 300 } },
      { lane: 'A', kind: 'commit', text: 'COMMIT · 700 출금' },
      { lane: 'B', kind: 'write', text: '잔액 = 1,000 − 700 = 300', sql: 'UPDATE wallet SET balance = 300 WHERE id = 1', db: { balance: 300 }, note: 'B는 예전에 읽은 1,000으로 계산 → A의 변경을 덮어씀' },
      { lane: 'B', kind: 'commit', text: 'COMMIT · 700 출금' },
    ],
  },
  pessimistic: {
    label: '비관적 락',
    verdict: 'good',
    paid: 700,
    final: 300,
    summary: 'B는 A가 끝날 때까지 기다렸다가 바뀐 잔액 300을 읽고 거절됐습니다. 나간 돈 700 + 잔액 300 = 1,000 ✓',
    steps: [
      { lane: 'A', kind: 'begin', text: 'BEGIN' },
      { lane: 'B', kind: 'begin', text: 'BEGIN' },
      { lane: 'A', kind: 'read', text: '잔액 조회 + 행 잠금 → 1,000', sql: 'SELECT balance FROM wallet WHERE id = 1 FOR UPDATE', db: { lockOwner: 'A' } },
      { lane: 'B', kind: 'wait', text: '잠금 대기…', sql: 'SELECT balance FROM wallet WHERE id = 1 FOR UPDATE', db: { waiting: 'B' }, note: 'A가 잡은 행이라 B는 여기서 멈춥니다' },
      { lane: 'A', kind: 'check', text: '1,000 ≥ 700 → 통과' },
      { lane: 'A', kind: 'write', text: '잔액 = 300', sql: 'UPDATE wallet SET balance = 300 WHERE id = 1', db: { balance: 300 } },
      { lane: 'A', kind: 'commit', text: 'COMMIT · 700 출금 · 잠금 해제', db: { lockOwner: 'B', waiting: null } },
      { lane: 'B', kind: 'read', text: '대기 끝 → 잔액 300 조회', note: 'A가 커밋한 최신 값을 읽습니다' },
      { lane: 'B', kind: 'check', text: '300 ≥ 700 → 실패' },
      { lane: 'B', kind: 'reject', text: 'ROLLBACK · 잔액 부족', db: { lockOwner: null } },
    ],
  },
  optimistic: {
    label: '낙관적 락',
    verdict: 'good',
    paid: 700,
    final: 300,
    summary: 'B의 UPDATE는 버전이 바뀌어 0건 반영 → 충돌을 감지하고 다시 읽어 거절했습니다. 나간 돈 700 + 잔액 300 = 1,000 ✓',
    steps: [
      { lane: 'A', kind: 'begin', text: 'BEGIN' },
      { lane: 'B', kind: 'begin', text: 'BEGIN' },
      { lane: 'A', kind: 'read', text: '잔액 1,000 · version 1', sql: 'SELECT balance, version FROM wallet WHERE id = 1' },
      { lane: 'B', kind: 'read', text: '잔액 1,000 · version 1', sql: 'SELECT balance, version FROM wallet WHERE id = 1', note: '잠그지 않으니 둘 다 바로 읽습니다' },
      { lane: 'A', kind: 'check', text: '1,000 ≥ 700 → 통과' },
      { lane: 'B', kind: 'check', text: '1,000 ≥ 700 → 통과' },
      { lane: 'A', kind: 'write', text: '버전 1일 때만 수정 → 1건 반영', sql: 'UPDATE wallet SET balance = 300, version = 2\n WHERE id = 1 AND version = 1', db: { balance: 300, version: 2 } },
      { lane: 'A', kind: 'commit', text: 'COMMIT · 700 출금' },
      { lane: 'B', kind: 'fail', text: '버전 1일 때만 수정 → 0건 반영!', sql: 'UPDATE wallet SET balance = 300, version = 2\n WHERE id = 1 AND version = 1', note: '이미 version 2라 조건에 안 맞음 → 충돌 감지 (OptimisticLockException)' },
      { lane: 'B', kind: 'retry', text: '다시 읽기 → 잔액 300 · version 2' },
      { lane: 'B', kind: 'reject', text: '300 ≥ 700 → 실패 · 거절' },
    ],
  },
};

const KIND_LABEL: Record<Kind, string> = {
  begin: 'TX', read: 'READ', check: 'CHECK', write: 'WRITE', commit: 'COMMIT',
  wait: 'WAIT', fail: 'CONFLICT', retry: 'RETRY', reject: 'REJECT',
};

function dbAt(steps: Step[], upto: number): DbState {
  const s: DbState = { balance: START, version: 1, lockOwner: null, waiting: null };
  for (let i = 0; i < upto; i++) Object.assign(s, steps[i].db ?? {});
  return s;
}

const fmt = (n: number) => n.toLocaleString('ko-KR');

export default function RaceSimulator() {
  const [mode, setMode] = useState<Mode>('none');
  const [shown, setShown] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(900);
  const timer = useRef<number | null>(null);

  const sc = SCENARIOS[mode];
  const total = sc.steps.length;
  const db = useMemo(() => dbAt(sc.steps, shown), [sc, shown]);
  const done = shown >= total;
  const last = shown > 0 ? sc.steps[shown - 1] : null;

  useEffect(() => {
    if (!playing) return;
    if (shown >= total) { setPlaying(false); return; }
    timer.current = window.setTimeout(() => setShown((n) => n + 1), speed);
    return () => { if (timer.current) window.clearTimeout(timer.current); };
  }, [playing, shown, total, speed]);

  function choose(m: Mode) { setMode(m); setShown(0); setPlaying(false); }
  function reset() { setShown(0); setPlaying(false); }
  function play() { if (done) setShown(0); setPlaying(true); }

  const lane = (l: Lane) =>
    sc.steps.slice(0, shown).map((st, i) => ({ st, i })).filter((x) => x.st.lane === l);

  return (
    <div className="rs not-content">
      <div className="rs-top">
        <div className="rs-modes" role="tablist" aria-label="방식 선택">
          {(Object.keys(SCENARIOS) as Mode[]).map((m) => (
            <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? 'on' : ''} onClick={() => choose(m)}>
              {SCENARIOS[m].label}
            </button>
          ))}
        </div>
        <div className="rs-ctrl">
          <button className="primary" onClick={playing ? () => setPlaying(false) : play}>{playing ? '⏸ 멈춤' : done ? '↻ 다시 재생' : '▶ 재생'}</button>
          <button onClick={() => !done && setShown((n) => n + 1)} disabled={done || playing}>⏭ 한 단계</button>
          <button onClick={reset}>↺ 처음</button>
          <label className="rs-speed">
            속도
            <input type="range" min={250} max={1600} step={50} value={1850 - speed} onChange={(e) => setSpeed(1850 - Number(e.target.value))} aria-label="재생 속도" />
          </label>
        </div>
      </div>

      <div className="rs-scene">
        <div className="rs-req">
          <div className="rs-req-h">요청 A <span>· 700 출금</span></div>
          {lane('A').map(({ st, i }) => <StepCard key={i} st={st} active={i === shown - 1} />)}
        </div>

        <div className={`rs-db ${last?.db ? 'pulse' : ''}`} key={`db-${shown}`}>
          <div className="rs-db-h">DB · wallet #1</div>
          <div className={`rs-bal ${db.balance < 0 ? 'neg' : ''}`}>{fmt(db.balance)}</div>
          <div className="rs-db-meta">
            {mode === 'optimistic' && <span>version {db.version}</span>}
            {mode === 'pessimistic' && (
              <span className={db.lockOwner ? 'locked' : ''}>{db.lockOwner ? `🔒 ${db.lockOwner} 잠금` : '🔓 잠금 없음'}</span>
            )}
            {db.waiting && <span className="waiting">⏳ {db.waiting} 대기 중</span>}
            {mode === 'none' && <span>잠금 없음</span>}
          </div>
          <div className="rs-progress"><i style={{ width: `${(shown / total) * 100}%` }} /></div>
          <div className="rs-stepno">{shown} / {total}</div>
        </div>

        <div className="rs-req">
          <div className="rs-req-h">요청 B <span>· 700 출금</span></div>
          {lane('B').map(({ st, i }) => <StepCard key={i} st={st} active={i === shown - 1} />)}
        </div>
      </div>

      <div className="rs-note" aria-live="polite">
        {last?.note ? <>💬 {last.note}</> : shown === 0 ? <>잔액 {fmt(START)}인 지갑에서 두 요청이 <b>동시에</b> {fmt(AMOUNT)}씩 출금합니다. ▶ 재생을 눌러 보세요.</> : '\u00a0'}
      </div>

      {done && (
        <div className={`rs-result ${sc.verdict}`}>
          <div className="rs-result-nums">
            <div><small>나간 돈</small><b>{fmt(sc.paid)}</b></div>
            <div><small>남은 잔액</small><b>{fmt(sc.final)}</b></div>
            <div><small>합계</small><b>{fmt(sc.paid + sc.final)}</b><small>{sc.paid + sc.final === START ? ' = 처음 1,000 ✓' : ' ≠ 처음 1,000 ✗'}</small></div>
          </div>
          <p>{sc.summary}</p>
        </div>
      )}
    </div>
  );
}

function StepCard({ st, active }: { st: Step; active: boolean }) {
  return (
    <div className={`rs-step k-${st.kind} ${active ? 'active' : ''}`}>
      <div className="rs-step-top">
        <span className="tag">{KIND_LABEL[st.kind]}</span>
        <span>{st.text}</span>
      </div>
      {st.sql && <code>{st.sql}</code>}
    </div>
  );
}
