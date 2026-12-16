'use strict';
// ccd rdp …: one-click RDP over an SSH tunnel. The SSH connection uses this PC's own ssh config/keys.
module.exports = function cli(ctx) {
  const { api, die, flags, pos } = ctx;
  const R = '/api/plugins/remote-desktop';
  async function call(p, body) { const r = await api(p, body); if (r && r.error) die(r.error); return r; }

  async function run() {
    const sub = pos[1] || 'ls';

    if (sub === 'ls' || sub === 'list') {
      const r = await call(R);
      if (flags.json) return console.log(JSON.stringify(r, null, 1));
      if (!r.hosts.length) return console.log('등록된 호스트가 없습니다 — ccd rdp add --ssh <alias|user@host> [--label 이름] [--rdp-port 3389] [--user 사용자]');
      for (const h of r.hosts) {
        const s = r.status[h.id] || {};
        console.log(`${s.up ? '●' : '○'} ${h.id.padEnd(16)} ssh:${String(h.sshHost).padEnd(20)} rdp:${h.rdpHost}:${h.rdpPort}${s.up ? `  → 127.0.0.1:${s.localPort}` : ''}  ${h.label}`);
      }
      return;
    }
    if (sub === 'add') {
      if (!flags.ssh) die('usage: ccd rdp add --ssh <alias|user@host> [--label L] [--rdp-host localhost] [--rdp-port 3389] [--local-port N] [--user U] [--id ID]');
      const r = await call(`${R}/add`, { sshHost: flags.ssh, label: flags.label, rdpHost: flags['rdp-host'], rdpPort: flags['rdp-port'], localPort: flags['local-port'], rdpUser: flags.user, id: flags.id });
      return console.log(`추가됨: ${r.host.id}  ssh=${r.host.sshHost}  rdp=${r.host.rdpHost}:${r.host.rdpPort}${r.host.rdpUser ? `  user=${r.host.rdpUser}` : ''}`);
    }
    if (sub === 'rm' || sub === 'remove') { if (!pos[2]) die('usage: ccd rdp rm <id>'); await call(`${R}/remove`, { id: pos[2] }); return console.log(`삭제됨: ${pos[2]}`); }

    if (sub === 'connect') {
      const id = flags.id || pos[2];
      if (!id) die('usage: ccd rdp connect <id>');
      const r = await call(`${R}/connect`, { id });
      console.log(`연결됨: 127.0.0.1:${r.localPort}${r.already ? ' (이미 연결되어 있던 터널)' : ''}`);
      if (r.viewer && r.viewer.launched) console.log('mstsc를 실행했습니다.');
      else if (r.viewer) console.log(r.viewer.note || r.viewer.error || `RDP 클라이언트로 127.0.0.1:${r.localPort} 에 접속하세요.`);
      return;
    }
    if (sub === 'disconnect' || sub === 'stop') {
      const id = flags.id || pos[2];
      if (!id) die('usage: ccd rdp disconnect <id>');
      await call(`${R}/disconnect`, { id });
      return console.log(`끊김: ${id}`);
    }
    if (sub === 'status') {
      const r = await call(R);
      if (flags.json) return console.log(JSON.stringify(r.status, null, 1));
      if (!r.hosts.length) return console.log('등록된 호스트가 없습니다.');
      for (const h of r.hosts) { const s = r.status[h.id] || {}; console.log(`${s.up ? '● 연결됨' : '○ 해제'} ${h.id}${s.up ? `  127.0.0.1:${s.localPort}` : ''}`); }
      return;
    }

    die('ccd rdp ls | add --ssh <alias|user@host> | rm <id> | connect <id> | disconnect <id> | status');
  }
  // Return the command map; do NOT call run() here. The hub requires this module for EVERY ccd
  // invocation, so executing run() at load time hijacked every command (read/send/gpu run …).
  return { commands: { rdp: run } };
};
