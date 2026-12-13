# -*- coding: utf-8 -*-
"""Dependency-free HTTP API and static server."""
import base64
import json
import mimetypes
import os
import re
import secrets
import threading
import time
import traceback
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import rooms as room_mod

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB_DIR = os.path.join(BASE_DIR, "web")
DATA_DIR = os.environ.get("SKYRACERS_DATA") or os.path.join(BASE_DIR, "data")
AVATAR_DIR = os.path.join(DATA_DIR, "avatars")
MAX_BODY = 1024 * 1024

mimetypes.add_type("application/javascript; charset=utf-8", ".js")
mimetypes.add_type("text/css; charset=utf-8", ".css")
mimetypes.add_type("image/svg+xml", ".svg")
mimetypes.add_type("image/webp", ".webp")

_RATE_LOCK = threading.Lock()
_RATE = {}
_RATE_LAST_PRUNE = 0.0


def _rate_limit(key, limit=30):
    global _RATE_LAST_PRUNE
    now = time.time()
    with _RATE_LOCK:
        if now - _RATE_LAST_PRUNE > 120:
            stale = [k for k, v in _RATE.items() if not v or now - v[-1] >= 60]
            for k in stale:
                del _RATE[k]
            _RATE_LAST_PRUNE = now
        bucket = [t for t in _RATE.get(key, []) if now - t < 60]
        if len(bucket) >= limit:
            _RATE[key] = bucket
            raise room_mod.RoomError(429, "操作太频繁，请稍后再试")
        bucket.append(now)
        _RATE[key] = bucket


