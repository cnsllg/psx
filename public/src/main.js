// Forward browser logs to the local server so they survive a PS4 kernel panic
// (the on-screen console is lost when the console crashes).
// Set to false if synchronous logging changes the timing of the crash.
const REMOTE_LOG_SYNC = true;

function reportToServer(level, message, source = 'client') {
  try {
    const body = JSON.stringify({
      level: level,
      message: String(message),
      source: source,
      ts: new Date().toISOString(),
      ua: navigator.userAgent,
    });

    // Synchronous by default: guarantees the last log line reaches the server before a crash.
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/__debug/log', REMOTE_LOG_SYNC);
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.send(body);
  } catch (_) {
    // Logging must never break the exploit chain.
  }
}

const logger = {
  verbose: true, // enable for debug logs

  init() {
    this.console = document.getElementById('console');
  },
  info(msg) {
    this.log('[+]', `${msg}`);
  },
  error(msg) {
    this.log('[-]', `${msg}`);
  },
  debug(msg) {
    if (this.verbose) this.log('[*]', `${msg}`);
  },
  log(prefix, msg) {
    const text = `${prefix} ${String(msg).replace(/\n/g, `\n${prefix} `)}`;
    reportToServer(prefix === '[-]' ? 'error' : prefix === '[*]' ? 'debug' : 'info', text, 'js');

    if (!this.console) return;
    this.console.append(`${text}\n`);
    this.console.scrollTop = this.console.scrollHeight;
  },
};

window.onerror = function (message, source, line, column, error) {
  let msg = message;

  if (error && error.stack) {
    msg += `\n${error.stack}`;
  } else {
    msg += `\n@${source}:${line}:${column}`;
  }

  logger.error(msg);
  return true;
};

window.onunhandledrejection = function (event) {
  const err = event.reason;

  let msg = err && err.message ? err.message : String(err);

  if (err && err.stack) {
    msg += `\n${err.stack}`;
  }

  logger.error(msg);
};

function load_script(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = resolve;
    script.onerror = () => {
      reject(new Error(`Failed to load script: ${src}`));
    };
    document.head.appendChild(script);
  });
}

