import { useState } from 'react';
import { Controls, Modes, useStepper } from './pg';
import './deadlock.css';

type Mode = 'natural' | 'ordered';
type Who = 'A' | 'B' | null;
type Snap = {
  owner: [Who, Who];          // 1번, 2번 계좌의 X 락 주인
  waiting: { A: 0 | 1 | 2; B: 0 | 1 | 2 }; // 기다리는 계좌 번호 (0 = 안 기다림)
  status: { A: string; B: string };
  note: string;
  victim?: Who;
};

const S = (s: Snap) => s;
const SCEN: Record<Mode, Snap[]> = {
  natural: [
    S({ owner: [null, null], waiting: { A: 0, B: 0 }, status: { A: '1번 → 2번 이체 시작', B: '2번 → 1번 이체 시작' }, note: '두 이체가 동시에 시작됩니다. 각자 보내는 계좌부터 잠급니다.' }),
    S({ owner: ['A', null], waiting: { A: 0, B: 0 }, status: { A: '1번 잠금', B: '…' }, note: 'A가 1번 계좌를 잠갔습니다. (SELECT … FOR UPDATE)' }),
    S({ owner: ['A', 'B'], waiting: { A: 0, B: 0 }, status: { A: '1번 잠금', B: '2번 잠금' }, note: 'B는 2번 계좌를 잠갔습니다. 아직은 문제가 없어 보입니다.' }),
    S({ owner: ['A', 'B'], waiting: { A: 2, B: 0 }, status: { A: '2번 기다림', B: '2번 잠금' }, note: 'A가 받는 계좌 2번을 잠그려 하지만 B가 쥐고 있어 기다립니다.' }),
    S({ owner: ['A', 'B'], waiting: { A: 2, B: 1 }, status: { A: '2번 기다림', B: '1번 기다림' }, note: 'B도 1번을 잠그려 하지만 A가 쥐고 있습니다. 서로가 서로를 기다리는 원이 생겼습니다. 이대로는 영원히 끝나지 않습니다.' }),
    S({ owner: ['A', null], waiting: { A: 2, B: 0 }, status: { A: '2번 기다림', B: 'ERROR 1213 · 롤백' }, victim: 'B', note: 'InnoDB가 원을 감지하고 한쪽(보통 되돌릴 작업이 적은 쪽)을 골라 롤백합니다. B가 데드락 에러를 받고 락을 놓습니다.' }),
    S({ owner: ['A', 'A'], waiting: { A: 0, B: 0 }, status: { A: '2번 잠금', B: '재시도 대기' }, victim: 'B', note: 'A는 2번을 얻어 이체를 마칩니다.' }),
    S({ owner: [null, null], waiting: { A: 0, B: 0 }, status: { A: '커밋', B: '재시도 필요' }, victim: 'B', note: 'A는 성공했고, B는 처음부터 다시 시도해야 합니다. 재시도 코드가 없으면 사용자에게 에러가 그대로 갑니다.' }),
  ],
  ordered: [
    S({ owner: [null, null], waiting: { A: 0, B: 0 }, status: { A: '1번 → 2번 이체 시작', B: '2번 → 1번 이체 시작' }, note: '이번에는 방향과 상관없이 계좌 번호가 작은 쪽부터 잠급니다.' }),
    S({ owner: ['A', null], waiting: { A: 0, B: 0 }, status: { A: '1번 잠금', B: '…' }, note: 'A가 1번을 잠갔습니다.' }),
    S({ owner: ['A', null], waiting: { A: 0, B: 1 }, status: { A: '1번 잠금', B: '1번 기다림' }, note: 'B도 2번이 아니라 1번부터 잠그려 합니다. A가 쥐고 있으니 기다립니다. 아직 아무것도 쥐지 않은 채로 기다립니다.' }),
    S({ owner: ['A', 'A'], waiting: { A: 0, B: 1 }, status: { A: '2번 잠금', B: '1번 기다림' }, note: 'A는 2번도 바로 잠급니다. B가 아무것도 쥐고 있지 않으니 막히지 않습니다.' }),
    S({ owner: [null, null], waiting: { A: 0, B: 1 }, status: { A: '커밋', B: '1번 기다림' }, note: 'A가 이체를 마치고 두 락을 모두 놓습니다.' }),
    S({ owner: ['B', 'B'], waiting: { A: 0, B: 0 }, status: { A: '완료', B: '1번, 2번 잠금' }, note: 'B가 차례대로 1번, 2번을 잠급니다.' }),
    S({ owner: [null, null], waiting: { A: 0, B: 0 }, status: { A: '완료', B: '커밋' }, note: '두 이체 모두 성공했습니다. 기다림은 있었지만 원은 생기지 않았습니다.' }),
  ],
};

