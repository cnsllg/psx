#!/usr/bin/env python3
"""Local HTTPS server for the PS4 (afterglow) exploit with full debug logging.

Usage:
    python3 host.py

Logs are written to BOTH the terminal and ./server.log (line-buffered,
flushed immediately) so they can be read after a PS4 kernel panic.

Endpoints:
    GET  /...            -> static files from ./public
    POST /__debug/log    -> browser/client log forwarding (JSON)
    OPTIONS /__debug/log -> CORS preflight
"""

import http.server
import json
import os
import ssl
import sys
import threading
import time
import traceback
from datetime import datetime

BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(BASE, "public")
CERT = os.path.join(BASE, "localhost.pem")
LOG_FILE = os.path.join(BASE, "server.log")
HOST = os.environ.get("PSX_HOST", "0.0.0.0")
PORT = int(os.environ.get("PSX_PORT", "443"))
MAX_LOG_BYTES = 64 * 1024

LOG_LOCK = threading.Lock()
STARTED_AT = time.time()


def timestamp():
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S.%f")[:-3]


def write_log(line):
    """Write one log line to server.log and stdout, flushing immediately."""
    line = str(line).rstrip("\n")
    with LOG_LOCK:
        with open(LOG_FILE, "a", encoding="utf-8") as fh:
            fh.write(line + "\n")
            fh.flush()
        print(line, flush=True)


class DebugHandler(http.server.SimpleHTTPRequestHandler):
    """Serves ./public and records every request plus forwarded client logs."""

    server_version = "PsxDebug/1.0"
    sys_version = ""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    # ------------------------------------------------------------------
    # Request logging
    # ------------------------------------------------------------------
    def log_request(self, code="-", size="-"):
        # Logging is done in send_response() where the status code is known.
        pass

    def log_message(self, fmt, *args):
        # Used by log_error() (broken pipes, bad requests, etc.).
        try:
            msg = fmt % args
        except Exception:
            msg = fmt
        write_log(f"[{timestamp()}] SERVER peer={self.client_address[0]}:{self.client_address[1]} {msg}")

    def send_response(self, code, message=None):
        super().send_response(code, message)
        ua = self.headers.get("User-Agent", "-")
        ref = self.headers.get("Referer", "-")
        lang = self.headers.get("Accept-Language", "-")
        ctype = self.headers.get("Content-Type", "-")
        length = self.headers.get("Content-Length", "-")
        write_log(
            f"[{timestamp()}] REQUEST peer={self.client_address[0]}:{self.client_address[1]} "
            f"{self.command} {self.path} -> {code} "
            f"ua={ua!r} referer={ref!r} lang={lang!r} content-type={ctype!r} content-length={length}"
        )

    def end_headers(self):
        # Always fetch fresh assets while debugging (defeats browser/PS4 HTTP cache).
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        # Allow the same-origin (and cross-origin) log collector to work in every browser.
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        super().end_headers()

    def handle_one_request(self):
        try:
            super().handle_one_request()
        except (ConnectionResetError, BrokenPipeError):
            # The PS4 can vanish mid-request when it panics; record that.
            write_log(f"[{timestamp()}] CLIENT-DISCONNECT peer={self.client_address[0]}:{self.client_address[1]} (connection reset / broken pipe)")
        except Exception:
            write_log(f"[{timestamp()}] HANDLER-ERROR peer={self.client_address[0]}\n{traceback.format_exc().rstrip()}")

    # ------------------------------------------------------------------
    # Client (browser) log collector
    # ------------------------------------------------------------------
    def do_OPTIONS(self):
        self.send_response(204)
        self.end_headers()

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        if path != "/__debug/log":
            self.send_error(404, "Not Found")
            return

        try:
            length = int(self.headers.get("Content-Length", 0))
        except (TypeError, ValueError):
            length = 0
        if length <= 0:
            self._json_response({"ok": True, "ignored": "empty body"})
            return
        if length > MAX_LOG_BYTES:
            write_log(f"[{timestamp()}] CLIENT-LOG-WARN body too large ({length} bytes), rejected")
            self._json_response({"ok": False, "error": "payload too large"}, 413)
            return

        raw = self.rfile.read(length)
        try:
            payload = json.loads(raw.decode("utf-8", "replace"))
        except Exception as exc:
            write_log(f"[{timestamp()}] CLIENT-LOG-RAW peer={self.client_address[0]} decode_error={exc}: {raw[:MAX_LOG_BYTES]!r}")
            self._json_response({"ok": True})
            return

        entries = payload if isinstance(payload, list) else [payload]
        for entry in entries:
            if isinstance(entry, dict):
                level = str(entry.get("level", "info")).upper()
                source = str(entry.get("source", "client"))
                message = entry.get("message", entry.get("msg", ""))
                client_ts = entry.get("ts", "")
                extra = f" client_ts={client_ts}" if client_ts else ""
                write_log(f"[{timestamp()}] CLIENT peer={self.client_address[0]} [{level}] ({source}) {message}{extra}")
            else:
                write_log(f"[{timestamp()}] CLIENT peer={self.client_address[0]} {entry!r}")
        self._json_response({"ok": True, "count": len(entries)})

    def _json_response(self, obj, code=200):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass


def main():
    if not os.path.isfile(CERT):
        write_log(f"[{timestamp()}] FATAL certificate not found: {CERT}")
        sys.exit(1)

    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(CERT)

    httpd = http.server.HTTPServer((HOST, PORT), DebugHandler)
    httpd.socket = context.wrap_socket(httpd.socket, server_side=True)

    write_log("=" * 78)
    write_log(f"[{timestamp()}] SERVER-START url=https://{HOST}:{PORT}/ root={ROOT} cert={CERT} log={LOG_FILE}")
    write_log(f"[{timestamp()}] SERVER-START client log endpoint: POST /__debug/log")
    write_log("=" * 78)

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        write_log(f"[{timestamp()}] SERVER-STOP keyboard interrupt (uptime={time.time() - STARTED_AT:.1f}s)")
    finally:
        httpd.server_close()
        write_log(f"[{timestamp()}] SERVER-STOP socket closed")


if __name__ == "__main__":
    main()
