# Remote Desktop (SSH) — one-click RDP over SSH for the Agent CLI Hub

Remote-control a Windows PC from the hub with **one click** — the RDP session is tunneled **over SSH**, so it works
through strict networks that block UDP and third-party remote-desktop relays, and **nothing is exposed to the internet**.

When you press **연결**, the hub opens

```
ssh -N -L <localPort>:<rdpHost>:<rdpPort> <sshHost>
```

waits until `127.0.0.1:<localPort>` accepts TCP, then (on Windows) launches **mstsc** against it with a pre-filled
`.rdp` file. The RDP traffic rides your existing SSH connection — including any `ProxyJump` in your ssh config — so a
single SSH hop is all the target needs to be reachable through.

This app **does not manage SSH keys or credentials**. It uses this PC's own OpenSSH client and `~/.ssh/config`
(`C:\Users\<you>\.ssh\config`): define the host there (alias, `ProxyJump`, `IdentityFile` as needed) and make sure
`ssh <host>` already works. Host entries you register are stored **only on this PC** (`data/plugins/remote-desktop/hosts.json`).

## Requirements

- An OpenSSH client on PATH (`ssh`). On Windows this is the built-in `C:\Windows\System32\OpenSSH\ssh.exe`.
- `ssh <host>` already works from this PC (alias / key / ProxyJump configured in `~/.ssh/config`).
- RDP enabled on the target Windows PC: `fDenyTSConnections = 0` and a user account **with a password**.
- To launch the viewer automatically, the hub host must be Windows (mstsc). On non-Windows the app still opens the
  tunnel and prints `127.0.0.1:<port>` for you to point any RDP client at.

## Install

1. In the hub App Store, install **Remote Desktop (SSH)** and restart the hub. A **🖥 원격 데스크톱** entry appears in the sidebar.

## One-click connect

In **🖥 원격 데스크톱**:

1. **호스트 추가** — enter the **SSH host** (an alias like `myhost`, or `user@192.168.0.10`), optionally a label, the
   **RDP host** (default `localhost` = the SSH target's own RDP), the **RDP port** (default `3389`) and an **RDP username**.
2. Press **연결**. The hub opens the SSH tunnel, waits for the local port, and launches mstsc. The dot turns green and
   the row shows the local address (`127.0.0.1:<port>`).
3. Press **끊기** to close the tunnel.

> The RDP target is resolved **from the SSH endpoint**. For the remote PC itself, keep `localhost:3389`. For a
> different PC on the SSH target's LAN, set the RDP host to that PC's address — the tunnel forwards to it from the hop.

## CLI

```
ccd rdp ls                                   # hosts + live tunnel status
ccd rdp add --ssh <alias|user@host> [--label L] [--rdp-host localhost] [--rdp-port 3389] [--local-port N] [--user U] [--id ID]
ccd rdp connect <id>                         # open tunnel + launch mstsc
ccd rdp disconnect <id>                      # close tunnel
ccd rdp status                               # which tunnels are up
ccd rdp rm <id>                              # forget a host
```

## Settings

| Setting | Meaning |
| --- | --- |
| `RDP_LOCAL_PORT_BASE` | Auto-assigned local tunnel ports start here (default `13389`). A host may pin its own `--local-port`. |
| `RDP_SCREEN_MODE` | mstsc screen mode written into the `.rdp` file: windowed (`1`) or fullscreen (`2`). |
| `RDP_SIZE` | Optional desktop size, e.g. `1600x1000`. Blank = mstsc default. |

## Notes & caveats

- RDP **locks the target's physical console** while connected — that is how Windows RDP works. The local screen shows
  the lock screen during the session.
- The tunnel is a child of the hub process; it dies if the SSH connection drops (target sleeps, network changes). Just
  press **연결** again — a new free local port is chosen automatically.
- The generated `.rdp` uses `authentication level:i:0` so the loopback certificate mismatch (expected, since you
  connect to `127.0.0.1`) does not raise a warning. Credentials are prompted by mstsc and are never stored by this app.
- Nothing is published to the internet: the only listening socket is `127.0.0.1:<localPort>` on this PC, forwarded
  through SSH to the target.