async function load_file(src) {
  const res = await fetch(src);

  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${src}`);
  }

  const buf = await res.arrayBuffer();
  return new Uint8Array(buf);
}

// kernel.js defines PAGE_SIZE, PROT_*/MAP_* and the fn.* syscall wrappers that
// load_bin() and the binloader sender need. It must be present on the
// already-jailbroken path too.
let kernelScriptLoaded = false;
async function ensure_kernel_script() {
  if (kernelScriptLoaded) return;
  await load_script('src/kernel.js');
  kernelScriptLoaded = true;
}

const BINLOADER_PORT = 9090;
const BINLOADER_ATTEMPTS = 3;

function binloader_available() {
  return kernelScriptLoaded &&
    typeof fn !== 'undefined' && typeof fn.connect !== 'undefined' &&
    typeof mem !== 'undefined' && typeof arw !== 'undefined';
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function binloader_error_detail() {
  try {
    const errno = arw.view(fn._error.invoke()).getInt32(0, true);
    let name = '';
    try {
      name = String.from(fn._strerror.invoke(errno));
    } catch (_) {
      // strerror is best-effort; errno alone is still useful.
    }
    return ` errno=${errno}${name ? ` ${name}` : ''}`;
  } catch (_) {
    return '';
  }
}

// Raw TCP delivery to GoldHEN/nexHEN binloader on 127.0.0.1:9090.
// No XHR, no mixed-content, no WebKit network stack.
function send_to_binloader_once(data) {
  const sockaddr = mem.alloc(16);
  let fd = -1;

  try {
    const view = arw.view(sockaddr);
    for (let i = 0; i < 16; i++) view.setUint8(i, 0, true);
    view.setUint8(0, 16, true);                   // sin_len = sizeof(sockaddr_in)
    view.setUint8(1, 2, true);                    // sin_family = AF_INET
    view.setUint16(2, BINLOADER_PORT, false);     // network byte order: 23 82
    view.setUint8(4, 127, true);                  // 127.0.0.1
    view.setUint8(5, 0, true);
    view.setUint8(6, 0, true);
    view.setUint8(7, 1, true);

    const check = arw.view(sockaddr);
    const bytes = [];
    for (let i = 0; i < 8; i++) bytes.push(check.getUint8(i, true).toString(16).padStart(2, '0'));
    logger.debug(`[binloader] sockaddr=${bytes.join(' ')}`);

    logger.debug(`[binloader] syscall connect id=98 addr=${fn.connect.addr}`);
    fd = fn.socket.invoke(2, 1, 0);               // AF_INET, SOCK_STREAM
    if (fd === -1) {
      throw new Error(`Unable to create socket !!${binloader_error_detail()}`);
    }
    logger.debug(`[binloader] fd=${fd}`);

    const rc = fn.connect.invoke(fd, sockaddr, 16);
    if (rc !== 0) {
      throw new Error(
        `connect to 127.0.0.1:${BINLOADER_PORT} failed (${rc})${binloader_error_detail()}`,
      );
    }
    logger.debug('[binloader] connect ok');

    const base = data.buffer.data();
    let offset = 0;
    while (offset < data.length) {
      const written = fn.write.invoke(fd, base.add(offset), data.length - offset);
      if (written.eq(-1)) {
        throw new Error('write to binloader failed (ENOMEM)');
      }
      const count = written.i;
      if (count <= 0) {
        throw new Error('binloader closed the connection early');
      }
      offset += count;
    }

    logger.info(`[binloader] wrote ${offset}/${data.length} bytes to 127.0.0.1:${BINLOADER_PORT}`);
    return offset;
  } finally {
    if (fd !== -1) {
      try {
        fn.close.invoke(fd);
      } catch (_) {
        // Never mask the original error with a cleanup failure.
      }
    }
    mem.free(sockaddr);
  }
}

async function send_to_binloader(data) {
  let lastError = null;

  for (let attempt = 1; attempt <= BINLOADER_ATTEMPTS; attempt++) {
    try {
      return send_to_binloader_once(data);
    } catch (e) {
      lastError = e;
      logger.debug(`[binloader] attempt ${attempt}/${BINLOADER_ATTEMPTS} failed: ${e.message}`);
      if (attempt < BINLOADER_ATTEMPTS) await sleep(700);
    }
  }

  throw lastError;
}

// wobkot supports PS4 9.00 - 14.02 (afterglow) only in this build.
function check_firmware() {
  if (version.console !== 4) {
    throw new Error(`PS${version.console} is not supported by this build !!`);
  }

  if (version.major < 9 || version.major > 14 || (version.major === 14 && version.minor > 2)) {
    throw new Error(`${version} is not supported (needs PS4 9.00 - 14.02) !!`);
  }
}

async function doJb() {
  try {
    logger.init();

    await load_script('src/misc.js');

    version.init();
    check_firmware();

    await load_script('src/ps4/impl.js');
    await load_script('src/userland.js');
    await userland_main();

    await ensure_kernel_script();

    // Detect an already jailbroken console before running the kernel exploit.
    fn.setuid = new NativeFunction(0x17, 'number');
    if (fn.setuid.invoke(0) === 0) {
      logger.info('System is ALREADY jailbroken!');
      if (typeof window.onExploitAlreadyDone === 'function') {
        window.onExploitAlreadyDone();
      }
      return;
    }

    await kernel_main();

    logger.info('===END===');
    if (typeof window.onExploitSuccess === 'function') {
      window.onExploitSuccess();
    }
  } catch (e) {
    logger.error(e.message);
    logger.error(e.stack);
    if (typeof window.onExploitFail === 'function') {
      window.onExploitFail(e.message || 'Execution error');
    }
  }
}

async function run_standalone_payload(payloadPath) {
  try {
    logger.info(`Loading payload from ${payloadPath}...`);
    const bytes = await load_file(payloadPath);

    const isHen = typeof window.isHenPayloadPath === 'function' &&
      window.isHenPayloadPath(payloadPath);

    // HEN must be injected directly: the binloader does not exist until it runs.
    if (!isHen && binloader_available()) {
      try {
        await send_to_binloader(bytes);
        logger.info(`Delivered ${payloadPath} via binloader (127.0.0.1:${BINLOADER_PORT}) !!`);
        return;
      } catch (e) {
        logger.error(`[binloader] delivery failed for ${payloadPath}: ${e.message}`);

        const binloaderOnly = typeof window.isBinloaderOnly === 'function' &&
          window.isBinloaderOnly(payloadPath);
        if (binloaderOnly) {
          throw new Error(
            `Binloader unavailable for ${payloadPath}. Put vaf-install.zip in /data/vaf-install/ or USB/vaf-install/ and retry.`,
          );
        }

        logger.info('Falling back to direct WebKit injection...');
      }
    }

    await load_bin(bytes);
    logger.info(`Successfully injected payload ${payloadPath} !!`);
  } catch (e) {
    logger.error(`Standalone payload error: ${e.message}`);
    throw e;
  }
}

logger.init();
