import { useEffect, useMemo, useState } from 'react';
import './race-simulator.css';

type Lane = 'A' | 'B';
type Kind = 'begin' | 'read' | 'check' | 'write' | 'commit' | 'wait' | 'conflict' | 'retry' | 'reject';

type Step = {
  lane: Lane;
  kind: Kind;
  text: string;
  sql?: string;
  db?: Partial<DbState>;
  note?: string;
};

type DbState = { balance: number; version: number; lockOwner: Lane | null; waiting: Lane | null };
type Mode = 'none' | 'pessimistic' | 'optimistic';

const START = 1000;
const INITIAL: DbState = { balance: START, version: 1, lockOwner: null, waiting: null };

const SCENARIOS: Record<Mode, { label: string; steps: Step[]; paid: number; final: number; summary: string }> = {
  none: {
    label: '락 없음',
    paid: 1400,
    final: 300,
    summary: '두 요청 모두 1,000을 보고 통과했습니다. B가 A의 결과를 모른 채 예전 값으로 덮어써서, 출금 한 건이 장부에서 사라졌습니다. 이것을 Lost Update라고 합니다.',
    steps: [
      { lane: 'A', kind: 'begin', text: '트랜잭션 시작' },
      { lane: 'B', kind: 'begin', text: '트랜잭션 시작' },
      { lane: 'A', kind: 'read', text: '잔액 읽기', sql: 'SELECT balance FROM wallet WHERE id = 1' },
      { lane: 'B', kind: 'read', text: '잔액 읽기', sql: 'SELECT balance FROM wallet WHERE id = 1', note: 'A가 아직 쓰지 않았으니 B도 1,000을 읽습니다.' },
      { lane: 'A', kind: 'check', text: '1,000 ≥ 700, 통과' },
      { lane: 'B', kind: 'check', text: '1,000 ≥ 700, 통과', note: '둘 다 잔액이 충분하다고 판단했습니다.' },
      { lane: 'A', kind: 'write', text: '잔액을 300으로', sql: 'UPDATE wallet SET balance = 300 WHERE id = 1', db: { balance: 300 } },
      { lane: 'A', kind: 'commit', text: '커밋, 700 출금' },
      { lane: 'B', kind: 'write', text: '잔액을 300으로', sql: 'UPDATE wallet SET balance = 300 WHERE id = 1', db: { balance: 300 }, note: 'B는 처음 읽은 1,000으로 계산했습니다. A가 바꾼 값을 그대로 덮어씁니다.' },
      { lane: 'B', kind: 'commit', text: '커밋, 700 출금' },
    ],
  },
  pessimistic: {
    label: '비관적 락',
    paid: 700,
    final: 300,
    summary: 'B는 A가 커밋할 때까지 기다렸다가, 바뀐 잔액 300을 읽고 거절됐습니다.',
    steps: [
      { lane: 'A', kind: 'begin', text: '트랜잭션 시작' },
      { lane: 'B', kind: 'begin', text: '트랜잭션 시작' },
      { lane: 'A', kind: 'read', text: '잔액 읽고 행 잠금', sql: 'SELECT balance FROM wallet WHERE id = 1 FOR UPDATE', db: { lockOwner: 'A' } },
      { lane: 'B', kind: 'wait', text: '잠금이 풀리길 기다림', sql: 'SELECT balance FROM wallet WHERE id = 1 FOR UPDATE', db: { waiting: 'B' }, note: 'A가 잡은 행이라 B는 여기서 멈춥니다.' },
      { lane: 'A', kind: 'check', text: '1,000 ≥ 700, 통과' },
      { lane: 'A', kind: 'write', text: '잔액을 300으로', sql: 'UPDATE wallet SET balance = 300 WHERE id = 1', db: { balance: 300 } },
      { lane: 'A', kind: 'commit', text: '커밋, 잠금 해제', db: { lockOwner: 'B', waiting: null }, note: '잠금이 풀리자 기다리던 B가 바로 잠금을 가져갑니다.' },
      { lane: 'B', kind: 'read', text: '잔액 읽기', note: 'A가 커밋한 최신 값 300을 읽습니다.' },
      { lane: 'B', kind: 'check', text: '300 < 700, 실패' },
      { lane: 'B', kind: 'reject', text: '롤백, 잔액 부족', db: { lockOwner: null } },
    ],
  },
  optimistic: {
    label: '낙관적 락',
    paid: 700,
    final: 300,
    summary: 'B의 수정은 버전이 맞지 않아 0건 반영됐습니다. 충돌을 감지한 B는 다시 읽고 거절됐습니다.',
    steps: [
      { lane: 'A', kind: 'begin', text: '트랜잭션 시작' },
      { lane: 'B', kind: 'begin', text: '트랜잭션 시작' },
      { lane: 'A', kind: 'read', text: '잔액과 버전 읽기', sql: 'SELECT balance, version FROM wallet WHERE id = 1' },
      { lane: 'B', kind: 'read', text: '잔액과 버전 읽기', sql: 'SELECT balance, version FROM wallet WHERE id = 1', note: '잠그지 않으니 둘 다 바로 읽습니다. 둘 다 version 1입니다.' },
      { lane: 'A', kind: 'check', text: '1,000 ≥ 700, 통과' },
      { lane: 'B', kind: 'check', text: '1,000 ≥ 700, 통과' },
      { lane: 'A', kind: 'write', text: 'version 1일 때만 수정', sql: 'UPDATE wallet SET balance = 300, version = 2\n WHERE id = 1 AND version = 1', db: { balance: 300, version: 2 } },
      { lane: 'A', kind: 'commit', text: '커밋, 700 출금' },
      { lane: 'B', kind: 'conflict', text: '수정 0건, 충돌', sql: 'UPDATE wallet SET balance = 300, version = 2\n WHERE id = 1 AND version = 1', note: '이미 version 2라 조건에 맞는 행이 없습니다. JPA는 여기서 낙관적 락 예외를 던집니다.' },
      { lane: 'B', kind: 'retry', text: '다시 읽기' },
      { lane: 'B', kind: 'reject', text: '300 < 700, 거절' },
    ],
  },
};

