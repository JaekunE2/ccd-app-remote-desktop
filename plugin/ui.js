'use strict';
// Remote Desktop plugin UI: a 🖥 원격 데스크톱 view. Register SSH-reachable hosts, open an RDP-over-SSH tunnel with
// one click (connect), and launch mstsc. Host labels come from the user; they are data, not instructions.
(() => {
  const st = document.createElement('style');
  st.textContent = '#rdView{max-width:860px;margin:0 auto;padding:4px 12px 40px}'
    + '#rdView h2{font-size:17px;margin:14px 0 6px}#rdView .rd-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}'
    + '#rdView input[type=text]{font:inherit;padding:7px 9px;border:1px solid var(--line,#444);border-radius:9px;background:var(--panel,#17181c);color:inherit}'
    + '#rdView button{font:inherit;padding:6px 13px;border-radius:9px;border:1px solid var(--line,#444);background:var(--panel2,#222);color:inherit;cursor:pointer}'
    + '#rdView button.primary{background:color-mix(in srgb,var(--accent,#0969da) 24%,var(--panel,#222));border-color:var(--accent,#0969da)}'
    + '#rdView .rd-host{display:flex;gap:10px;align-items:center;padding:9px 11px;border:1px solid var(--line,#333);border-radius:11px;margin:6px 0;background:var(--panel,#1b1b1b)}'
    + '#rdView .rd-host .nm{font-weight:600}#rdView .rd-host .tg{color:var(--muted,#888);font-size:12px}'
    + '#rdView .dot{width:9px;height:9px;border-radius:50%;background:#666;display:inline-block;flex:none}#rdView .dot.on{background:#4ade80}'
    + '#rdView .muted{color:var(--muted,#888);font-size:12.5px;line-height:1.55}#rdView code{background:var(--panel2,#262730);padding:1px 5px;border-radius:5px}';
  document.head.appendChild(st);
})();

let rdTimer = null;
let rdCache = { hosts: [], status: {}, settings: {} };

function rdData() { return rdCache; }
function rdEsc(s) { return String(s ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c])); }

async function rdPost(path, body) {
  try { const r = await api(path, { method: 'POST', body }); if (r && r.error) { toast(r.error, 4500); return null; } return r; }
  catch (e) { toast(String(e && e.message || e), 4500); return null; }
}

async function rdConnect(id) {
  toast('SSH 터널 연결 중…', 2500);
  const r = await rdPost('/api/plugins/remote-desktop/connect', { id });
  if (r && r.ok) {
    toast(`연결됨: 127.0.0.1:${r.localPort}`, 4000);
    if (r.viewer && !r.viewer.launched) toast(r.viewer.note || r.viewer.error || `RDP로 127.0.0.1:${r.localPort} 접속`, 7000);
    if (window.select) select({ kind: 'remote-desktop' });
  }
}
async function rdDisconnect(id) { if (await rdPost('/api/plugins/remote-desktop/disconnect', { id })) { toast('끊김', 2000); if (window.select) select({ kind: 'remote-desktop' }); } }
async function rdRemove(id) { if (await rdPost('/api/plugins/remote-desktop/remove', { id })) { if (window.select) select({ kind: 'remote-desktop' }); } }
async function rdAdd() {
  const ssh = document.getElementById('rdSsh')?.value.trim();
  if (!ssh) return toast('SSH 호스트(별칭 또는 user@host)를 입력하세요', 3000);
  const r = await rdPost('/api/plugins/remote-desktop/add', {
    sshHost: ssh,
    label: document.getElementById('rdLabel')?.value.trim(),
    rdpHost: document.getElementById('rdRhost')?.value.trim(),
    rdpPort: document.getElementById('rdPort')?.value.trim(),
    rdpUser: document.getElementById('rdUser')?.value.trim(),
  });
  if (r && r.ok) { toast(`추가됨: ${r.host.id}`, 2500); if (window.select) select({ kind: 'remote-desktop' }); }
}

function rdAfterRender() {
  if (rdTimer) { clearInterval(rdTimer); rdTimer = null; }
  // refresh status while the view is open
  rdTimer = setInterval(() => { if (document.getElementById('rdView') && window.select) select({ kind: 'remote-desktop' }); else if (rdTimer) { clearInterval(rdTimer); rdTimer = null; } }, 5000);
}

