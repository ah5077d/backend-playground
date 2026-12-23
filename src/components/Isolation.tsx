import { useState } from 'react';
import { Controls, Modes, useStepper } from './pg';
import Lanes, { type LaneRow } from './Lanes';

type Level = 'RU' | 'RC' | 'RR' | 'SER';
type Anomaly = 'dirty' | 'nonrepeat' | 'phantom';

const LEVEL_NAME: Record<Level, string> = { RU: 'READ UNCOMMITTED', RC: 'READ COMMITTED', RR: 'REPEATABLE READ', SER: 'SERIALIZABLE' };
const ANOMALY_NAME: Record<Anomaly, string> = { dirty: 'Dirty Read', nonrepeat: 'Non-repeatable Read', phantom: 'Phantom Read' };

type Result = { rows: LaneRow[]; happened: boolean; summary: string };

function build(an: Anomaly, lv: Level): Result {
  const begin = (lane: 'a' | 'b'): LaneRow => ({ lane, text: '트랜잭션 시작', sql: 'START TRANSACTION;', note: `${lane === 'a' ? 'A' : 'B'}가 트랜잭션을 시작합니다.` });

  if (an === 'dirty') {
    const rows: LaneRow[] = [
      begin('a'), begin('b'),
      { lane: 'b', text: '잔액을 300으로 수정 (아직 커밋 안 함)', sql: "UPDATE account SET balance = 300 WHERE id = 1;", mid: '1,000 → 300?', note: 'B가 값을 바꿨지만 아직 커밋하지 않았습니다. 이 300은 취소될 수도 있는 값입니다.' },
    ];
    if (lv === 'SER') {
      rows.push(
        { lane: 'a', text: '잔액 조회 → B의 락 때문에 대기', sql: 'SELECT balance FROM account WHERE id = 1;', kind: 'wait', note: 'SERIALIZABLE에서는 평범한 SELECT도 공유 락을 겁니다. B가 쥔 락이 풀릴 때까지 A가 기다립니다.' },
        { lane: 'b', text: '롤백', sql: 'ROLLBACK;', mid: '1,000', note: 'B가 취소했습니다. 300은 처음부터 없던 값이 됩니다.' },
        { lane: 'a', text: '잔액 = 1,000', kind: 'good', note: '락이 풀리자 A가 확정된 값 1,000을 읽습니다.' },
      );
      return { rows, happened: false, summary: 'A는 B가 끝날 때까지 기다렸다가 확정된 값만 읽었습니다. 대신 기다리는 시간이 생깁니다.' };
    }
    const dirty = lv === 'RU';
    rows.push(
      { lane: 'a', text: dirty ? '잔액 = 300 (커밋 안 된 값)' : '잔액 = 1,000', sql: 'SELECT balance FROM account WHERE id = 1;', kind: dirty ? 'bad' : 'good', note: dirty ? 'A가 B의 커밋 안 된 값을 읽었습니다.' : 'A는 커밋된 값만 봅니다. B의 수정은 아직 안 보입니다.' },
      { lane: 'b', text: '롤백', sql: 'ROLLBACK;', mid: '1,000', note: 'B가 취소했습니다. 300은 처음부터 없던 값이 됩니다.' },
      { lane: 'a', text: dirty ? '300을 기준으로 처리… 존재한 적 없는 값' : '1,000을 기준으로 처리', kind: dirty ? 'bad' : 'normal', note: dirty ? 'A는 한 번도 확정된 적 없는 값으로 판단을 내렸습니다. 이것이 Dirty Read입니다.' : 'A는 확정된 값으로 판단합니다.' },
    );
    return { rows, happened: dirty, summary: dirty ? '커밋되지 않은 값을 읽었고, 그 값은 롤백되어 사라졌습니다.' : `${LEVEL_NAME[lv]}에서는 커밋된 값만 읽으므로 Dirty Read가 생기지 않습니다.` };
  }

  if (an === 'nonrepeat') {
    const rows: LaneRow[] = [
      begin('a'),
      { lane: 'a', text: '잔액 = 1,000', sql: 'SELECT balance FROM account WHERE id = 1;', note: 'A가 처음 읽은 값은 1,000입니다.' },
      begin('b'),
    ];
    if (lv === 'SER') {
      rows.push(
        { lane: 'b', text: '잔액 수정 → A의 공유 락 때문에 대기', sql: 'UPDATE account SET balance = 300 WHERE id = 1;', kind: 'wait', note: 'A가 읽으면서 건 공유 락 때문에 B는 수정하지 못하고 기다립니다.' },
        { lane: 'a', text: '잔액 = 1,000 (같은 값)', sql: 'SELECT balance FROM account WHERE id = 1;', kind: 'good', note: 'A는 같은 값을 다시 읽습니다.' },
        { lane: 'a', text: '커밋', sql: 'COMMIT;', note: 'A가 끝나면서 락을 풉니다.' },
        { lane: 'b', text: '수정 반영 후 커밋', sql: 'COMMIT;', mid: '1,000 → 300', note: '이제 B가 진행합니다.' },
      );
      return { rows, happened: false, summary: 'B의 수정이 A가 끝날 때까지 미뤄졌습니다. 일관성은 지켰지만 B가 기다렸습니다.' };
    }
    const changed = lv === 'RU' || lv === 'RC';
    rows.push(
      { lane: 'b', text: '잔액을 300으로 수정', sql: 'UPDATE account SET balance = 300 WHERE id = 1;', mid: '1,000 → 300', note: 'B가 값을 바꿉니다.' },
      { lane: 'b', text: '커밋', sql: 'COMMIT;', note: 'B의 변경이 확정됐습니다.' },
      { lane: 'a', text: changed ? '잔액 = 300 (처음과 다름)' : '잔액 = 1,000 (처음과 같음)', sql: 'SELECT balance FROM account WHERE id = 1;', kind: changed ? 'bad' : 'good', note: changed ? '같은 트랜잭션에서 같은 행을 두 번 읽었는데 값이 달라졌습니다.' : 'InnoDB는 A의 첫 읽기 시점 스냅샷(MVCC)을 계속 보여 줍니다.' },
    );
    return { rows, happened: changed, summary: changed ? '한 트랜잭션 안에서 같은 조회 결과가 바뀌었습니다. 앞에서 읽은 값으로 한 계산이 틀어질 수 있습니다.' : 'A는 트랜잭션이 끝날 때까지 처음 본 스냅샷을 봅니다. 최신 값이 필요하면 SELECT ... FOR UPDATE 같은 잠금 읽기를 씁니다.' };
  }

  // phantom
  const q = 'SELECT COUNT(*) FROM orders WHERE user_id = 7;';
  const rows: LaneRow[] = [
    begin('a'),
    { lane: 'a', text: '주문 수 = 2', sql: q, note: 'A가 7번 사용자의 주문 수를 셉니다.' },
    begin('b'),
  ];
  if (lv === 'SER') {
    rows.push(
      { lane: 'b', text: '주문 추가 → A의 범위 락 때문에 대기', sql: 'INSERT INTO orders (user_id, ...) VALUES (7, ...);', kind: 'wait', note: 'A가 조회한 범위에 걸린 넥스트 키 락 때문에 B의 INSERT가 기다립니다.' },
      { lane: 'a', text: '주문 수 = 2 (같음)', sql: q, kind: 'good', note: 'A는 같은 결과를 봅니다.' },
      { lane: 'a', text: '커밋', sql: 'COMMIT;', note: 'A가 끝나면서 락을 풉니다.' },
      { lane: 'b', text: '주문 추가 후 커밋', sql: 'COMMIT;', mid: '2건 → 3건', note: '이제 B가 진행합니다.' },
    );
    return { rows, happened: false, summary: '범위 락으로 새 행이 끼어드는 것을 막았습니다. 대신 같은 범위에 쓰는 요청은 기다립니다.' };
  }
  const phantom = lv === 'RU' || lv === 'RC';
  rows.push(
    { lane: 'b', text: '7번 사용자 주문 추가', sql: 'INSERT INTO orders (user_id, ...) VALUES (7, ...);', mid: '2건 → 3건', note: 'B가 같은 조건에 맞는 새 행을 넣습니다.' },
    { lane: 'b', text: '커밋', sql: 'COMMIT;', note: 'B의 변경이 확정됐습니다.' },
    { lane: 'a', text: phantom ? '주문 수 = 3 (없던 행이 나타남)' : '주문 수 = 2 (같음)', sql: q, kind: phantom ? 'bad' : 'good', note: phantom ? '같은 조건으로 다시 셌더니 없던 행이 생겼습니다. 이것이 Phantom Read입니다.' : 'MySQL InnoDB의 REPEATABLE READ는 일반 SELECT에서 스냅샷을 쓰므로 새 행이 보이지 않습니다.' },
  );
  return { rows, happened: phantom, summary: phantom ? '조회 조건에 맞는 새 행이 트랜잭션 중간에 나타났습니다.' : 'SQL 표준에서는 REPEATABLE READ도 Phantom Read를 허용하지만, InnoDB는 일반 SELECT에 스냅샷을 써서 막습니다. 단, FOR UPDATE 같은 잠금 읽기는 최신 행을 봅니다.' };
}

