import { useMemo, useState } from 'react';
import { Controls, Modes, useStepper } from './pg';
import './indextree.css';

type Mode = 'index' | 'scan' | 'range';
type NodeId = string;

// 3단계 B+Tree: 루트 1 · 내부 3 · 리프 9 (리프당 키 3개, id 10~270)
const LEAVES: number[][] = Array.from({ length: 9 }, (_, i) => [10, 20, 30].map((k) => i * 30 + k));
const INTERNAL: number[][] = [0, 1, 2].map((i) => [LEAVES[i * 3 + 1][0], LEAVES[i * 3 + 2][0]]);
const ROOT = [LEAVES[3][0], LEAVES[6][0]];

const W = 660, H = 236;
const pos: Record<NodeId, { x: number; y: number; w: number }> = { r: { x: W / 2, y: 26, w: 96 } };
INTERNAL.forEach((_, i) => (pos[`i${i}`] = { x: 110 + i * 220, y: 106, w: 88 }));
LEAVES.forEach((_, i) => (pos[`l${i}`] = { x: 36 + i * 73.5, y: 192, w: 66 }));

function child(keys: number[], v: number) { let c = 0; for (const k of keys) if (v >= k) c++; return c; }

type Step = { node: NodeId; text: string; hit?: number[] };

function buildSteps(mode: Mode, v: number): Step[] {
  if (mode === 'scan') {
    return LEAVES.map((keys, i) => {
      const found = keys.includes(v);
      return { node: `l${i}`, hit: found ? [v] : [], text: found ? `${i + 1}번째 페이지에서 ${v} 발견. 그래도 같은 값이 더 있을 수 있어 끝까지 읽습니다.` : `${i + 1}번째 페이지 ${keys.join(', ')} 읽음` };
    });
  }
  const steps: Step[] = [];
  const ci = child(ROOT, v);
  steps.push({ node: 'r', text: `루트: ${v} ${ci === 0 ? `< ${ROOT[0]}` : ci === 1 ? `는 ${ROOT[0]} 이상 ${ROOT[1]} 미만` : `≥ ${ROOT[1]}`} → ${ci + 1}번째 자식으로` });
  const ik = INTERNAL[ci];
  const cj = child(ik, v);
  const leaf = ci * 3 + cj;
  steps.push({ node: `i${ci}`, text: `내부 노드: ${ik.join(', ')} 와 비교 → ${cj + 1}번째 리프로` });
  if (mode === 'index') {
    const found = LEAVES[leaf].includes(v);
    steps.push({ node: `l${leaf}`, hit: found ? [v] : [], text: found ? `리프에서 ${v} 발견. 페이지 3개만 읽었습니다.` : `리프에 ${v}가 없습니다. 없다는 것도 페이지 3개로 확인했습니다.` });
    return steps;
  }
  const end = v + 60;
  let l = leaf;
  while (l < LEAVES.length) {
    const hits = LEAVES[l].filter((k) => k >= v && k <= end);
    const last = LEAVES[l][LEAVES[l].length - 1] >= end || l === LEAVES.length - 1;
    steps.push({ node: `l${l}`, hit: hits, text: l === leaf ? `시작 리프에서 ${v} 이상인 값부터 읽기` : `옆 리프로 이동 (리프끼리 연결돼 있어 위로 안 올라감)` });
    if (last) break;
    l++;
  }
  steps.push({ node: 'done', text: `${end}보다 큰 값이 나와서 멈춤. 범위 조회는 시작점만 찾고 옆으로 이어 읽습니다.` });
  return steps;
}

const LABEL: Record<Mode, string> = { index: '인덱스로 찾기', scan: '인덱스 없이 (전체 스캔)', range: '범위 조회' };
const SQL: Record<Mode, (v: number) => string> = {
  index: (v) => `SELECT * FROM orders WHERE id = ${v}`,
  scan: (v) => `SELECT * FROM orders WHERE memo_id = ${v}   -- 인덱스 없음`,
  range: (v) => `SELECT * FROM orders WHERE id BETWEEN ${v} AND ${v + 60}`,
};

