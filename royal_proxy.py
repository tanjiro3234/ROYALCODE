#!/usr/bin/env python3
"""ROYALCODE web wrapper: reverse proxy + zip/file upload for OpenCode.

Based on OpenCode (MIT License, anomalyco/opencode). Not affiliated with
OpenCode/Anomaly. This wrapper only adds a same-origin upload page; uploaded
code is extracted to /tmp and is never executed by this server.
"""
import html
import http.client
import os
import re
import secrets
import select
import signal
import socket
import subprocess
import sys
import threading
import time
import zipfile
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

UPLOAD_ROOT = Path(os.environ.get("ROYAL_UPLOAD_ROOT", "/tmp/royal-uploads"))
MAX_UPLOAD_BYTES = 50 * 1024 * 1024
MAX_EXTRACTED_BYTES = 250 * 1024 * 1024
MAX_FILES = 5000
PORT = int(os.environ.get("PORT", "10000"))
UPSTREAM_PORT = int(os.environ.get("ROYAL_UPSTREAM_PORT", "4097" if PORT == 4096 else "4096"))
UPSTREAM_HOST = os.environ.get("ROYAL_UPSTREAM_HOST", "127.0.0.1")

HOP_HEADERS = {
    "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
    "te", "trailer", "trailers", "transfer-encoding", "upgrade",
    "host", "accept-encoding", "content-length",
}

BUTTON_JS = b"""
(function () {
  if (document.getElementById('royal-zip-upload')) return;
  var a = document.createElement('a');
  a.id = 'royal-zip-upload';
  a.href = '/royal-upload';
  a.textContent = '\\uD83D\\uDCE6 Zip upload';
  a.title = 'Zip / file upload kore project banan';
  a.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:2147483647;' +
    'background:#111;color:#fff;border:1px solid #555;border-radius:999px;' +
    'padding:9px 14px;font:600 13px system-ui,sans-serif;text-decoration:none;' +
    'box-shadow:0 4px 16px rgba(0,0,0,.35)';
  document.body.appendChild(a);
})();
"""

PAGE_STYLE = (
    "body{font-family:system-ui,sans-serif;background:#0b0b0f;color:#eee;"
    "margin:0;padding:24px}main{max-width:640px;margin:auto;background:#17171f;"
    "border:1px solid #333;border-radius:16px;padding:24px}"
    "input,button{width:100%;box-sizing:border-box;margin:10px 0;padding:13px;"
    "border-radius:10px;border:1px solid #444;background:#0f0f14;color:#eee}"
    "button{background:#f5c518;color:#111;font-weight:700;border:0;cursor:pointer}"
    "code{background:#000;padding:3px 7px;border-radius:6px;word-break:break-all}"
    "li{word-break:break-all}.warn{color:#ffd166}.err{color:#ff7b72}"
    "a{color:#8ab4ff}"
)


def page(title, body):
    return (
        "<!doctype html><html lang='bn'><head><meta charset='utf-8'>"
        "<meta name='viewport' content='width=device-width,initial-scale=1'>"
        f"<title>{html.escape(title)}</title><style>{PAGE_STYLE}</style></head>"
        f"<body><main>{body}</main></body></html>"
    ).encode()


def upload_page(error=""):
    err = f"<p class='err'>{html.escape(error)}</p>" if error else ""
    return page("ROYAL Zip Upload", f"""
<h1>📦 Zip / File Upload</h1>
<p>Royal, zip ba file dao — server-e khule project folder baniye dibo.</p>
{err}
<form method="post" action="/royal-upload" enctype="multipart/form-data">
<label>OpenCode password</label>
<input type="password" name="password" required autocomplete="current-password">
<label>Zip / file (max 50MB)</label>
<input type="file" name="files" multiple required>
<button type="submit">Upload koro</button>
</form>
<p class="warn">⚠️ Render free ghumiye gele / restart hole upload kora file muche jete pare.
Important code GitHub-e rakho.</p>
<p><a href="/">← OpenCode-e fire jao</a></p>
""")


def safe_stem(name):
    stem = Path(name).stem or "project"
    stem = re.sub(r"[^A-Za-z0-9._-]+", "-", stem).strip(".-_") or "project"
    return stem[:60]


def parse_multipart(body, content_type):
    m = re.search(r'boundary=(?:"([^"]+)"|([^;]+))', content_type or "")
    if not m:
        raise ValueError("Invalid upload form")
    boundary = (m.group(1) or m.group(2)).strip().encode()
    fields, files = {}, []
    for part in body.split(b"--" + boundary):
        if part in (b"", b"--", b"--\r\n", b"\r\n"):
            continue
        if part.startswith(b"\r\n"):
            part = part[2:]
        if part.endswith(b"\r\n"):
            part = part[:-2]
        if part.endswith(b"--"):
            part = part[:-2]
            if part.endswith(b"\r\n"):
                part = part[:-2]
        head, sep, data = part.partition(b"\r\n\r\n")
        if not sep:
            continue
        headers = head.decode("utf-8", "replace")
        disp = re.search(r'Content-Disposition:[^\r\n]*', headers, re.I)
        if not disp:
            continue
        name_m = re.search(r'name="([^"]*)"', disp.group(0))
        file_m = re.search(r'filename="([^"]*)"', disp.group(0))
        if not name_m:
            continue
        if file_m is not None:
            if file_m.group(1):
                files.append((Path(file_m.group(1).replace("\\", "/")).name, data))
        else:
            fields[name_m.group(1)] = data.decode("utf-8", "replace")
    return fields, files


