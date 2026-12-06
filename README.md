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

After adding or changing files under `public/`, regenerate the manifest so
the browser caches the new files:

```sh
python3 generate_manifest.py
```

## Layout

| Path | Purpose |
| :--- | :------ |
| `public/index.html`, `public/includes/` | UI: firmware/chain status, start button, auto/instant mode, pass/fail counters, payload manager, console log. |
| `public/src/main.js` | Glues the UI to the wobkot flow: `doJb()` and `run_standalone_payload()`. |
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
