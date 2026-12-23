import './lanes.css';

export type LaneRow = {
  lane: 'a' | 'b';
  text: string;
  sql?: string;
  /** 가운데 열에 보여 줄 상태 변화 (예: "1,000 → 300") */
  mid?: string;
  kind?: 'normal' | 'wait' | 'bad' | 'good';
  /** 단계 설명 (아래 노트에 표시) */
  note: string;
};

/** 요청 A | 가운데 대상 | 요청 B 세 줄 시퀀스. 동시 출금 페이지와 같은 읽는 법. */
export default function Lanes({ labels, rows, shown, showSql = true }: {
  labels: [string, string, string]; rows: LaneRow[]; shown: number; showSql?: boolean;
}) {
  return (
    <div className="ln" role="list">
      <div className="ln-head" aria-hidden="true">
        <span className="a">{labels[0]}</span>
        <span className="mid">{labels[1]}</span>
        <span className="b">{labels[2]}</span>
      </div>
      {rows.map((r, i) => {
        const state = i < shown - 1 ? 'past' : i === shown - 1 ? 'now' : 'future';
        const cell = (
          <div className={`ln-cell ${r.kind ?? 'normal'}`}>
            <span className="ln-text">{r.text}</span>
            {showSql && r.sql && <code className="ln-sql pg-mono">{r.sql}</code>}
          </div>
        );
        return (
          <div key={i} role="listitem" className={`ln-row ${r.lane} ${state}`} aria-hidden={state === 'future'}>
            <div className="ln-side a">{r.lane === 'a' && cell}</div>
            <div className="ln-mid">
              <span className="ln-dot" />
              {r.mid && <span className={`ln-delta ${r.kind ?? ''}`}>{r.mid}</span>}
            </div>
            <div className="ln-side b">{r.lane === 'b' && cell}</div>
          </div>
        );
      })}
    </div>
  );
}
