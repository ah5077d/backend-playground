import { useEffect, useState } from 'react';
import './pg.css';

export const Icon = {
  play: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.2v9.6L12.6 8z" /></svg>,
  pause: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 3h2.4v10H4.5zM9.1 3h2.4v10H9.1z" /></svg>,
  next: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 3.2v9.6L10 8zM11 3h1.8v10H11z" /></svg>,
  prev: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M12.5 3.2v9.6L6 8zM3.2 3H5v10H3.2z" /></svg>,
  reset: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3a5 5 0 1 1-4.6 3H5.2A3.4 3.4 0 1 0 8 4.6v2L4.8 4 8 1.4z" /></svg>,
};

/** 단계 재생 상태: 0 = 시작 전, total = 끝 */
export function useStepper(total: number, intervalMs = 900, deps: unknown[] = []) {
  const [shown, setShown] = useState(0);
  const [playing, setPlaying] = useState(false);
  // 모드가 바뀌면 "같은 렌더 안에서" 처음으로 되돌린다.
  // (effect로 되돌리면 한 번은 이전 단계 번호로 새 시나리오를 그려서, 단계 수가 줄어든 경우 화면이 깨진다)
  const key = JSON.stringify(deps);
  const [lastKey, setLastKey] = useState(key);
  let cur = shown;
  if (key !== lastKey) { setLastKey(key); setShown(0); setPlaying(false); cur = 0; }
  cur = Math.max(0, Math.min(total, cur));
  useEffect(() => {
    if (!playing) return;
    if (cur >= total) { setPlaying(false); return; }
    const t = window.setTimeout(() => setShown((n) => Math.min(total, n + 1)), intervalMs);
    return () => window.clearTimeout(t);
  }, [playing, cur, total, intervalMs]);
  return {
    shown: cur, playing: playing && key === lastKey, done: cur >= total, total,
    go: (n: number) => { setPlaying(false); setShown(Math.max(0, Math.min(total, n))); },
    toggle: () => { if (playing) setPlaying(false); else { if (cur >= total) setShown(0); setPlaying(true); } },
  };
}

export function Modes<T extends string>({ value, options, onChange, label }: {
  value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string;
}) {
  return (
    <div className="pg-modes" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Controls({ st, labels }: { st: ReturnType<typeof useStepper>; labels?: string[] }) {
  return (
    <div className="pg-controls">
      <button className="icon" onClick={() => st.go(0)} aria-label="처음으로" title="처음으로">{Icon.reset}</button>
      <button className="icon" onClick={() => st.go(st.shown - 1)} disabled={st.shown === 0} aria-label="이전 단계" title="이전 단계">{Icon.prev}</button>
      <button className="icon main" onClick={st.toggle} aria-label={st.playing ? '일시정지' : '재생'} title={st.playing ? '일시정지' : '재생'}>{st.playing ? Icon.pause : Icon.play}</button>
      <button className="icon" onClick={() => st.go(st.shown + 1)} disabled={st.done} aria-label="다음 단계" title="다음 단계">{Icon.next}</button>
      <div className="pg-track" role="group" aria-label="단계로 이동">
        {Array.from({ length: st.total }, (_, i) => (
          <button key={i} className={`tick ${i < st.shown ? 'past' : ''} ${i === st.shown - 1 ? 'now' : ''}`}
            onClick={() => st.go(i + 1)} aria-label={`${i + 1}단계${labels?.[i] ? `: ${labels[i]}` : ''}`} title={labels?.[i] ? `${i + 1}. ${labels[i]}` : `${i + 1}`} />
        ))}
      </div>
      <span className="pg-count">{st.shown}/{st.total}</span>
    </div>
  );
}
