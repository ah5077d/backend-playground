import { useEffect, useMemo, useState } from 'react';
import './pg.css';
import './jwt.css';

const enc = new TextEncoder();
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64urlJson = (obj: unknown) => b64url(enc.encode(JSON.stringify(obj)));
function decodePart(part: string): string {
  const s = part.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}
async function hs256(secret: string, data: string) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(data))));
}

const SERVER_SECRET = 'playground-server-secret';
const HEADER = { alg: 'HS256', typ: 'JWT' };

type Status = { sig: 'ok' | 'bad' | 'none'; exp: 'ok' | 'expired' | 'none' };

export default function JwtAnatomy() {
  const now = Math.floor(Date.now() / 1000);
  const [payloadText, setPayloadText] = useState(() => JSON.stringify({ sub: '1042', name: 'hanna', role: 'user', iat: now, exp: now + 3600 }, null, 2));
  const [signature, setSignature] = useState('');
  const [signedFor, setSignedFor] = useState('');
  const [verifySecret, setVerifySecret] = useState(SERVER_SECRET);
  const [expected, setExpected] = useState('');
  const [log, setLog] = useState('서버가 로그인한 사용자에게 토큰을 발급했습니다. 아래 버튼으로 토큰을 바꿔 보세요.');

  const parsed = useMemo(() => { try { return { ok: true as const, v: JSON.parse(payloadText) }; } catch { return { ok: false as const }; } }, [payloadText]);
  const headerPart = b64urlJson(HEADER);
  const payloadPart = parsed.ok ? b64urlJson(parsed.v) : '';
  const signingInput = `${headerPart}.${payloadPart}`;

  // 처음 한 번: 서버 키로 서명
  useEffect(() => {
    hs256(SERVER_SECRET, signingInput).then((sig) => { setSignature(sig); setSignedFor(signingInput); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!parsed.ok) return;
    hs256(verifySecret, signingInput).then(setExpected);
  }, [signingInput, verifySecret, parsed.ok]);

  const status: Status = {
    sig: !signature || !parsed.ok ? 'none' : expected === signature ? 'ok' : 'bad',
    exp: parsed.ok && typeof parsed.v.exp === 'number' ? (parsed.v.exp > now ? 'ok' : 'expired') : 'none',
  };
  const accepted = status.sig === 'ok' && status.exp !== 'expired';

  function editPayload(fn: (p: Record<string, unknown>) => void, msg: string) {
    if (!parsed.ok) return;
    const p = { ...parsed.v }; fn(p);
    setPayloadText(JSON.stringify(p, null, 2));
    setLog(msg);
  }
  async function resign(secret: string, msg: string) {
    const sig = await hs256(secret, signingInput);
    setSignature(sig); setSignedFor(signingInput); setLog(msg);
  }

  const token = `${headerPart}.${payloadPart}.${signature}`;
  const changedSinceSign = signedFor !== signingInput;

  return (
    <div className="pg jw not-content">
      <div className="jw-token pg-mono" aria-label="인코딩된 토큰">
        <span className="h">{headerPart}</span>.<span className="p">{payloadPart || '(JSON 오류)'}</span>.<span className={`s ${changedSinceSign ? 'stale' : ''}`}>{signature || '…'}</span>
      </div>

      <div className="jw-grid">
        <section className="jw-head">
          <h4><i className="h" />헤더</h4>
          <code className="pg-mono">{JSON.stringify(HEADER)}</code>
          <span className="jw-meta">서명 알고리즘과 타입. 이 데모의 서버는 HS256만 받습니다.</span>
        </section>
        <section>
          <h4><i className="p" />페이로드 <small>직접 고쳐도 됩니다</small></h4>
          <textarea className="pg-mono" spellCheck={false} value={payloadText} onChange={(e) => { setPayloadText(e.target.value); setLog('페이로드를 직접 고쳤습니다. 서명은 그대로입니다.'); }} rows={8} aria-label="페이로드 JSON" />
          {!parsed.ok && <p className="jw-err">JSON 형식이 아닙니다.</p>}
          {parsed.ok && 'exp' in parsed.v && typeof parsed.v.exp === 'number' && (
            <p className="jw-meta">만료 {new Date(parsed.v.exp * 1000).toLocaleString('ko-KR')}</p>
          )}
        </section>
        <section>
          <h4><i className="s" />서명 검증 <small>서버 쪽</small></h4>
          <label className="jw-secret">서버 비밀키
            <input className="pg-mono" value={verifySecret} onChange={(e) => setVerifySecret(e.target.value)} aria-label="검증에 쓰는 비밀키" />
          </label>
          <ul className="jw-checks">
            <li className={status.sig}>{status.sig === 'ok' ? '서명 일치' : status.sig === 'bad' ? '서명 불일치: 내용이 바뀌었거나 다른 키로 서명됨' : '확인 중'}</li>
            <li className={status.exp === 'expired' ? 'bad' : status.exp}>{status.exp === 'expired' ? '만료된 토큰' : status.exp === 'ok' ? '유효 기간 안' : 'exp 없음'}</li>
          </ul>
          <p className={`jw-verdict ${accepted ? 'ok' : 'bad'}`}>{accepted ? '서버가 이 토큰을 받아들입니다' : '서버가 401로 거절합니다'}</p>
        </section>
      </div>

      <div className="jw-actions">
        <button onClick={() => editPayload((p) => { p.role = 'admin'; }, '공격자가 role을 admin으로 바꿨습니다. 페이로드는 암호화가 아니라 인코딩이라 누구나 읽고 바꿀 수 있습니다. 하지만 서명을 다시 만들 수는 없습니다.')}>role을 admin으로 바꾸기</button>
        <button onClick={() => resign('i-guess-the-key', '공격자가 아무 키로 다시 서명했습니다. 서버 비밀키와 다르니 서명이 맞지 않습니다.')}>다른 키로 다시 서명</button>
        <button onClick={() => editPayload((p) => { p.exp = now - 60; }, 'exp를 1분 전으로 바꿨습니다. 서버 키로 다시 서명해도, 만료 시간이 지났으니 거절됩니다.')}>만료시키기</button>
        <button onClick={() => resign(SERVER_SECRET, '서버 비밀키로 다시 서명했습니다. 비밀키를 가진 서버만 할 수 있는 일입니다.')}>서버 키로 다시 서명</button>
        <button className="ghost" onClick={async () => {
          const p = { sub: '1042', name: 'hanna', role: 'user', iat: now, exp: now + 3600 };
          setPayloadText(JSON.stringify(p, null, 2)); setVerifySecret(SERVER_SECRET);
          const sig = await hs256(SERVER_SECRET, `${headerPart}.${b64urlJson(p)}`);
          setSignature(sig); setSignedFor(`${headerPart}.${b64urlJson(p)}`); setLog('처음 상태로 돌렸습니다.');
        }}>처음으로</button>
      </div>

      <p className="pg-note" aria-live="polite">{log}</p>

      <details className="jw-decode">
        <summary>다른 토큰 붙여 넣어 해독해 보기</summary>
        <Decoder />
      </details>
      <input type="hidden" value={token} readOnly />
    </div>
  );
}

function Decoder() {
  const [t, setT] = useState('');
  const parts = t.trim().split('.');
  let out: string | null = null;
  try {
    if (parts.length >= 2) out = `${JSON.stringify(JSON.parse(decodePart(parts[0])), null, 2)}\n\n${JSON.stringify(JSON.parse(decodePart(parts[1])), null, 2)}`;
  } catch { out = '해독할 수 없는 형식입니다.'; }
  return (
    <div className="jw-dec">
      <textarea className="pg-mono" rows={3} placeholder="eyJhbGciOi..." value={t} onChange={(e) => setT(e.target.value)} aria-label="해독할 토큰" />
      {out && <pre className="pg-mono">{out}</pre>}
      <p className="jw-meta">브라우저 안에서만 해독하고 어디로도 보내지 않습니다. 그래도 운영 환경의 실제 토큰은 붙여 넣지 마세요.</p>
    </div>
  );
}