const KIND_NAME: Record<Kind, string> = {
  begin: '시작', read: '읽기', check: '판단', write: '쓰기', commit: '커밋',
  wait: '대기', conflict: '충돌', retry: '재시도', reject: '거절',
};
const TOUCHES_DB: Kind[] = ['read', 'write', 'wait', 'conflict', 'retry'];

function states(steps: Step[]): DbState[] {
  const out: DbState[] = [];
  const s: DbState = { ...INITIAL };
  for (const st of steps) { Object.assign(s, st.db ?? {}); out.push({ ...s }); }
  return out;
}

const fmt = (n: number) => n.toLocaleString('ko-KR');

const Icon = {
  play: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.2v9.6L12.6 8z" /></svg>,
  pause: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 3h2.4v10H4.5zM9.1 3h2.4v10H9.1z" /></svg>,
  next: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 3.2v9.6L10 8zM11 3h1.8v10H11z" /></svg>,
  prev: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M12.5 3.2v9.6L6 8zM3.2 3H5v10H3.2z" /></svg>,
  reset: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3a5 5 0 1 1-4.6 3H5.2A3.4 3.4 0 1 0 8 4.6v2L4.8 4 8 1.4z" /></svg>,
};

export default function RaceSimulator() {
  const [mode, setMode] = useState<Mode>('none');
  const [shown, setShown] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [showSql, setShowSql] = useState(true);

  const sc = SCENARIOS[mode];
  const total = sc.steps.length;
  const db = useMemo(() => states(sc.steps), [sc]);
  const done = shown >= total;
  const cur = shown > 0 ? db[shown - 1] : INITIAL;

  useEffect(() => {
    if (!playing) return;
    if (shown >= total) { setPlaying(false); return; }
    const t = window.setTimeout(() => setShown((n) => n + 1), 1000);
    return () => window.clearTimeout(t);
  }, [playing, shown, total]);

  function choose(m: Mode) { setMode(m); setShown(0); setPlaying(false); }
  function togglePlay() {
    if (playing) return setPlaying(false);
    if (done) setShown(0);
    setPlaying(true);
  }

  const balanced = sc.paid + sc.final === START;

  return (
    <div className="seq not-content" data-mode={mode}>
      <div className="seq-bar">
        <div className="seq-modes" role="radiogroup" aria-label="동시성 제어 방식">
          {(Object.keys(SCENARIOS) as Mode[]).map((m) => (
            <button key={m} role="radio" aria-checked={mode === m} onClick={() => choose(m)}>{SCENARIOS[m].label}</button>
          ))}
        </div>
        <label className="seq-sql">
          <input type="checkbox" checked={showSql} onChange={(e) => setShowSql(e.target.checked)} /> SQL 보기
        </label>
      </div>

      <div className="seq-head">
        <div className="lane-a">요청 A<small>700 출금</small></div>
        <div className="seq-dbhead">
          <span>wallet 1번 행</span>
          <strong className={cur.balance !== START ? 'changed' : ''}>{fmt(cur.balance)}</strong>
          <small>
            {mode === 'optimistic' && <>version {cur.version}</>}
            {mode === 'pessimistic' && (cur.lockOwner ? <>{cur.lockOwner}가 잠금</> : <>잠금 없음</>)}
            {mode === 'none' && <>잠금 없음</>}
          </small>
        </div>
        <div className="lane-b">요청 B<small>700 출금</small></div>
      </div>

      <ol className="seq-body">
        {sc.steps.slice(0, shown).map((st, i) => {
          const s = db[i];
          const prev = i > 0 ? db[i - 1] : INITIAL;
          const lockClass = s.lockOwner ? `held-${s.lockOwner.toLowerCase()}` : '';
          const isCur = i === shown - 1;
          const touches = TOUCHES_DB.includes(st.kind);
          return (
            <li key={`${mode}-${i}`} className={`seq-row ${isCur ? 'current' : ''}`}>
              <div className="seq-cell lane-a">{st.lane === 'A' && <Event st={st} showSql={showSql} />}</div>
              <div className={`seq-cell seq-db ${lockClass}`}>
                {touches && <span className={`seq-arrow from-${st.lane.toLowerCase()} k-${st.kind}`} aria-hidden="true" />}
                {s.balance !== prev.balance && <span className="seq-delta">{fmt(prev.balance)} → {fmt(s.balance)}</span>}
                {s.version !== prev.version && <span className="seq-delta">v{prev.version} → v{s.version}</span>}
              </div>
              <div className="seq-cell lane-b">{st.lane === 'B' && <Event st={st} showSql={showSql} />}</div>
              {isCur && st.note && <p className="seq-note">{st.note}</p>}
            </li>
          );
        })}
        {shown === 0 && (
          <li className="seq-empty">잔액 1,000인 지갑에서 두 요청이 동시에 700씩 출금합니다. 재생하거나 한 단계씩 넘겨 보세요.</li>
        )}
      </ol>

      {done && (
        <div className={`seq-result ${balanced ? 'ok' : 'bad'}`} role="status">
          <p className="seq-sum">
            출금 <b>{fmt(sc.paid)}</b> + 잔액 <b>{fmt(sc.final)}</b> = <b>{fmt(sc.paid + sc.final)}</b>
            <span>{balanced ? '처음 잔액 1,000과 같습니다' : '처음 잔액은 1,000이었습니다'}</span>
          </p>
          <p>{sc.summary}</p>
        </div>
      )}

      <div className="seq-controls">
        <button className="icon" onClick={() => { setPlaying(false); setShown(0); }} aria-label="처음으로" title="처음으로">{Icon.reset}</button>
        <button className="icon" onClick={() => { setPlaying(false); setShown((n) => Math.max(0, n - 1)); }} disabled={shown === 0} aria-label="이전 단계" title="이전 단계">{Icon.prev}</button>
        <button className="icon main" onClick={togglePlay} aria-label={playing ? '일시정지' : '재생'} title={playing ? '일시정지' : '재생'}>{playing ? Icon.pause : Icon.play}</button>
        <button className="icon" onClick={() => { setPlaying(false); setShown((n) => Math.min(total, n + 1)); }} disabled={done} aria-label="다음 단계" title="다음 단계">{Icon.next}</button>
        <div className="seq-track" role="group" aria-label="단계로 이동">
          {sc.steps.map((st, i) => (
            <button
              key={i}
              className={`tick lane-${st.lane.toLowerCase()} ${i < shown ? 'past' : ''} ${i === shown - 1 ? 'now' : ''}`}
              onClick={() => { setPlaying(false); setShown(i + 1); }}
              aria-label={`${i + 1}단계: 요청 ${st.lane} ${st.text}`}
              title={`${i + 1}. ${st.lane} ${st.text}`}
            />
          ))}
        </div>
        <span className="seq-count">{shown}/{total}</span>
      </div>
    </div>
  );
}

function Event({ st, showSql }: { st: Step; showSql: boolean }) {
  return (
    <div className={`ev k-${st.kind}`}>
      <span className="ev-kind">{KIND_NAME[st.kind]}</span>
      <span className="ev-text">{st.text}</span>
      {showSql && st.sql && <code>{st.sql}</code>}
    </div>
  );
}