class Handler(BaseHTTPRequestHandler):
    server_version = "FlightChess/3.0"
    protocol_version = "HTTP/1.1"

    def setup(self):
        super().setup()
        try:
            self.request.settimeout(15.0)
        except OSError:
            pass

    def log_message(self, fmt, *args):
        pass

    def _client_ip(self):
        peer = self.client_address[0]
        if peer in ("127.0.0.1", "::1"):
            xff = (self.headers.get("X-Forwarded-For") or "").split(",")[0].strip()
            if xff:
                return xff
            xri = (self.headers.get("X-Real-IP") or "").strip()
            if xri:
                return xri
        return peer

    def _send(self, status, body, content_type="application/json; charset=utf-8", cache=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        if cache:
            self.send_header("Cache-Control", cache)
        self.end_headers()
        if getattr(self, "_head_only", False):
            return
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _json(self, status, obj):
        body = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self._send(status, body, cache="no-store")

    def _error(self, status, message):
        self._json(status, {"ok": False, "error": message})

    def _body(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            raise room_mod.RoomError(400, "请求格式错误")
        if length > MAX_BODY:
            raise room_mod.RoomError(413, "请求过大")
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            raise room_mod.RoomError(400, "JSON 格式无效")
        if not isinstance(data, dict):
            raise room_mod.RoomError(400, "请求体必须是对象")
        return data

    def _player_token(self):
        return (self.headers.get("X-Player-Token") or "").strip()

    @staticmethod
    def _room_path(path):
        m = re.match(r"^/api/rooms/([A-Za-z0-9]{4,8})(?:/([a-z]+))?$", path)
        if not m:
            return None, None
        return m.group(1).upper(), m.group(2)

    @staticmethod
    def _dev_room_path(path):
        m = re.match(r"^/api/dev/rooms/([A-Za-z0-9]{4,8})/([a-z]+)$", path)
        if not m:
            return None, None
        return m.group(1).upper(), m.group(2)

    # ------------------------------------------------------------- GET
    def do_GET(self):
        path = urllib.parse.urlparse(self.path).path
        try:
            if path.startswith("/media/avatars/"):
                return self._avatar_file(path)
            if path.startswith("/api/"):
                return self._get_api(path)
            return self._static(path)
        except room_mod.RoomError as exc:
            return self._error(exc.status, exc.message)
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            return
        except Exception:
            traceback.print_exc()
            return self._error(500, "服务异常，请重试")

    def _get_api(self, path):
        if path == "/api/health":
            return self._json(200, {"ok": True, "version": "101.0.0.120", "time": time.time()})
        if path == "/api/stats":
            data = room_mod.MANAGER.public_stats()
            return self._json(200, {"ok": True, "stats": data})
        code, action = self._room_path(path)
        if code and action == "preview":
            return self._json(200, {"ok": True, "room": room_mod.MANAGER.preview(code)})
        if code and action is None:
            room = room_mod.MANAGER.state(self._player_token(), code)
            return self._json(200, {"ok": True, "room": room})
        raise room_mod.RoomError(404, "接口不存在")

    # ------------------------------------------------------------- POST
    def do_POST(self):
        path = urllib.parse.urlparse(self.path).path
        try:
            if not path.startswith("/api/"):
                raise room_mod.RoomError(404, "接口不存在")
            ip = self._client_ip()
            if path == "/api/avatar":
                _rate_limit("avatar:" + ip, 10)
            elif path == "/api/rooms":
                _rate_limit("create:" + ip, 20)
            return self._post_api(path, ip)
        except room_mod.RoomError as exc:
            return self._error(exc.status, exc.message)
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            return
        except Exception:
            traceback.print_exc()
            return self._error(500, "服务异常，请重试")

    def _post_api(self, path, ip):
        body = self._body()
        token = self._player_token()

        if path == "/api/avatar":
            return self._json(200, {"ok": True, **self._save_avatar(body.get("data") or "")})

        if path == "/api/rooms":
            result = room_mod.MANAGER.create(
                body.get("player_name"),
                body.get("avatar"),
                body.get("room_name"),
                body.get("max_players", 4),
                body.get("color"),
            )
            return self._json(200, {"ok": True, **result})

        if path == "/api/dev/rooms":
            result = room_mod.MANAGER.create_dev(body.get("max_players", 4))
            return self._json(200, {"ok": True, **result})

        dev_code, dev_action = self._dev_room_path(path)
        if dev_code and dev_action == "roll":
            room_mod.MANAGER.dev_roll(token, dev_code, body.get("dice"))
            return self._json(200, {"ok": True})
        if dev_code and dev_action == "setup":
            room = room_mod.MANAGER.dev_setup(token, dev_code, body.get("preset"))
            return self._json(200, {"ok": True, "room": room})

        code, action = self._room_path(path)
        if code and action == "join":
            result = room_mod.MANAGER.join(
                code, body.get("player_name"), body.get("avatar"), token or None, body.get("color")
            )
            return self._json(200, {"ok": True, **result})
        if code and action == "leave":
            room_mod.MANAGER.leave(token, code)
            return self._json(200, {"ok": True})
        if code and action == "color":
            room = room_mod.MANAGER.set_color(token, code, body.get("color"))
            return self._json(200, {"ok": True, "room": room})
        if code and action == "start":
            room_mod.MANAGER.start(token, code)
            return self._json(200, {"ok": True})
        if code and action == "roll":
            room_mod.MANAGER.roll(token, code)
            return self._json(200, {"ok": True})
        if code and action == "move":
            room_mod.MANAGER.move(token, code, body.get("plane"), body.get("mode"))
            return self._json(200, {"ok": True})
        if code and action == "auto":
            room = room_mod.MANAGER.set_auto(token, code, body.get("auto"))
            return self._json(200, {"ok": True, "room": room})
        if code and action == "chat":
            _rate_limit("chat:" + ip, 30)
            msg = room_mod.MANAGER.chat(token, code, body.get("text"), body.get("prop"), body.get("target"))
            return self._json(200, {"ok": True, "message": msg})
        if code and action == "reset":
            room = room_mod.MANAGER.reset(token, code)
            return self._json(200, {"ok": True, "room": room})
        if code and action == "endprompt":
            room = room_mod.MANAGER.respond_end_prompt(token, code, body.get("action"))
            return self._json(200, {"ok": True, "room": room})
        if code and action == "endvote":
            room = room_mod.MANAGER.cast_end_vote(token, code, bool(body.get("agree")))
            return self._json(200, {"ok": True, "room": room})
        raise room_mod.RoomError(404, "接口不存在")

    def do_HEAD(self):
        self._head_only = True
        self.do_GET()

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Allow", "GET, POST, OPTIONS")
        self.send_header("Content-Length", "0")
        self.end_headers()

    # ------------------------------------------------------------- avatars
    def _save_avatar(self, data):
        m = re.match(r"^data:image/(jpeg|png|webp);base64,([A-Za-z0-9+/=\s]+)$", data, re.S)
        if not m:
            raise room_mod.RoomError(400, "仅支持 JPEG、PNG、WebP")
        try:
            raw = base64.b64decode("".join(m.group(2).split()), validate=True)
        except Exception:
            raise room_mod.RoomError(400, "图片数据损坏")
        if len(raw) > 700 * 1024:
            raise room_mod.RoomError(413, "图片不能超过 700KB")
        ext = {"jpeg": "jpg", "png": "png", "webp": "webp"}[m.group(1)]
        if ext == "jpg" and not raw.startswith(b"\xff\xd8\xff"):
            raise room_mod.RoomError(400, "JPEG 校验失败")
        if ext == "png" and not raw.startswith(b"\x89PNG\r\n\x1a\n"):
            raise room_mod.RoomError(400, "PNG 校验失败")
        if ext == "webp" and not (raw.startswith(b"RIFF") and raw[8:12] == b"WEBP"):
            raise room_mod.RoomError(400, "WebP 校验失败")
        os.makedirs(AVATAR_DIR, exist_ok=True)
        name = secrets.token_hex(12) + "." + ext
        with open(os.path.join(AVATAR_DIR, name), "wb") as fh:
            fh.write(raw)
        return {"url": "/media/avatars/" + name}

    def _avatar_file(self, path):
        name = path.rsplit("/", 1)[-1]
        if not re.match(r"^[A-Za-z0-9_.-]{1,80}$", name):
            raise room_mod.RoomError(404, "文件不存在")
        target = os.path.abspath(os.path.join(AVATAR_DIR, name))
        if os.path.commonpath([target, os.path.abspath(AVATAR_DIR)]) != os.path.abspath(AVATAR_DIR):
            raise room_mod.RoomError(404, "文件不存在")
        if not os.path.isfile(target):
            raise room_mod.RoomError(404, "文件不存在")
        ctype = mimetypes.guess_type(target)[0] or "application/octet-stream"
        with open(target, "rb") as fh:
            body = fh.read()
        self._send(200, body, ctype, "public, max-age=604800")

    # ------------------------------------------------------------- static
    def _static(self, path):
        if path in ("", "/"):
            path = "/index.html"
        rel = urllib.parse.unquote(path).lstrip("/")
        target = os.path.abspath(os.path.join(WEB_DIR, rel))
        if os.path.commonpath([target, os.path.abspath(WEB_DIR)]) != os.path.abspath(WEB_DIR):
            raise room_mod.RoomError(404, "页面不存在")
        if os.path.isdir(target):
            target = os.path.join(target, "index.html")
        if not os.path.isfile(target):
            if "." not in rel:
                target = os.path.join(WEB_DIR, "index.html")
            else:
                raise room_mod.RoomError(404, "页面不存在")
        with open(target, "rb") as fh:
            body = fh.read()
        ctype = mimetypes.guess_type(target)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
            if "charset" not in ctype:
                ctype += "; charset=utf-8"
        cache = "no-cache, must-revalidate"
        if target.endswith((".png", ".jpg", ".jpeg", ".svg", ".webp", ".woff2")):
            cache = "public, max-age=86400"
        self._send(200, body, ctype, cache)


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def _ticker():
    while True:
        time.sleep(1.0)
        try:
            room_mod.MANAGER.tick()
        except Exception:
            traceback.print_exc()


def _avatar_cleaner():
    while True:
        try:
            now = time.time()
            if os.path.isdir(AVATAR_DIR):
                for name in os.listdir(AVATAR_DIR):
                    path = os.path.join(AVATAR_DIR, name)
                    if os.path.isfile(path) and now - os.path.getmtime(path) > 7 * 86400:
                        os.remove(path)
        except Exception:
            traceback.print_exc()
        time.sleep(6 * 3600)


def main(host="127.0.0.1", port=8000):
    os.makedirs(DATA_DIR, exist_ok=True)
    thread = threading.Thread(target=_ticker, name="room-ticker", daemon=True)
    thread.start()
    cleaner = threading.Thread(target=_avatar_cleaner, name="avatar-cleaner", daemon=True)
    cleaner.start()
    httpd = Server((host, port), Handler)
    print("Flight Chess listening on http://%s:%d" % (host, port), flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("bye", flush=True)
    finally:
        httpd.server_close()
