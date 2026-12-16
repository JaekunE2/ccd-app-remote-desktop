# Changelog

## v1.0.0
- First release. One-click remote desktop over SSH: register a host by its SSH alias or `user@host`, press 연결, and the hub opens an `ssh -N -L <localPort>:<rdpHost>:<rdpPort>` tunnel, waits for the local port, and launches mstsc (Windows) against 127.0.0.1.
- 🖥 원격 데스크톱 sidebar view: add/remove hosts, connect/disconnect, live tunnel status.
- `ccd rdp` CLI (ls, add, connect, disconnect, status, rm).
- Uses this PC's own OpenSSH client and `~/.ssh/config` (ProxyJump supported); never manages keys. Host entries stay on this PC; the only listening socket is `127.0.0.1:<localPort>`, nothing is exposed to the internet.
- Settings: local port base, mstsc screen mode, resolution.
