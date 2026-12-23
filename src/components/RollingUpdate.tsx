import { useMemo, useState } from 'react';
import { Controls, useStepper } from './pg';
import './rolling.css';

type Phase = 'ready' | 'starting' | 'broken' | 'terminating';
type Pod = { id: string; ver: 1 | 2; phase: Phase };
type Snap = { pods: Pod[]; note: string; serving: number; errors: number };

const REPLICAS = 4;

function simulate(surge: number, unavail: number, probe: boolean): Snap[] {
  let pods: Pod[] = Array.from({ length: REPLICAS }, (_, i) => ({ id: `v1-${i + 1}`, ver: 1, phase: 'ready' }));
  let made = 0;
  const minAvail = REPLICAS - unavail;
  const maxTotal = REPLICAS + surge;
  const out: Snap[] = [];
  const snap = (note: string) => {
    const serving = pods.filter((p) => p.phase === 'ready' || p.phase === 'broken').length;
    const errors = pods.filter((p) => p.phase === 'broken').length;
    out.push({ pods: pods.map((p) => ({ ...p })), note, serving, errors });
  };
  snap(`v1 파드 ${REPLICAS}개가 트래픽을 받는 중. 새 버전 v2 배포를 시작합니다.`);

  for (let t = 0; t < 24; t++) {
    const notes: string[] = [];
    // 1) 종료 중이던 파드 제거
    const gone = pods.filter((p) => p.phase === 'terminating');
    pods = pods.filter((p) => p.phase !== 'terminating');
    if (gone.length) notes.push(`${gone.map((p) => p.id).join(', ')} 종료 완료`);
    // 2) 기동 중이던 파드 준비 완료
    pods.forEach((p) => {
      if (p.phase === 'starting' || p.phase === 'broken') { p.phase = 'ready'; notes.push(`${p.id} 기동 완료`); }
    });
    // 3) 새 파드 생성 (총 개수 ≤ replicas + maxSurge)
    const isReady = (p: Pod) => p.phase === 'ready' || p.phase === 'broken';
    let created: string[] = [];
    while (pods.length < maxTotal && made < REPLICAS && pods.filter((p) => p.ver === 2).length < REPLICAS) {
      made++;
      const id = `v2-${made}`;
      pods.push({ id, ver: 2, phase: probe ? 'starting' : 'broken' });
      created.push(id);
    }
    if (created.length) notes.push(`${created.join(', ')} 생성${probe ? ' (Ready 전이라 트래픽 없음)' : ' (프로브가 없어 바로 트래픽을 받음)'}`);
    // 4) 이전 버전 종료 (Ready 수가 replicas - maxUnavailable 아래로 안 떨어지게)
    const killed: string[] = [];
    for (const p of pods.filter((x) => x.ver === 1 && x.phase !== 'terminating')) {
      const readyNow = pods.filter((x) => isReady(x) && x.phase !== 'terminating').length;
      if (readyNow - 1 >= minAvail) { p.phase = 'terminating'; killed.push(p.id); } else break;
    }
    if (killed.length) notes.push(`${killed.join(', ')} 종료 시작`);
    if (!notes.length) break;
    snap(notes.join(' · '));
    if (pods.every((p) => p.ver === 2 && p.phase === 'ready')) break;
  }
  out[out.length - 1].note += ' — 롤아웃 완료';
  return out;
}

const PHASE_NAME: Record<Phase, string> = { ready: '트래픽 받는 중', starting: '기동 중', broken: '기동 중인데 트래픽 받음', terminating: '종료 중' };

