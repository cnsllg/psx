# PS4 Jailbreak (wobkot core)

Web-based jailbreak host for PlayStation 4. The exploit core comes from
[ufm42/wobkot](https://github.com/ufm42/wobkot), which replaced the old
CSSFontFace UAF userland with newer JSC bugs and adds support for current
firmwares. The original custom UI, offline caching and payload manager are
kept.

## Supported firmware

| Console | Firmware | Exploit | Kernel payload |
| :------ | :------- | :------ | :------------- |
| PS4     | 9.00 - 14.02 | afterglow | built-in |

* This build is **PS4 only**. PS5 support from upstream wobkot (3.00 - 13.60)
  is intentionally not included; it additionally requires user-provided
  `kexp.bin` and `elfldr.elf` blobs.
* Firmware not in the table is rejected with a clear error message. Older
  firmwares (6.00 - 8.50) need the original CSSFontFace exploit and are no
  longer part of this repository.
* Technical background for the original bug: <https://linearfox.com/blog/cssfontface-uaf-playstation>
* up-to-date offsets/gadgets live in `public/src/ps4/impl.js` (`impl_map`).

## How to use

1. Put your payload at `public/src/payload.bin`.
2. Start the HTTPS host (port 443):

   ```sh
   python3 host.py
   ```

3. In the PS4 browser, open `https://<PC_IP>`.
4. Wait for the offline cache to finish; then use **Jeilbrek** (or enable
   Auto / Instant mode). The chain is selected automatically from the
   console firmware.
5. Extra payloads placed in `public/src/payloads/*.bin` show up in the
   **Available Payloads** list and can be run after a successful jailbreak.

### HEN selection

The **Homebrew Enabler** section above the payload list picks exactly one HEN:

| Option | Payload file |
| :----- | :----------- |
| GoldHEN (default) | `public/src/payload.bin` (already included) |
| PS4HEN | `public/src/hen/ps4hen.bin` |
| nexHEN | `public/src/hen/nexhen.bin` |

**Auto Load HEN** is ON by default: at the end of a successful jailbreak
(after the kernel patches) the selected HEN is injected automatically. This
replaces the old hardcoded GoldHEN injection, so only one HEN ever runs. Turn
it OFF to skip HEN injection and use the **Load HEN** button manually after
the jailbreak succeeds. The choice and toggle are stored in `localStorage`
(`selectedHen`, `autoHen`).

### Payload delivery (HTTPS + syscall binloader)

The host stays **HTTPS-only**. Non-HEN payloads are not injected by WebKit.
They are sent over a raw TCP socket to the GoldHEN/nexHEN binloader on
`127.0.0.1:9090` using the syscall wrappers in `src/kernel.js`
(`socket`/`connect`/`write`/`close`, syscall 97/98/4/6). No XHR to the
binloader, so there is no mixed-content or CORS problem.

* HEN is always injected directly — the binloader does not exist before HEN
  runs.
* Delivery is retried 3 times (~700 ms apart) because GoldHEN may still be
  starting after auto-load.
* If the binloader is unreachable, ordinary payloads fall back to direct
  WebKit injection (`load_bin`). `vaf-install.bin` never falls back: it asks
  you to put `vaf-install.zip` in `/data/vaf-install/` or `USB:/vaf-install/`
  instead. This avoids the ~256 MB in-memory download that causes
  "There is not enough system memory".
* Every step is logged through `POST /__debug/log`, so `server.log` records
  socket creation, connect result, and bytes written even though the traffic
  itself never reaches `host.py`.

Syscall trampoline addresses are discovered at runtime by scanning
`libkernel` (`init_syscalls()` in `src/ps4/impl.js`), so the same syscall
numbers work across 9.00 - 14.02 without per-firmware address tables.

Bundled third-party payloads (downloaded from their official releases):

* PS4HEN `pre-release-main-189` `hen.bin` — <https://github.com/Scene-Collective/ps4-hen/releases/tag/pre-release-main-189> — sha256 `2de1daf69b84906ce0ef18a1d5a37c96b5ee37bd9d8d28027512e4789948a134` (latest release as of 2026-12-10)
* nexHEN v1.05 `nexHEN-PS4.bin` — <https://github.com/ItsJokerZz/nexHEN/releases/tag/v1.05> — sha256 `d871344be1fee78cf1318d1bf3b056080d3e19114a0626a44f4e63d57c8efd4f`
* vaf-install 1.3 `vaf-install.bin` — <https://github.com/TheVorkMan/vaf-install/releases/tag/1.3> — sha256 `48bd9f490928205b0a860cf3b46cde8615045ae3774681abe4beaf92c29ee640`
* fancontrol — `public/src/payloads/fancontrol.bin` — sha256 `c17d9ff18dbad6a951b0da00b0b6c1235faa4ca2aa78a34287082247297789c8` (no tagged upstream release; left as-is)

GoldHEN (`public/src/payload.bin`) is v2.4b18.10 — sha256
`c6329401d1810e16c84e6474ac30977dbdc951987c10cdb559370de7d59db0b0`, byte-for-byte
identical to the copy in
[WebKitty](https://github.com/ArabPixel/WebKitty/blob/main/includes/payloads/HEN/goldhen_v2.4b18.10.bin).
It is left unchanged: the newest tagged GitHub release is v2.4b18 (2024-10-28),
which predates Firmware 11.50+ and would be a downgrade for this host's
9.00 - 14.02 range. Later betas (v2.4b18.11 - .14) are distributed outside
GitHub releases, so they are not substituted here.

If a HEN file is missing, its option is disabled and auto load falls back to
GoldHEN with a warning in the console log.

After adding or changing files under `public/`, regenerate the manifest so
the browser caches the new files:

```sh
python3 generate_manifest.py
```

## Layout

| Path | Purpose |
| :--- | :------ |
| `public/index.html`, `public/includes/` | UI: firmware/chain status, start button, auto/instant mode, pass/fail counters, payload manager, console log. |
| `public/src/main.js` | Glues the UI to the wobkot flow: `doJb()`, `run_standalone_payload()`, and the syscall binloader sender. |
| `public/src/misc.js` | `version`, `BInt`, `Struct`, `NativeFunction`, `logger` helpers. |
| `public/src/userland.js` | JSC userland exploit: addrof/fakeobj, arbitrary R/W, ROP setup. |
| `public/src/ps4/impl.js` | Per-firmware offsets/gadgets (`impl_map`), kernel shellcode, `post_jailbreak()`, `load_bin()`. |
| `public/src/ps4/afterglow.js` | PS4 kernel exploit chain. |
| `public/src/kernel.js` | Kernel R/W (`KernelView`), process discovery, jailbreak routine. |
| `public/src/payload.bin` | Payload loaded after kernel patches. |
| `public/src/manifest.js`, `public/sw.js`, `public/cache.manifest` | Offline cache (AppCache on console, Service Worker on modern browsers). |
| `host.py`, `localhost.pem` | Local HTTPS server for the console browser. |
| `.github/workflows/deploy.yml` | Deploys `public/` to GitHub Pages. |

## Credits / references

* [ufm42/wobkot](https://github.com/ufm42/wobkot) - current exploit core.
* [ntfargo/CSSFontFace-Exploit](https://github.com/ntfargo/CSSFontFace-Exploit) - original project this repo was forked from.
* [psfree-lapse](https://github.com/Al-Azif/psfree-lapse), [PS5-Webkit-Execution](https://github.com/ChendoChap/PS5-Webkit-Execution), [afterglow-web](https://github.com/well0nez/afterglow-web).
* Research credits: Nathan Fargo, ufm42, Dr.Yenyen, AlAzif, synacktiv, ChendoChap and the WebKit/PS4 scene.
