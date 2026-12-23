import { useState } from 'react';
import { Controls, Modes, useStepper } from './pg';
import Lanes, { type LaneRow } from './Lanes';

type Mode = 'none' | 'check' | 'unique';
type Scene = 'retry' | 'double';
const MODE_NAME: Record<Mode, string> = { none: '보호 없음', check: '키 조회 후 저장', unique: '키 + 유니크 제약' };

function build(scene: Scene, mode: Mode): { rows: LaneRow[]; count: number; summary: string } {
  const key = mode === 'none' ? '' : " · Idempotency-Key: 7f3a";
  const ins = mode === 'none' ? 'INSERT INTO payment (order_id, amount) VALUES (42, 50000);' : "INSERT INTO payment (idem_key, order_id, amount) VALUES ('7f3a', 42, 50000);";
  const sel = "SELECT * FROM payment WHERE idem_key = '7f3a';";

  if (scene === 'retry') {
    const rows: LaneRow[] = [
      { lane: 'a', text: `결제 요청${key}`, note: '사용자가 결제 버튼을 눌렀습니다.' },
    ];
    if (mode === 'check') rows.push({ lane: 'a', text: '같은 키로 처리한 적 없음', sql: sel, note: '먼저 이 키로 처리한 결제가 있는지 봅니다. 없습니다.' });
    rows.push(
      { lane: 'a', text: '결제 저장 · 커밋', sql: ins, mid: '0건 → 1건', note: '결제가 저장되고 커밋됐습니다. 돈은 이미 빠져나갔습니다.' },
      { lane: 'a', text: '응답이 네트워크에서 사라짐', kind: 'wait', note: '서버는 성공 응답을 보냈지만, 중간에 연결이 끊겨 클라이언트는 받지 못했습니다. 클라이언트 입장에선 타임아웃입니다.' },
      { lane: 'b', text: `타임아웃이라 다시 요청${key}`, note: '클라이언트(또는 게이트웨이, 재시도 라이브러리)가 같은 결제를 다시 보냅니다. 흔한 일입니다.' },
    );
    if (mode === 'none') {
      rows.push({ lane: 'b', text: '결제 저장 · 커밋', sql: ins, mid: '1건 → 2건', kind: 'bad', note: '서버는 이게 재시도인지 알 방법이 없습니다. 결제가 한 번 더 저장됐습니다.' });
      return { rows, count: 2, summary: '재시도가 새 결제로 처리돼 두 번 결제됐습니다.' };
    }
    if (mode === 'check') {
      rows.push({ lane: 'b', text: '이미 처리한 키 → 저장된 결과 반환', sql: sel, mid: '1건', kind: 'good', note: '같은 키의 결제가 이미 있으니 새로 저장하지 않고, 처음 결과를 그대로 돌려줍니다.' });
      return { rows, count: 1, summary: '순서대로 온 재시도는 키 조회만으로 막힙니다. 하지만 동시에 온 요청은 어떨까요? "더블 클릭"으로 바꿔 보세요.' };
    }
    rows.push(
      { lane: 'b', text: 'Duplicate entry 에러', sql: ins, mid: '1건', kind: 'good', note: '유니크 제약이 같은 키의 두 번째 저장을 DB 수준에서 거부합니다.' },
      { lane: 'b', text: '저장된 결과 조회해서 반환', sql: sel, kind: 'good', note: '에러를 잡아서, 처음 결제 결과를 그대로 돌려줍니다. 클라이언트는 성공 응답을 받습니다.' },
    );
    return { rows, count: 1, summary: '재시도는 DB가 막고, 클라이언트는 처음과 같은 성공 응답을 받습니다.' };
  }

  // double: 거의 동시에 두 요청
  const rows: LaneRow[] = [
    { lane: 'a', text: `결제 요청${key}`, note: '사용자가 결제 버튼을 두 번 빠르게 눌렀습니다. 첫 번째 요청입니다.' },
    { lane: 'b', text: `결제 요청${key}`, note: '거의 동시에 두 번째 요청이 다른 스레드에서 처리됩니다.' },
  ];
  if (mode === 'none') {
    rows.push(
      { lane: 'a', text: '결제 저장 · 커밋', sql: ins, mid: '0건 → 1건', note: '첫 요청이 결제를 저장합니다.' },
      { lane: 'b', text: '결제 저장 · 커밋', sql: ins, mid: '1건 → 2건', kind: 'bad', note: '두 번째 요청도 결제를 저장합니다.' },
    );
    return { rows, count: 2, summary: '더블 클릭이 그대로 두 번 결제가 됐습니다. 버튼 비활성화는 도움이 되지만, 서버에서 막지 않으면 확실하지 않습니다.' };
  }
  if (mode === 'check') {
    rows.push(
      { lane: 'a', text: '같은 키 없음', sql: sel, note: '첫 요청이 키를 조회합니다. 아직 없습니다.' },
      { lane: 'b', text: '같은 키 없음', sql: sel, note: '두 번째 요청도 조회합니다. 첫 요청이 아직 저장 전이라 역시 없습니다.' },
      { lane: 'a', text: '결제 저장 · 커밋', sql: ins, mid: '0건 → 1건', note: '첫 요청이 저장합니다.' },
      { lane: 'b', text: '결제 저장 · 커밋', sql: ins, mid: '1건 → 2건', kind: 'bad', note: '두 번째 요청도 "없었다"고 판단했으니 저장합니다. 조회와 저장 사이의 틈으로 빠져나갔습니다.' },
    );
    return { rows, count: 2, summary: '조회 후 저장은 동시 요청을 못 막습니다. 동시 출금 페이지의 Lost Update와 같은 구조입니다.' };
  }
  rows.push(
    { lane: 'a', text: '키와 함께 결제 저장 (커밋 전)', sql: ins, mid: '0건 → 1건?', note: '첫 요청이 저장합니다. 유니크 인덱스에 7f3a 자리가 잠깁니다.' },
    { lane: 'b', text: '같은 키 저장 → 대기', sql: ins, kind: 'wait', note: '두 번째 요청이 같은 키를 넣으려 하자 InnoDB가 첫 트랜잭션이 끝날 때까지 기다리게 합니다.' },
    { lane: 'a', text: '커밋', sql: 'COMMIT;', mid: '1건', note: '첫 요청이 커밋합니다.' },
    { lane: 'b', text: 'Duplicate entry → 저장된 결과 반환', kind: 'good', note: '기다리던 두 번째 요청은 중복 에러를 받고, 첫 결제 결과를 돌려줍니다.' },
  );
  return { rows, count: 1, summary: '동시에 와도 유니크 제약이 하나만 통과시킵니다. 애플리케이션 코드가 아니라 DB가 막는 게 핵심입니다.' };
}

