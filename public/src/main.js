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
    if (!this.console) return;

    this.console.append(`${prefix} ${String(msg).replace(/\n/g, `\n${prefix} `)}\n`);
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

    // Detect an already jailbroken console before running the kernel exploit.
    fn.setuid = new NativeFunction(0x17, 'number');
    if (fn.setuid.invoke(0) === 0) {
      logger.info('System is ALREADY jailbroken!');
      if (typeof window.onExploitAlreadyDone === 'function') {
        window.onExploitAlreadyDone();
      }
      return;
    }

    await load_script('src/kernel.js');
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
    logger.info(`Loading standalone payload from ${payloadPath}...`);
    await load_bin(await load_file(payloadPath));
    logger.info(`Successfully injected payload ${payloadPath} !!`);
  } catch (e) {
    logger.error(`Standalone payload error: ${e.message}`);
    throw e;
  }
}

logger.init();