def extract_zip(data, dest):
    import io
    count = 0
    total = 0
    names = []
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        infos = zf.infolist()
        if len(infos) > MAX_FILES:
            raise ValueError(f"Zip-e onek beshi file (max {MAX_FILES})")
        for info in infos:
            raw = info.filename.replace("\\", "/")
            if not raw or raw.endswith("/"):
                continue
            if raw.startswith("/") or re.match(r"^[A-Za-z]:", raw):
                raise ValueError("Zip-e unsafe path ache, upload bondho")
            parts = [p for p in raw.split("/") if p not in ("", ".")]
            if any(p == ".." for p in parts):
                raise ValueError("Zip-e unsafe path ache, upload bondho")
            mode = (info.external_attr >> 16) & 0o170000
            if mode == 0o120000:  # symlink
                raise ValueError("Zip-e symlink ache, upload bondho")
            count += 1
            total += info.file_size
            if total > MAX_EXTRACTED_BYTES:
                raise ValueError("Zip khulle 250MB-er beshi hobe, upload bondho")
            target = dest.joinpath(*parts)
            target.parent.mkdir(parents=True, exist_ok=True)
            with zf.open(info) as src, open(target, "wb") as out:
                while True:
                    chunk = src.read(1024 * 256)
                    if not chunk:
                        break
                    out.write(chunk)
            names.append("/".join(parts))
    if count == 0:
        raise ValueError("Zip khali / kono file nai")
    return names