export default function RollingUpdate() {
  const [surge, setSurge] = useState(1);
  const [unavail, setUnavail] = useState(0);
  const [probe, setProbe] = useState(true);
  const invalid = surge === 0 && unavail === 0;
  const snaps = useMemo(() => (invalid ? [] : simulate(surge, unavail, probe)), [surge, unavail, probe, invalid]);
  const st = useStepper(Math.max(snaps.length - 1, 0), 1100, [surge, unavail, probe]);
  const cur = snaps[st.shown];
  const minAvail = REPLICAS - unavail;
  const totalErrors = snaps.slice(0, st.shown + 1).reduce((s, x) => s + x.errors, 0);
  const lowest = Math.min(...snaps.map((s) => s.serving - s.errors));

  return (
    <div className="pg ru not-content">
      <div className="pg-bar">
        <label className="pg-field">maxSurge
          <select value={surge} onChange={(e) => setSurge(Number(e.target.value))}>{[0, 1, 2].map((n) => <option key={n} value={n}>{n}</option>)}</select>
        </label>
        <label className="pg-field">maxUnavailable
          <select value={unavail} onChange={(e) => setUnavail(Number(e.target.value))}>{[0, 1, 2].map((n) => <option key={n} value={n}>{n}</option>)}</select>
        </label>
        <label className="pg-field ru-probe">
          <input type="checkbox" checked={probe} onChange={(e) => setProbe(e.target.checked)} /> readinessProbe
        </label>
        <span className="ru-rep">replicas {REPLICAS}</span>
      </div>

      {invalid ? (
        <p className="ru-invalid">maxSurge와 maxUnavailable이 둘 다 0이면 새 파드를 만들 수도, 이전 파드를 내릴 수도 없어서 배포가 진행되지 않습니다. 쿠버네티스도 이 설정을 거부합니다.</p>
      ) : cur && (
        <>
          <div className="ru-pods" aria-label="현재 파드 상태">
            {cur.pods.map((p) => (
              <div key={p.id} className={`ru-pod v${p.ver} ${p.phase}`} title={PHASE_NAME[p.phase]}>
                <span className="id pg-mono">{p.id}</span>
                <span className="ph">{PHASE_NAME[p.phase]}</span>
              </div>
            ))}
          </div>

          <div className="ru-chart" aria-label="단계별 트래픽 받는 파드 수">
            <div className="ru-min" style={{ bottom: `${(minAvail / (REPLICAS + 2)) * 100}%` }}><span>최소 {minAvail}개 유지</span></div>
            {snaps.map((s, i) => {
              const v1 = s.pods.filter((p) => p.ver === 1 && p.phase === 'ready').length;
              const v2 = s.pods.filter((p) => p.ver === 2 && p.phase === 'ready').length;
              return (
                <button key={i} className={`ru-col ${i <= st.shown ? 'seen' : ''} ${i === st.shown ? 'now' : ''}`} onClick={() => st.go(i)} aria-label={`${i}단계`}>
                  <i className="v1" style={{ height: `${(v1 / (REPLICAS + 2)) * 100}%` }} />
                  <i className="v2" style={{ height: `${(v2 / (REPLICAS + 2)) * 100}%` }} />
                  <i className="err" style={{ height: `${(s.errors / (REPLICAS + 2)) * 100}%` }} />
                </button>
              );
            })}
          </div>
          <div className="ru-legend"><span className="v1">v1</span><span className="v2">v2</span><span className="err">기동 전인데 트래픽 받음</span></div>
        </>
      )}

      <p className="pg-note">{invalid ? '\u00a0' : cur?.note}</p>

      {!invalid && st.done && (
        <div className="pg-result" role="status">
          <p>
            {snaps.length - 1}단계 만에 v2로 바뀌었습니다. 정상적으로 트래픽을 받은 파드는 가장 적을 때 <b className={lowest < minAvail ? 'bad' : 'good'}>{lowest}개</b>였습니다.
            {totalErrors > 0 && <> 준비 안 된 파드로 간 트래픽이 <b className="bad">{totalErrors}번</b> 있었습니다.</>}
          </p>
          <p>
            {!probe ? 'readinessProbe가 없으면 쿠버네티스는 컨테이너가 뜨자마자 준비됐다고 보고 트래픽을 보냅니다. 앱이 아직 기동 중이라 이 요청들은 실패합니다.'
              : unavail === 0 ? 'maxUnavailable 0: 새 파드가 Ready가 된 다음에만 이전 파드를 내립니다. 느리지만 트래픽 받는 파드 수가 줄지 않습니다.'
              : `maxUnavailable ${unavail}: 이전 파드를 먼저 내려서 빨리 끝나지만, 그동안 트래픽을 받는 파드가 ${minAvail}개로 줄어듭니다.`}
          </p>
        </div>
      )}

      {!invalid && <Controls st={st} labels={snaps.slice(1).map((s) => s.note)} />}
    </div>
  );
}
