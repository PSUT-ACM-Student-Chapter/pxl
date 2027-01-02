# PXL Bootable Live Linux USB (Zero-Trust Lab Judge Node)

Bypass **every** host OS restriction on locked-down university lab PCs (AppLocker, no admin/`sudo`, no WSL2, no Docker, missing compilers, blocked downloads) without modifying the lab PC's hard drive — while getting **full `ioi/isolate` + cgroups v2 sandboxing**.

## How It Works
- A standard 16+ GB USB 3.0 flash drive runs **Ventoy** + an **Ubuntu 24.04 Live ISO** + a persistent `ext4` overlay (`ventoy/pxl-persistence.dat`, label `casper-rw`).
- You provision it **once** (online, ~5 minutes): `provision-live-node.sh` permanently bakes `ioi/isolate` (setuid), `g++`, `openjdk-21`, `python3`, precompiled C++ `bits/stdc++.h.gch` (`/opt/pxl-pch`), JVM CDS (`/opt/pxl-jvm/pxl.jsa`), static `pxl-worker`, and `pxl-live-worker.service` into the persistence image.
- On **contest day**, you drop a tiny `pxl-worker.env` file onto the USB data partition (editable from any Windows/macOS/Linux laptop!) and boot any lab PC from the USB stick. Within ~60 seconds, the PC auto-joins your Arena with a unique per-PC name (`pxl-live-<mac4>`) and RAM-backed CAS (`/var/lib/pxl-cas` on `tmpfs` when RAM ≥ 6 GB so USB 2.0 write speed never bottlenecks judging).

---

## Step 1: One-Time USB Preparation (~10 Minutes)

1. Flash **Ventoy** onto a 16+ GB USB 3.0 flash drive (enable Secure Boot Support in Ventoy options so university UEFI BIOSes boot cleanly).
2. Download **Ubuntu 24.04 Desktop ISO** (e.g. `ubuntu-24.04.2-desktop-amd64.iso`) and copy it to the root of the Ventoy drive.
3. Build the PXL Live USB payload + 4 GiB `casper-rw` persistence file directly onto the Ventoy USB:
   ```bash
   ./infra/live-usb/build-live-usb.sh \
     --target /media/$USER/Ventoy \
     --iso-name ubuntu-24.04.2-desktop-amd64.iso \
     --create-persistence-gb 4
   ```
   *(Optional: also add `--include-portable-lan ./dist/pxl-lan-portable` or `--include-lan-bundle ./pxl-lan-images.tar` to carry an offline LAN Arena on the exact same USB stick.)*
4. **Boot any PC with internet from the USB once:**
   - Select the Ubuntu ISO in Ventoy (it auto-selects `/ventoy/pxl-persistence.dat`).
   - Open a terminal and run:
     ```bash
     sudo /media/ubuntu/Ventoy/pxl-live/provision-live-node.sh
     ```
   - Verify `pxl-worker doctor` prints `[OK]` for `cgroups-v2`, `isolate`, `g++`, `python3`, `javac`, `java`, `cpp-pch`, and `java-cds`.
   - Shut down cleanly (`sudo poweroff`) so changes flush to `pxl-persistence.dat`.

> **Cloning for 5+ lab PCs:** Once provisioned, just copy the `ventoy/` and `pxl-live/` folders + Ubuntu ISO onto additional Ventoy USB sticks! No need to re-run `provision-live-node.sh`.

---

## Step 2: Contest-Day 60-Second Onboarding

1. In Arena **Admin Studio → Judge Workers & Queue → + Add Worker**, mint a **unique worker token per lab PC** (never reuse one `PXL_WORKER_TOKEN` across multiple simultaneous PCs, as each token maps 1:1 to a `judge_workers` row) and copy the **USB / Live .env** tab.
2. Save it as `pxl-live/pxl-worker.env` on that PC's USB stick (leave `PXL_WORKER_NAME` unset if you want each PC to auto-name as `pxl-live-<mac4>`).
3. Plug into any lab PC, press the boot menu key (`F12` / `F8` / `F2` / `Esc`), select the USB drive, and let it boot.
4. Check status if needed:
   ```bash
   sudo journalctl -u pxl-live-worker -f
   # Or run manually with a different config:
   sudo pxl-live-boot --config /path/to/pxl-worker.env
   ```

---

## Lab BIOS / Security Checklist
- **Does it touch the lab PC's Windows/Linux hard drive?** No. Everything runs from the USB + RAM (`tmpfs`). Pull the USB and reboot after the contest — the lab PC is 100% untouched.
- **Secure Boot:** Enable Ventoy's Secure Boot Support (Ubuntu's signed shim boots cleanly on almost all Dell/HP/Lenovo campus PCs).
- **BIOS USB-boot password lock:** If a lab's BIOS completely blocks booting from USB, use the host-OS Portable USB Kit (`infra/worker/run-usb.bat` / `run-usb.sh`) instead, or bring a committee laptop running `pxl-worker`.