def handle_upload(fields, files):
    expected = os.environ.get("OPENCODE_PASSWORD", "")
    given = fields.get("password", "")
    if not expected or not secrets.compare_digest(given, expected):
        raise PermissionError("Password bhul")
    if not files:
        raise ValueError("Kono file select kora hoy nai")
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    first = files[0][0]
    dest = UPLOAD_ROOT / f"{safe_stem(first)}-{stamp}"
    dest.mkdir(parents=True, exist_ok=False)
    all_names = []
    for filename, data in files:
        if filename.lower().endswith(".zip"):
            all_names.extend(extract_zip(data, dest))
        else:
            safe = re.sub(r"[^A-Za-z0-9._-]+", "-", filename).strip(".") or "file"
            (dest / safe).write_bytes(data)
            all_names.append(safe)
    # Flatten single top-level folder for the project path.
    entries = list(dest.iterdir())
    project = dest
    if len(entries) == 1 and entries[0].is_dir():
        project = entries[0]
    return project, all_names


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "RoyalProxy/1.0"

    def log_message(self, fmt, *args):
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    def send_bytes(self, code, body, content_type="text/html; charset=utf-8"):
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Connection", "close")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)
        self.close_connection = True

    def do_GET(self):
        self.route()

    def do_POST(self):
        self.route()

    def do_PUT(self):
        self.route()

    def do_PATCH(self):
        self.route()

    def do_DELETE(self):
        self.route()

    def do_HEAD(self):
        self.route()

    def do_OPTIONS(self):
        self.route()

    def route(self):
        path = urlparse(self.path).path
        if path == "/royal-upload.js" and self.command in ("GET", "HEAD"):
            self.send_bytes(200, BUTTON_JS, "application/javascript; charset=utf-8")
        elif path == "/royal-upload" and self.command in ("GET", "HEAD"):
            self.send_bytes(200, upload_page())
        elif path == "/royal-upload" and self.command == "POST":
            self.upload()
        elif (self.headers.get("Upgrade") or "").lower() == "websocket":
            self.websocket_proxy()
        else:
            self.proxy()

    def read_body(self, limit=None):
        length = int(self.headers.get("Content-Length") or 0)
        if limit is not None and length > limit:
            raise ValueError("Upload 50MB-er beshi, chhoto zip dao")
        if (self.headers.get("Transfer-Encoding") or "").lower() == "chunked":
            chunks = []
            total = 0
            while True:
                size = int(self.rfile.readline(65536).strip().split(b";")[0], 16)
                if size == 0:
                    self.rfile.readline(65536)
                    break
                total += size
                if limit is not None and total > limit:
                    raise ValueError("Upload 50MB-er beshi, chhoto zip dao")
                chunks.append(self.rfile.read(size))
                self.rfile.read(2)
            return b"".join(chunks)
        return self.rfile.read(length) if length else b""

    def upload(self):
        try:
            body = self.read_body(MAX_UPLOAD_BYTES + 1024 * 1024)
            fields, files = parse_multipart(body, self.headers.get("Content-Type"))
            if sum(len(d) for _, d in files) > MAX_UPLOAD_BYTES:
                raise ValueError("Upload 50MB-er beshi, chhoto zip dao")
            project, names = handle_upload(fields, files)
        except PermissionError as e:
            self.send_bytes(403, upload_page(str(e)))
            return
        except Exception as e:  # clear user-facing error, no stack trace
            self.send_bytes(400, upload_page(str(e) or "Upload hoy nai"))
            return
        shown = "".join(f"<li><code>{html.escape(n)}</code></li>" for n in names[:50])
        more = f"<p>…aro {len(names)-50}ta file</p>" if len(names) > 50 else ""
        self.send_bytes(200, page("Upload hoyeche", f"""
<h1>✅ Upload hoyeche, Royal!</h1>
<p>Project path:</p><p><code>{html.escape(str(project))}</code></p>
<h2>Ekhon ki korba</h2>
<ol>
<li><a href="/">OpenCode-e fire jao</a></li>
<li><b>Choose project</b>-e chap dao</li>
<li>Uporer project path-ta boshao / select koro</li>
<li>Chat-e <code>@filename</code> likhe file dakho</li>
</ol>
<h2>File ({len(names)}ta)</h2><ul>{shown}</ul>{more}
<p class="warn">⚠️ Render free ghumiye gele / restart hole ei file muche jete pare.
Important code GitHub-e rakho.</p>
"""))

    def proxy(self):
        try:
            body = self.read_body()
        except Exception:
            self.send_bytes(400, b"Bad request", "text/plain")
            return
        headers = {k: v for k, v in self.headers.items()
                   if k.lower() not in HOP_HEADERS}
        headers["Host"] = f"{UPSTREAM_HOST}:{UPSTREAM_PORT}"
        headers["Connection"] = "close"
        if body or self.command in ("POST", "PUT", "PATCH"):
            headers["Content-Length"] = str(len(body))
        last_err = None
        for attempt in range(20):
            conn = http.client.HTTPConnection(UPSTREAM_HOST, UPSTREAM_PORT, timeout=120)
            try:
                conn.request(self.command, self.path, body=body or None, headers=headers)
                resp = conn.getresponse()
                break
            except OSError as e:
                last_err = e
                conn.close()
                time.sleep(0.5)
        else:
            self.send_bytes(502, page("Wait koro",
                "<h1>⏳ OpenCode start hocche</h1><p>Royal, ektu pore refresh koro.</p>"))
            sys.stderr.write(f"upstream error: {last_err}\n")
            return
        ctype = (resp.getheader("Content-Type") or "").lower()
        is_html = "text/html" in ctype and self.command == "GET"
        self.send_response(resp.status, resp.reason)
        for k, v in resp.getheaders():
            lk = k.lower()
            if lk in HOP_HEADERS or lk == "content-length":
                continue
            self.send_header(k, v)
        self.send_header("Connection", "close")
        if is_html:
            data = resp.read()
            script = b'<script src="/royal-upload.js" defer></script>'
            if b"royal-upload.js" not in data:
                if b"</body>" in data:
                    data = data.replace(b"</body>", script + b"</body>", 1)
                else:
                    data += script
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        else:
            length = resp.getheader("Content-Length")
            if length:
                self.send_header("Content-Length", length)
            self.end_headers()
            if self.command != "HEAD":
                while True:
                    chunk = resp.read(65536)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    self.wfile.flush()
        conn.close()
        self.close_connection = True

    def websocket_proxy(self):
        try:
            upstream = socket.create_connection((UPSTREAM_HOST, UPSTREAM_PORT), timeout=30)
        except OSError:
            self.send_bytes(502, b"Upstream unavailable", "text/plain")
            return
        lines = [f"{self.command} {self.path} HTTP/1.1"]
        for k, v in self.headers.items():
            if k.lower() == "host":
                v = f"{UPSTREAM_HOST}:{UPSTREAM_PORT}"
            lines.append(f"{k}: {v}")
        upstream.sendall(("\r\n".join(lines) + "\r\n\r\n").encode("latin-1"))
        client = self.connection
        sockets = [client, upstream]
        try:
            while True:
                readable, _, _ = select.select(sockets, [], [], 300)
                if not readable:
                    break
                for sock in readable:
                    data = sock.recv(65536)
                    if not data:
                        raise ConnectionError
                    (upstream if sock is client else client).sendall(data)
        except OSError:
            pass
        finally:
            upstream.close()
            self.close_connection = True


def main():
    child = None
    if os.environ.get("ROYAL_START_OPENCODE") == "1":
        child = subprocess.Popen([
            "opencode", "serve", "--hostname", "127.0.0.1",
            "--port", str(UPSTREAM_PORT),
        ])

        def stop(signum, frame):
            if child.poll() is None:
                child.terminate()
            raise SystemExit(0)

        signal.signal(signal.SIGTERM, stop)
        signal.signal(signal.SIGINT, stop)

        def watch():
            code = child.wait()
            sys.stderr.write(f"opencode exited {code}, shutting down\n")
            os._exit(code or 1)

        threading.Thread(target=watch, daemon=True).start()
    UPLOAD_ROOT.mkdir(parents=True, exist_ok=True)
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    sys.stderr.write(f"royal proxy on {PORT}, upstream {UPSTREAM_PORT}\n")
    server.serve_forever()


if __name__ == "__main__":
    main()
