# -*- coding: utf-8 -*-
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8899
BASE = "http://127.0.0.1:%d" % PORT
PNG_1PX = (
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk"
    "+A8AAQUBAScY42YAAAAASUVORK5CYII="
)


def call(method, path, body=None, token=None):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("X-Player-Token", token)
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", "replace")
        try:
            payload = json.loads(raw)
        except ValueError:
            payload = {"raw": raw}
        return exc.code, payload


class ServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        env = dict(os.environ)
        env["SKYRACERS_DATA"] = cls.tmp.name
        cls.proc = subprocess.Popen(
            [sys.executable, "app.py", "--host", "127.0.0.1", "--port", str(PORT)],
            cwd=ROOT,
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        for _ in range(80):
            try:
                status, _ = call("GET", "/api/health")
                if status == 200:
                    return
            except Exception:
                pass
            time.sleep(0.1)
        raise RuntimeError("server did not start")

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        try:
            cls.proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            cls.proc.kill()
        cls.tmp.cleanup()

    def make_room(self, name="host", max_players=2):
        status, data = call("POST", "/api/rooms", {
            "player_name": name,
            "avatar": "preset:pilot",
            "room_name": "test",
            "max_players": max_players,
        })
        self.assertEqual(status, 200, data)
        return data["code"], data["token"], data["room"]

    def test_01_health_avatar_and_private_rooms(self):
        status, _ = call("GET", "/api/health")
        self.assertEqual(status, 200)
        # Public room listing should not expose invite-only room codes
        status, _ = call("GET", "/api/rooms")
        self.assertEqual(status, 404)
        status, data = call("POST", "/api/avatar", {"data": "data:image/png;base64," + PNG_1PX})
        self.assertEqual(status, 200, data)
        self.assertTrue(data["url"].startswith("/media/avatars/"))
        status, _ = call("POST", "/api/avatar", {"data": "not-an-image"})
        self.assertEqual(status, 400)

    def test_02_room_join_colors_preview(self):
        code, host_token, room = self.make_room("Alice", 4)
        self.assertEqual(room["code"], code)
        status, data = call("GET", "/api/rooms/%s/preview" % code)
        self.assertEqual(status, 200)
        self.assertTrue(data["room"]["joinable"])
        status, data = call("POST", "/api/rooms/%s/join" % code, {"player_name": "Bob", "avatar": "preset:fox"})
        self.assertEqual(status, 200, data)
        bob = data["token"]
        status, _ = call("POST", "/api/rooms/%s/color" % code, {"color": "red"}, host_token)
        self.assertEqual(status, 200)
        status, _ = call("POST", "/api/rooms/%s/color" % code, {"color": "red"}, bob)
        self.assertEqual(status, 409)
        status, _ = call("POST", "/api/rooms/%s/color" % code, {"color": "blue"}, bob)
        self.assertEqual(status, 200)
        status, _ = call("GET", "/api/rooms/%s" % code, token="bad-token")
        self.assertEqual(status, 403)

    def test_03_play_and_progress(self):
        code, host, _ = self.make_room("PilotA", 2)
        status, data = call("POST", "/api/rooms/%s/join" % code, {"player_name": "PilotB", "avatar": "preset:bear"})
        self.assertEqual(status, 200, data)
        guest = data["token"]
        tokens = [host, guest]
        call("POST", "/api/rooms/%s/color" % code, {"color": "red"}, host)
        call("POST", "/api/rooms/%s/color" % code, {"color": "blue"}, guest)
        status, _ = call("POST", "/api/rooms/%s/start" % code, {}, host)
        self.assertEqual(status, 200)

        saw_runway_or_board = False
        max_version = 0
        for _ in range(120):
            status, data = call("GET", "/api/rooms/%s" % code, token=host)
            self.assertEqual(status, 200, data)
            game = data["room"]["game"]
            max_version = max(max_version, game["version"])
            if any(p["zone"] != "airport" for pl in game["players"] for p in pl["planes"]):
                saw_runway_or_board = True
                if max_version > 4:
                    break
            turn = game["turn"]
            token = tokens[turn]
            status, data = call("GET", "/api/rooms/%s" % code, token=token)
            game = data["room"]["game"]
            if game["turn"] != turn:
                time.sleep(0.05)
                continue
            if game["phase"] == "roll":
                status, _ = call("POST", "/api/rooms/%s/roll" % code, {}, token)
                self.assertEqual(status, 200)
            elif game["phase"] == "move":
                moves = game.get("moves") or []
                if moves:
                    status, _ = call("POST", "/api/rooms/%s/move" % code, {"plane": moves[0]["plane"]}, token)
                    self.assertEqual(status, 200)
                else:
                    time.sleep(0.25)
            time.sleep(0.01)
        self.assertTrue(saw_runway_or_board, "no plane ever left the airport")
        self.assertGreater(max_version, 3)


if __name__ == "__main__":
    unittest.main()