export default function Idempotency() {
  const [scene, setScene] = useState<Scene>('retry');
  const [mode, setMode] = useState<Mode>('none');
  const [sql, setSql] = useState(true);
  const r = build(scene, mode);
  const st = useStepper(r.rows.length, 1100, [scene, mode]);
  const cur = r.rows[st.shown - 1];

  return (
    <div className="pg idem not-content">
      <div className="pg-bar">
        <Modes label="보호 방식" value={mode} onChange={setMode} options={(['none', 'check', 'unique'] as Mode[]).map((v) => ({ value: v, label: MODE_NAME[v] }))} />
        <label className="pg-field">상황
          <select value={scene} onChange={(e) => setScene(e.target.value as Scene)}>
            <option value="retry">응답 유실 후 재시도</option>
            <option value="double">더블 클릭 (동시 요청)</option>
          </select>
        </label>
        <label className="pg-field"><input type="checkbox" checked={sql} onChange={(e) => setSql(e.target.checked)} /> SQL 보기</label>
      </div>
      <Lanes labels={['요청 1', 'payment 테이블', scene === 'retry' ? '요청 2 (재시도)' : '요청 2 (두 번째 클릭)']} rows={r.rows} shown={st.shown} showSql={sql} />
      <p className="pg-note" aria-live="polite">{cur ? cur.note : '재생해서 결제가 몇 번 저장되는지 보세요.'}</p>
      {st.done && (
        <div className="pg-result" role="status">
          <p>주문 42번 결제 <b className={r.count > 1 ? 'bad' : 'good'}>{r.count}건</b> 저장 · {MODE_NAME[mode]}</p>
          <p>{r.summary}</p>
        </div>
      )}
      <Controls st={st} labels={r.rows.map((x) => x.text)} />
    </div>
  );
}