export default function Isolation() {
  const [an, setAn] = useState<Anomaly>('dirty');
  const [lv, setLv] = useState<Level>('RC');
  const [sql, setSql] = useState(true);
  const r = build(an, lv);
  const st = useStepper(r.rows.length, 1000, [an, lv]);
  const cur = r.rows[st.shown - 1];

  return (
    <div className="pg iso not-content">
      <div className="pg-bar">
        <Modes label="이상 현상" value={an} onChange={setAn} options={(['dirty', 'nonrepeat', 'phantom'] as Anomaly[]).map((v) => ({ value: v, label: ANOMALY_NAME[v] }))} />
        <label className="pg-field">격리 수준
          <select value={lv} onChange={(e) => setLv(e.target.value as Level)}>
            {(['RU', 'RC', 'RR', 'SER'] as Level[]).map((v) => <option key={v} value={v}>{LEVEL_NAME[v]}</option>)}
          </select>
        </label>
        <label className="pg-field"><input type="checkbox" checked={sql} onChange={(e) => setSql(e.target.checked)} /> SQL 보기</label>
      </div>
      <Lanes labels={['트랜잭션 A', an === 'phantom' ? 'orders (user_id = 7)' : 'account 1번 행', '트랜잭션 B']} rows={r.rows} shown={st.shown} showSql={sql} />
      <p className="pg-note" aria-live="polite">{cur ? cur.note : `${LEVEL_NAME[lv]}에서 ${ANOMALY_NAME[an]}가 생기는지 재생해 보세요.`}</p>
      {st.done && (
        <div className="pg-result" role="status">
          <p><b className={r.happened ? 'bad' : 'good'}>{ANOMALY_NAME[an]} {r.happened ? '발생' : '없음'}</b> · {LEVEL_NAME[lv]}</p>
          <p>{r.summary}</p>
        </div>
      )}
      <Controls st={st} labels={r.rows.map((x) => x.text)} />
    </div>
  );
}
