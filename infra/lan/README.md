# PXL Slim & Secure LAN Arena (`ARENA_PROFILE=lan-contest`)

Run a self-contained, zero-internet-required Arena node on any campus machine so a contest continues seamlessly even if campus internet drops or the Cloud VPS goes offline.

## What Makes LAN Mode Slim & Secure?
- **Strict route allowlist (`ARENA_PROFILE=lan-contest`):** Next.js `proxy.ts` immediately returns `404` for all non-contest pages and APIs (`/duels`, `/wrapped`, `/shop`, `/training`, `/forms`, `/api/discord/*`, `/api/cron/*`, etc.).
- **Optional single-contest lock (`LAN_CONTEST_SLUG`):** Locks the LAN box strictly to one contest slug.
- **No Tailscale, no Raft, no inbound firewall holes:** Syncs with Cloud Primary purely over outbound HTTPS using a scoped `lan_contest` node token minted in **Admin Studio → Cluster Topology & LAN Sync**. `PXL_PRIMARY_URL` and `PXL_NODE_TOKEN` authenticate against `/api/cluster/{snapshot,watermarks,merkle,events}` (exposed on both Cloud and LAN nodes for bidirectional or primary-to-replica event sync).
- **Works 100% offline:** Team QR codes (`/c/<shortCode>`), team username/password login, IDE Cockpit, live judging via local `pxl-worker` binaries, Judge Console, Scoreboard, and Balloon/Print runners all operate locally with zero external OAuth or internet dependency.

## Quick Start (5 Minutes Before Contest)
1. In Cloud Admin Studio → **Cluster Topology & LAN Sync**, click **Mint Node Token** (`Role: LAN Contest Node`).
2. On your campus LAN machine:
   ```bash
   chmod +x infra/lan/start-lan.sh
   ./infra/lan/start-lan.sh \
     --primary https://arena.psutacm.com \
     --contest <your-contest-slug> \
     --contest-id <your-contest-uuid> \
     --node-id <minted-node-id> \
     --token pxl_node_<your-token> \
     --domain arena-lan.local
   ```
   Pass the exact `--node-id` shown when minting the peer token in Cloud Admin Studio so Cloud and LAN share matching origin watermarks. When `--contest-id` is supplied, `start-lan.sh` automatically launches the lightweight `pxl-worker cluster-sync` sidecar (`~15 MB` image, `256 MB` RAM cap) to run continuous bidirectional HLC/Merkle event sync + 4-level CAS delta sync between Cloud Primary and LAN Arena (metrics at `http://127.0.0.1:8095/healthz`).
3. Point lab PC `pxl-worker` nodes at `--arenas https://arena-lan.local` (or run dual-target workers against both Cloud and LAN).
4. Optional HA: deploy a second LAN box with `keepalived.conf.sample` for automatic 2-second Virtual IP failover.

## Zero-Docker Portable USB Mode (Locked-Down PCs / Laptops Without Docker)
Build a self-contained USB folder containing Arena's standalone Next.js server + embedded PGlite Postgres + Drizzle migrations:
```bash
./infra/lan/build-portable-lan.sh --out-dir ./dist/pxl-lan-portable --bundle-current-node
```
Copy `dist/pxl-lan-portable` onto a flash drive and run directly with zero Docker and zero internet:
```bash
# Linux / macOS
PXL_NODE_TOKEN="pxl_node_<token>" bash ./start-portable-lan.sh --contest <slug> --primary https://arena.psutacm.com
```
```powershell
# Windows (PowerShell)
$env:PXL_NODE_TOKEN="pxl_node_<token>"; .\start-portable-lan.ps1 -Contest <slug> -Primary https://arena.psutacm.com
```

## Offline Docker Image Bundle (Docker Host Without Internet)
```bash
# Once while online: save postgres, caddy, and arena-lan into one USB tar archive
./infra/lan/start-lan.sh --save-bundle ./pxl-lan-images.tar

# On an offline campus PC with Docker:
./infra/lan/start-lan.sh --load-bundle ./pxl-lan-images.tar --contest <slug> --domain arena-lan.local
```