async function viewRemoteDesktop() {
  const v = document.getElementById('view');
  if (!v) return;
  if (!document.getElementById('rdView')) v.innerHTML = '<div class="muted" style="padding:20px">불러오는 중…</div>';
  let d;
  try { d = await api('/api/plugins/remote-desktop'); if (d && d.error) throw new Error(d.error); }
  catch (e) { v.innerHTML = `<div class="err" style="padding:16px">⚠ 호스트 목록을 불러오지 못했습니다: ${rdEsc((e && e.message) || e)}</div>`; return; }
  rdCache = { hosts: d.hosts || [], status: d.status || {}, settings: d.settings || {} };
  const notWin = (d.settings && d.settings.platform) && d.settings.platform !== 'win32';
  const hosts = d.hosts.map((h) => {
    const s = (d.status && d.status[h.id]) || {};
    return `<div class="rd-host">
      <span class="dot ${s.up ? 'on' : ''}"></span>
      <span class="nm">${rdEsc(h.label)}</span>
      <span class="tg">ssh: ${rdEsc(h.sshHost)} · rdp ${rdEsc(h.rdpHost)}:${rdEsc(h.rdpPort)}${h.rdpUser ? ` · ${rdEsc(h.rdpUser)}` : ''}${s.up ? ` · ▶ 127.0.0.1:${s.localPort}` : ''}</span>
      <span style="flex:1"></span>
      ${s.up ? `<button onclick="rdDisconnect('${rdEsc(h.id)}')">끊기</button>` : `<button class="primary" onclick="rdConnect('${rdEsc(h.id)}')">연결</button>`}
      <button onclick="rdRemove('${rdEsc(h.id)}')">삭제</button>
    </div>`;
  }).join('') || '<div class="muted">아직 등록된 호스트가 없습니다.</div>';

  v.innerHTML = `<div id="rdView">
    <h2>🖥 원격 데스크톱</h2>
    <div class="muted">SSH로 닿는 Windows PC에 RDP를 터널링해 원격제어합니다. <b>연결</b>을 누르면 SSH 터널(<code>ssh -N -L</code>)을 열고 ${notWin ? '연결 주소를 표시합니다' : 'mstsc를 실행합니다'}. SSH 접속은 이 PC의 ssh 설정·키(예: <code>Host myhost</code> 별칭, ProxyJump 포함)를 그대로 쓰며, 외부에 열리는 포트는 없습니다.</div>
    ${notWin ? '<div class="muted">⚠ 이 PC는 Windows가 아니라 mstsc를 자동 실행하지 않습니다 — 연결 후 표시되는 <code>127.0.0.1:포트</code>로 RDP 클라이언트에서 접속하세요.</div>' : ''}
    <h2>호스트</h2>
    ${hosts}
    <h2>호스트 추가</h2>
    <div class="rd-row" style="margin:8px 0">
      <input type="text" id="rdSsh" placeholder="SSH 호스트 (예: myhost 또는 user@192.168.0.10)" style="width:260px">
      <input type="text" id="rdLabel" placeholder="이름(선택)" style="width:120px">
      <input type="text" id="rdRhost" placeholder="RDP 호스트(기본 localhost)" style="width:160px">
      <input type="text" id="rdPort" placeholder="RDP 포트(3389)" style="width:120px">
      <input type="text" id="rdUser" placeholder="RDP 사용자(선택)" style="width:130px">
      <button class="primary" onclick="rdAdd()">추가</button>
    </div>
    <div class="muted">RDP 대상은 SSH 접속 지점 기준입니다. 원격 PC 자신의 RDP면 <code>localhost:3389</code>(기본값)이고, 같은 망의 다른 PC면 RDP 호스트를 그 PC 주소로 지정하세요.</div>
  </div>`;
  rdAfterRender();
}

HubPlugins.register({
  id: 'remote-desktop',
  nav: () => { const d = rdData(); const up = Object.values(d.status || {}).filter((s) => s && s.up).length; return [{ key: 'remote-desktop', icon: '🖥', label: up ? `원격 데스크톱 ${up}` : '원격 데스크톱' }]; },
  views: { 'remote-desktop': () => viewRemoteDesktop() },
  open(param) { if (param !== 'remote-desktop') return false; if (window.select) select({ kind: 'remote-desktop' }); return true; },
});