export default function IndexTree() {
  const [mode, setMode] = useState<Mode>('index');
  const [v, setV] = useState(160);
  const steps = useMemo(() => buildSteps(mode, v), [mode, v]);
  const st = useStepper(steps.length, mode === 'scan' ? 450 : 900, [mode, v]);
  const visited = new Set(steps.slice(0, st.shown).map((s) => s.node));
  const cur = st.shown > 0 ? steps[st.shown - 1] : null;
  const hits = new Set(steps.slice(0, st.shown).flatMap((s) => s.hit ?? []));
  const pages = steps.slice(0, st.shown).filter((s) => s.node !== 'done').length;

  const edges: [NodeId, NodeId][] = [
    ...[0, 1, 2].map((i) => ['r', `i${i}`] as [NodeId, NodeId]),
    ...LEAVES.map((_, l) => [`i${Math.floor(l / 3)}`, `l${l}`] as [NodeId, NodeId]),
  ];

  function Node({ id, keys }: { id: NodeId; keys: number[] }) {
    const p = pos[id];
    const on = visited.has(id);
    const now = cur?.node === id;
    const h = 30;
    return (
      <g className={`it-node ${on ? 'on' : ''} ${now ? 'now' : ''}`}>
        <rect x={p.x - p.w / 2} y={p.y - h / 2} width={p.w} height={h} rx={6} />
        {keys.map((k, i) => (
          <text key={k} x={p.x - p.w / 2 + (p.w / keys.length) * (i + 0.5)} y={p.y + 4.5} textAnchor="middle"
            className={hits.has(k) ? 'hit' : ''}>{k}</text>
        ))}
      </g>
    );
  }

  return (
    <div className="pg it not-content">
      <div className="pg-bar">
        <Modes label="조회 방식" value={mode} onChange={setMode}
          options={(['index', 'scan', 'range'] as Mode[]).map((m) => ({ value: m, label: LABEL[m] }))} />
        <label className="pg-field">찾을 값
          <input type="range" min={5} max={275} step={5} value={v} onChange={(e) => setV(Number(e.target.value))} aria-label="찾을 값" />
          <b>{v}</b>
        </label>
      </div>

      <div className="it-sql pg-mono">{SQL[mode](v)}</div>

      <div className="it-scroll">
        <svg viewBox={`0 0 ${W} ${H}`} className="it-svg" role="img" aria-label="B+Tree 인덱스 구조와 탐색 경로">
          {edges.map(([a, b]) => {
            const on = visited.has(a) && visited.has(b) && mode !== 'scan';
            return <line key={a + b} x1={pos[a].x} y1={pos[a].y + 15} x2={pos[b].x} y2={pos[b].y - 15} className={`it-edge ${on ? 'on' : ''}`} />;
          })}
          {LEAVES.slice(0, -1).map((_, l) => (
            <line key={`s${l}`} x1={pos[`l${l}`].x + 33} y1={pos[`l${l}`].y} x2={pos[`l${l + 1}`].x - 33} y2={pos[`l${l + 1}`].y}
              className={`it-sib ${visited.has(`l${l}`) && visited.has(`l${l + 1}`) ? 'on' : ''}`} />
          ))}
          <Node id="r" keys={ROOT} />
          {INTERNAL.map((k, i) => <Node key={i} id={`i${i}`} keys={k} />)}
          {LEAVES.map((k, i) => <Node key={i} id={`l${i}`} keys={k} />)}
          <text x={8} y={30} className="it-lv">루트</text>
          <text x={8} y={110} className="it-lv">내부</text>
          <text x={8} y={224} className="it-lv">리프 (데이터 위치)</text>
        </svg>
      </div>

      <div className="it-meter">
        <div><small>읽은 페이지</small><b className={mode === 'scan' && st.done ? 'bad' : ''}>{pages}</b></div>
        <div><small>찾은 값</small><b>{hits.size}</b></div>
        <p>{cur ? cur.text : '재생을 누르면 DB가 어떤 페이지를 읽는지 따라갑니다.'}</p>
      </div>

      <Controls st={st} labels={steps.map((s) => s.text)} />
    </div>
  );
}