export default function Deadlock() {
  const [mode, setMode] = useState<Mode>('natural');
  const snaps = SCEN[mode];
  const st = useStepper(snaps.length - 1, 1300, [mode]);
  const s = snaps[st.shown];
  const cycle = s.waiting.A !== 0 && s.waiting.B !== 0;

  // 대기 그래프 화살표: 기다리는 쪽 → 락 주인
  const edges: { from: 'A' | 'B'; to: Who }[] = (['A', 'B'] as const).filter((w) => s.waiting[w]).map((w) => ({ from: w, to: s.owner[s.waiting[w] - 1] }));

  return (
    <div className="pg dl not-content">
      <div className="pg-bar">
        <Modes label="잠그는 순서" value={mode} onChange={setMode} options={[{ value: 'natural', label: '보내는 계좌부터' }, { value: 'ordered', label: '번호 작은 계좌부터' }]} />
        <span className="dl-sub">A: 1번 → 2번 이체 · B: 2번 → 1번 이체</span>
      </div>

      <div className="dl-stage">
        <div className="dl-tx a">
          <strong>트랜잭션 A</strong>
          <span className={s.status.A.includes('기다림') ? 'wait' : ''}>{s.status.A}</span>
        </div>

        <div className="dl-rows">
          {[0, 1].map((i) => {
            const who = s.owner[i];
            const waiters = (['A', 'B'] as const).filter((w) => s.waiting[w] === i + 1);
            return (
              <div key={i} className={`dl-row ${who ? `held-${who.toLowerCase()}` : ''}`}>
                <span className="dl-acc pg-mono">account {i + 1}번</span>
                <span className="dl-owner">{who ? `${who}가 잠금` : '잠금 없음'}</span>
                {waiters.length > 0 && <span className="dl-wait">{waiters.join(', ')} 기다리는 중</span>}
              </div>
            );
          })}
        </div>

        <div className="dl-tx b">
          <strong>트랜잭션 B</strong>
          <span className={s.status.B.includes('기다림') ? 'wait' : s.status.B.includes('ERROR') ? 'bad' : ''}>{s.status.B}</span>
        </div>
      </div>

      <div className={`dl-graph ${cycle ? 'cycle' : ''}`} aria-label="누가 누구를 기다리는지">
        <span className="dl-glabel">대기 그래프</span>
        <svg viewBox="0 0 240 70" role="img" aria-label={cycle ? 'A와 B가 서로를 기다리는 원' : edges.length ? `${edges[0].from}가 ${edges[0].to}를 기다림` : '기다림 없음'}>
          <defs>
            <marker id="dl-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" className="dl-head" /></marker>
          </defs>
          <circle cx="45" cy="35" r="20" className={`dl-node a ${s.victim === 'A' ? 'victim' : ''}`} />
          <text x="45" y="40" textAnchor="middle" className="dl-ntext">A</text>
          <circle cx="195" cy="35" r="20" className={`dl-node b ${s.victim === 'B' ? 'victim' : ''}`} />
          <text x="195" y="40" textAnchor="middle" className="dl-ntext">B</text>
          {edges.some((e) => e.from === 'A' && e.to === 'B') && <path d="M66 27 Q120 4 174 27" className="dl-edge" markerEnd="url(#dl-arrow)" />}
          {edges.some((e) => e.from === 'B' && e.to === 'A') && <path d="M174 43 Q120 66 66 43" className="dl-edge" markerEnd="url(#dl-arrow)" />}
        </svg>
        <span className="dl-gstate">{cycle ? '원 발생 → 데드락' : edges.length ? '기다림은 있지만 원은 없음' : '기다림 없음'}</span>
      </div>

      <p className="pg-note" aria-live="polite">{s.note}</p>
      {st.done && (
        <div className="pg-result" role="status">
          {mode === 'natural'
            ? <><p><b className="bad">데드락 발생</b> · B가 롤백되고 재시도해야 합니다.</p><p>두 트랜잭션이 같은 자원을 반대 순서로 잠갔기 때문입니다. InnoDB가 감지해서 풀어 주지만, 에러를 받은 쪽은 처음부터 다시 해야 합니다.</p></>
            : <><p><b className="good">데드락 없음</b> · 둘 다 성공했습니다.</p><p>모두가 같은 순서로 잠그면 "서로 기다리는 원"이 만들어질 수 없습니다. 기다림은 생기지만 반드시 누군가는 끝납니다.</p></>}
        </div>
      )}
      <Controls st={st} labels={snaps.slice(1).map((x) => x.note)} />
    </div>
  );
}
