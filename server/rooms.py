# -*- coding: utf-8 -*-
"""In-memory rooms for share-link flight chess."""
import re
import secrets
import threading
import time

from . import game as engine

LOCK = threading.RLock()
CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
NAME_MAX = 16
MAX_ROOMS = 200
AVATAR_RE = re.compile(r"^(preset:[a-z0-9_-]{1,24}|/media/avatars/[A-Za-z0-9_.-]{1,80})$")


class RoomError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message


class RoomManager:
    def __init__(self):
        self.rooms = {}

    @staticmethod
    def _now():
        return time.time()

    def _code(self):
        while True:
            code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(5))
            if code not in self.rooms:
                return code

    def _get(self, code):
        room = self.rooms.get((code or "").upper())
        if room is None:
            raise RoomError(404, "房间不存在")
        return room

    @staticmethod
    def _clean_name(value, label="昵称"):
        value = " ".join((value or "").split())
        if not value:
            raise RoomError(400, "%s不能为空" % label)
        if len(value) > NAME_MAX:
            raise RoomError(400, "%s最多 %d 字" % (label, NAME_MAX))
        if any(ord(ch) < 32 for ch in value):
            raise RoomError(400, "%s含非法字符" % label)
        return value

    @staticmethod
    def _clean_avatar(value):
        value = (value or "").strip()
        if not value:
            return "preset:pilot"
        if len(value) > 500 or not AVATAR_RE.match(value):
            raise RoomError(400, "头像格式无效")
        return value

    @staticmethod
    def _member(room, token):
        if not token:
            return None
        return next((p for p in room["players"] if secrets.compare_digest(p["token"], token)), None)

    def _touch_active(self, room, player):
        """Called on real user actions: marks active and cancels auto mode."""
        now = self._now()
        room["last_active"] = now
        player["last_seen"] = now
        player["auto"] = False
        player["left"] = False

    def _mark_seen(self, room, player):
        """Called on read-only polling: updates presence without undoing leave or keeping idle rooms alive."""
        if not player.get("left"):
            player["last_seen"] = self._now()
            if player.get("auto") and room["status"] == "playing":
                # Player reconnected after offline timeout
                player["auto"] = False

    @staticmethod
    def _compact(room):
        for i, p in enumerate(sorted(room["players"], key=lambda x: x["seat"])):
            p["seat"] = i
        room["players"].sort(key=lambda x: x["seat"])

    @staticmethod
    def _transfer_host(room):
        host = next((p for p in room["players"] if p["token"] == room["host_token"]), None)
        if host is not None and not host.get("auto") and not host.get("left"):
            return
        candidates = [p for p in room["players"] if not p.get("auto") and not p.get("left")]
        if candidates:
            room["host_token"] = candidates[0]["token"]
            room["host_name"] = candidates[0]["name"]
        else:
            room["host_token"] = ""
            room["host_name"] = ""

    @staticmethod
    def _system_chat(room, text):
        room["chat"].append({
            "id": room["chat_seq"] + 1,
            "name": "系统",
            "text": text,
            "t": time.time(),
            "system": True,
        })
        room["chat_seq"] += 1
        if len(room["chat"]) > 2000:
            del room["chat"][:-1800]

    # ---------------------------------------------------------------- lifecycle
    def create(self, name, avatar=None, room_name=None, max_players=4, color=None):
        with LOCK:
            if len(self.rooms) >= MAX_ROOMS:
                raise RoomError(503, "房间数量已达上限")
            name = self._clean_name(name)
            room_name = " ".join((room_name or "").split())[:24] or (name + "的房间")
            try:
                max_players = int(max_players)
            except (TypeError, ValueError):
                max_players = 4
            max_players = max(2, min(6, max_players))
            chosen_color = None
            if color:
                color = (color or "").strip()
                if engine.color_for(color) is None:
                    raise RoomError(400, "颜色无效")
                chosen_color = color
            now = self._now()
            code = self._code()
            token = secrets.token_urlsafe(24)
            room = {
                "code": code,
                "name": room_name,
                "host_token": token,
                "host_name": name,
                "max_players": max_players,
                "status": "waiting",
                "dev": False,
                "created": now,
                "last_active": now,
                "round": 1,
                "players": [{
                    "token": token,
                    "name": name,
                    "avatar": "",
                    "color": chosen_color,
                    "seat": 0,
                    "last_seen": now,
                    "auto": False,
                    "left": False,
                    "joined": now,
                }],
                "game": None,
                "chat": [],
                "chat_seq": 0,
                "last_achievement_chat_id": 0,
                "last_move_chat_id": 0,
                "end_prompt": None,
                "end_vote": None,
                "end_vote_seq": 0,
                "announced_finishes": 0,
            }
            self.rooms[code] = room
            self._system_chat(room, "%s 创建了房间" % name)
            return {"code": code, "token": token, "room": self._serialize(room, room["players"][0])}

    def join(self, code, name, avatar=None, existing_token=None, color=None):
        with LOCK:
            room = self._get(code)
            existing = self._member(room, existing_token)
            if existing is not None:
                self._touch_active(room, existing)
                return {"code": room["code"], "token": existing_token, "room": self._serialize(room, existing)}
            if room["status"] != "waiting":
                raise RoomError(409, "对局已开始")
            if len(room["players"]) >= room["max_players"]:
                raise RoomError(409, "房间已满")
            name = self._clean_name(name)
            chosen_color = None
            if color:
                color = (color or "").strip()
                if engine.color_for(color) is None:
                    raise RoomError(400, "颜色无效")
                if any(p["color"] == color for p in room["players"]):
                    raise RoomError(409, "该颜色已被占用")
                chosen_color = color
            used = {p["seat"] for p in room["players"]}
            seat = next(i for i in range(room["max_players"]) if i not in used)
            token = secrets.token_urlsafe(24)
            now = self._now()
            player = {
                "token": token,
                "name": name,
                "avatar": "",
                "color": chosen_color,
                "seat": seat,
                "last_seen": now,
                "auto": False,
                "left": False,
                "joined": now,
            }
            room["players"].append(player)
            room["last_active"] = now
            self._system_chat(room, "%s 加入房间" % name)
            return {"code": room["code"], "token": token, "room": self._serialize(room, player)}

    # ---------------------------------------------------------------- developer sandbox
    def create_dev(self, max_players=4):
        with LOCK:
            try:
                count = max(2, min(6, int(max_players)))
            except (TypeError, ValueError):
                count = 4
            now = self._now()
            code = self._code()
            players = []
            tokens = []
            for seat in range(count):
                tok = secrets.token_urlsafe(24)
                tokens.append(tok)
                players.append({
                    "token": tok,
                    "name": "P%d" % (seat + 1),
                    "avatar": "",
                    "color": engine.COLOR_OPTIONS[seat]["key"],
                    "seat": seat,
                    "last_seen": now,
                    "auto": False,
                    "left": False,
                    "joined": now,
                })
            infos = [{
                "name": x["name"],
                "avatar": "",
                "color": x["color"],
                "is_bot": False,
            } for x in players]
            room = {
                "code": code,
                "name": "本地测试",
                "host_token": tokens[0],
                "host_name": players[0]["name"],
                "max_players": count,
                "status": "playing",
                "dev": True,
                "created": now,
                "last_active": now,
                "round": 1,
                "players": players,
                "game": engine.new_game(infos),
                "chat": [],
                "chat_seq": 0,
                "last_achievement_chat_id": 0,
                "last_move_chat_id": 0,
                "end_prompt": None,
                "end_vote": None,
                "end_vote_seq": 0,
                "announced_finishes": 0,
            }
            self.rooms[code] = room
            return {"code": code, "tokens": tokens, "room": self._serialize(room, players[0])}

    def dev_roll(self, token, code, dice=None):
        with LOCK:
            room = self._get(code)
            if not room.get("dev"):
                raise RoomError(403, "仅限本地测试房间")
            p = self._require_playing(room, token)
            try:
                engine.roll(room["game"], p["seat"], forced_dice=dice)
            except (ValueError, TypeError) as exc:
                raise RoomError(409, str(exc))
            self._touch_active(room, p)
            self._after_action(room)
            return room["game"]

    def set_auto(self, token, code, enabled):
        with LOCK:
            room = self._get(code)
            p = self._member(room, token)
            if p is None:
                raise RoomError(403, "不在此房间")
            p["auto"] = bool(enabled)
            p["last_seen"] = self._now()
            room["last_active"] = self._now()
            if p["auto"] and room["status"] == "playing" and room["game"]:
                g = room["game"]
                for _ in range(6):
                    if g["phase"] == "over" or g["turn"] != p["seat"]:
                        break
                    g["bot_act_at"] = 0
                    self._auto_tick(room)
            return self._serialize_room(room, token)

    def dev_setup(self, token, code, preset):
        with LOCK:
            room = self._get(code)
            if not room.get("dev"):
                raise RoomError(403, "仅限本地测试房间")
            if self._member(room, token) is None:
                raise RoomError(403, "不在此房间")
            g = room["game"]
            if not g:
                raise RoomError(409, "对局未开始")
            if isinstance(preset, str) and preset.startswith("achievement_"):
                replacement = self._dev_achievement_game(g, preset.removeprefix("achievement_"))
                room["game"] = replacement
                room["last_achievement_chat_id"] = 0
                room["last_move_chat_id"] = 0
                self._after_action(room)
                room["last_active"] = self._now()
                return self._serialize(room, room["players"][replacement["turn"]])
            cfg = g["config"]
            n = cfg["player_count"]
            outer = cfg["outer"]
            seat = g["turn"]
            opp = (seat + 1) % n
            g["phase"] = "roll"
            g["dice"] = None
            g["moves"] = []
            g["six_count"] = 0
            g["winner"] = None
            g["ranking"] = []
            room["status"] = "playing"

            if preset == "crash":
                # Place opponent 2 steps ahead of current player on a non-safe opponent cell
                target = (cfg["first_pos"][seat] + 2) % outer
                if target % n == seat or target == cfg["turn_pos"][opp]:
                    target = (target + 1) % outer
                g["players"][seat]["planes"][0] = {"zone": "board", "pos": (target - 2) % outer, "t": 0}
                g["players"][opp]["planes"][0] = {"zone": "board", "pos": target, "t": 0}
                engine.roll(g, seat, forced_dice=2)
                engine._log(g, "测试场景：点击1号机触发撞击", "info")
            elif preset == "jump_fly":
                fl = cfg["flights"][seat]
                pre = (fl["from"] - n) % outer
                g["players"][seat]["planes"][0] = {"zone": "board", "pos": (pre - 1) % outer, "t": 0}
                g["players"][opp]["planes"][0] = {"zone": "board", "pos": fl["to"], "t": 0}
                engine.roll(g, seat, forced_dice=1)
                engine._log(g, "测试场景：点击1号机触发先跳后飞并撞机", "info")
            elif preset == "fly_jump":
                fl = cfg["flights"][seat]
                g["players"][seat]["planes"][0] = {"zone": "board", "pos": (fl["from"] - 1) % outer, "t": 0}
                post = (fl["to"] + n) % outer
                g["players"][opp]["planes"][0] = {"zone": "board", "pos": post, "t": 0}
                engine.roll(g, seat, forced_dice=1)
                engine._log(g, "测试场景：点击1号机触发先飞后跳并撞机", "info")
            elif preset == "finish":
                g["players"][seat]["planes"] = [
                    {"zone": "slide", "pos": -1, "t": cfg["inner"]},
                    {"zone": "slide", "pos": -1, "t": cfg["inner"]},
                    {"zone": "slide", "pos": -1, "t": cfg["inner"]},
                    {"zone": "slide", "pos": -1, "t": cfg["inner"] - 1},
                ]
                engine.roll(g, seat, forced_dice=1)
                engine._log(g, "测试场景：点击4号机冲线获胜", "info")
            elif preset == "reset":
                infos = [{
                    "name": x["name"],
                    "avatar": "",
                    "color": x["color"],
                    "is_bot": False,
                } for x in room["players"]]
                room["game"] = engine.new_game(infos)
                room["last_achievement_chat_id"] = 0
                room["last_move_chat_id"] = 0
            else:
                raise RoomError(400, "未知测试场景")

            for p in room["players"]:
                p["last_seen"] = self._now()
            room["last_active"] = self._now()
            engine._bump(room["game"])
            return self._serialize(room, room["players"][room["game"]["turn"]])

    @staticmethod
    def _dev_achievement_game(previous, key):
        game = engine.new_game(previous["players"])
        cfg = game["config"]
        player, opponent = game["players"][:2]
        if key == "double_six":
            engine.roll(game, 0, forced_dice=6)
            engine.apply_move(game, 0, 0)
            engine.roll(game, 0, forced_dice=6)
        elif key == "grounded":
            for turn in range(3):
                engine.roll(game, 0, forced_dice=1)
                engine.pass_after_empty_roll(game)
                while turn < 2 and game["turn"] != 0:
                    engine.end_turn(game)
        elif key in ("first_finish", "clean_sweep"):
            inner = cfg["inner"]
            player["planes"][0] = {"zone": "slide", "pos": -1, "t": inner - 1}
            if key == "clean_sweep":
                for plane in player["planes"][1:]:
                    plane.update(zone="slide", t=inner)
            engine.roll(game, 0, forced_dice=1)
            engine.apply_move(game, 0, 0)
        elif key in ("double_capture", "revenge", "comeback", "airport_regular", "near_goal_loss"):
            if key == "near_goal_loss" and cfg["player_count"] < 4:
                raise RoomError(400, "终点惨案需要至少 4 人")
            outer = cfg["outer"]
            targets = [
                pos for pos in range(outer)
                if pos not in (cfg["turn_pos"][0], cfg["turn_pos"][1])
                and (key != "near_goal_loss" or (cfg["turn_pos"][1] - pos) % outer + cfg["inner"] <= 15)
            ]
            for target in targets:
                player["planes"][0] = {"zone": "board", "pos": (target - 1) % outer, "t": 0}
                result = engine._simulate_move(game, 0, player["planes"][0], 1)
                if any(pos == target for _, pos in result["landing_steps"]):
                    break
            else:
                raise RoomError(409, "找不到可用的撞机位置")
            opponent["planes"][0] = {"zone": "board", "pos": target, "t": 0}
            if key == "double_capture":
                opponent["planes"][1] = opponent["planes"][0].copy()
            elif key == "revenge":
                player["last_attacker"] = 1
            elif key == "comeback":
                player["returned_planes"].add(0)
            elif key == "airport_regular":
                opponent["captured_by_seat"]["0"] = 4
                player["captures_by_seat"]["1"] = 4
                player["captures"] = 4
            engine.roll(game, 0, forced_dice=1)
            engine.apply_move(game, 0, 0)
        else:
            raise RoomError(400, "未知测试场景")
        return game

    def leave(self, token, code):
        with LOCK:
            room = self._get(code)
            p = self._member(room, token)
            if p is None:
                return
            if room["status"] == "playing":
                p["auto"] = True
                p["left"] = True
                self._transfer_host(room)
                if not [x for x in room["players"] if not x.get("left")]:
                    self.rooms.pop(room["code"], None)
                return
            self._system_chat(room, "%s 离开房间" % p["name"])
            room["players"] = [x for x in room["players"] if x is not p]
            self._compact(room)
            self._transfer_host(room)
            if not room["players"]:
                self.rooms.pop(room["code"], None)

    def set_color(self, token, code, color):
        with LOCK:
            room = self._get(code)
            p = self._member(room, token)
            if p is None:
                raise RoomError(403, "不在此房间")
            if room["status"] != "waiting":
                raise RoomError(409, "对局已开始")
            color = (color or "").strip()
            if engine.color_for(color) is None:
                raise RoomError(400, "颜色无效")
            for other in room["players"]:
                if other is not p and other["color"] == color:
                    raise RoomError(409, "该颜色已被占用")
            p["color"] = color
            self._touch_active(room, p)
            return self._serialize(room, p)

    def start(self, token, code):
        with LOCK:
            room = self._get(code)
            p = self._member(room, token)
            if p is None:
                raise RoomError(403, "不在此房间")
            if room["host_token"] != token:
                raise RoomError(403, "仅房主可开始")
            if room["status"] != "waiting":
                raise RoomError(409, "对局已开始")
            if len(room["players"]) < 2:
                raise RoomError(400, "至少需要 2 位玩家")
            missing = [x["name"] for x in room["players"] if not x["color"]]
            if missing:
                raise RoomError(400, "未选色：" + "、".join(missing))
            colors = [x["color"] for x in room["players"]]
            if len(set(colors)) != len(colors):
                raise RoomError(400, "存在重复颜色")
            self._compact(room)
            infos = [{
                "name": x["name"],
                "avatar": x["avatar"],
                "color": x["color"],
                "is_bot": False,
            } for x in room["players"]]
            room["game"] = engine.new_game(infos)
            room["last_achievement_chat_id"] = 0
            room["last_move_chat_id"] = 0
            room["end_prompt"] = None
            room["end_vote"] = None
            room["announced_finishes"] = 0
            room["status"] = "playing"
            self._touch_active(room, p)
            self._system_chat(room, "第 %d 局开始，%s 先手" % (room["round"], room["players"][0]["name"]))
            return room["game"]

    def reset(self, token, code):
        with LOCK:
            room = self._get(code)
            p = self._member(room, token)
            if p is None or room["host_token"] != token:
                raise RoomError(403, "仅房主可重置")
            if room["status"] != "finished":
                raise RoomError(409, "对局尚未结束")
            # Remove players who explicitly left during the game
            room["players"] = [x for x in room["players"] if not x.get("left")]
            self._compact(room)
            self._transfer_host(room)
            room["round"] += 1
            room["game"] = None
            room["last_achievement_chat_id"] = 0
            room["last_move_chat_id"] = 0
            room["end_prompt"] = None
            room["end_vote"] = None
            room["announced_finishes"] = 0
            room["status"] = "waiting"
            for x in room["players"]:
                x["auto"] = False
                x["left"] = False
            self._touch_active(room, p)
            self._system_chat(room, "开启第 %d 局" % room["round"])
            return self._serialize(room, p)

    # ---------------------------------------------------------------- game actions
    def _require_playing(self, room, token):
        if room["status"] != "playing" or not room["game"]:
            raise RoomError(409, "对局未开始")
        p = self._member(room, token)
        if p is None:
            raise RoomError(403, "不在此房间")
        if room["game"]["players"][room["game"]["turn"]]["seat"] != p["seat"]:
            raise RoomError(409, "尚未轮到你")
        return p

    def roll(self, token, code):
        with LOCK:
            room = self._get(code)
            p = self._require_playing(room, token)
            try:
                engine.roll(room["game"], p["seat"])
            except ValueError as exc:
                raise RoomError(409, str(exc))
            self._touch_active(room, p)
            self._after_action(room)
            return room["game"]

    def set_auto(self, token, code, enabled):
        with LOCK:
            room = self._get(code)
            p = self._member(room, token)
            if p is None:
                raise RoomError(403, "不在此房间")
            p["auto"] = bool(enabled)
            p["last_seen"] = self._now()
            room["last_active"] = self._now()
            if p["auto"] and room["status"] == "playing" and room["game"]:
                g = room["game"]
                for _ in range(6):
                    if g["phase"] == "over" or g["turn"] != p["seat"]:
                        break
                    g["bot_act_at"] = 0
                    self._auto_tick(room)
            return self._serialize_room(room, token)

    def move(self, token, code, plane, mode=None):
        with LOCK:
            room = self._get(code)
            p = self._require_playing(room, token)
            try:
                engine.apply_move(room["game"], p["seat"], int(plane))
            except (ValueError, TypeError) as exc:
                raise RoomError(409, str(exc))
            self._touch_active(room, p)
            self._after_action(room)
            return room["game"]

    def set_auto(self, token, code, enabled):
        with LOCK:
            room = self._get(code)
            p = self._member(room, token)
            if p is None:
                raise RoomError(403, "不在此房间")
            p["auto"] = bool(enabled)
            p["last_seen"] = self._now()
            room["last_active"] = self._now()
            if p["auto"] and room["status"] == "playing" and room["game"]:
                g = room["game"]
                for _ in range(6):
                    if g["phase"] == "over" or g["turn"] != p["seat"]:
                        break
                    g["bot_act_at"] = 0
                    self._auto_tick(room)
            return self._serialize_room(room, token)

    def chat(self, token, code, text, prop=None, target=None):
        with LOCK:
            room = self._get(code)
            p = self._member(room, token)
            if p is None:
                raise RoomError(403, "不在此房间")
            if prop is not None:
                if prop not in ("tomato", "tea", "chicken", "flower", "brick", "water"):
                    raise RoomError(400, "道具无效")
                if type(target) is not int or target == p["seat"] or not any(
                    member["seat"] == target and not member.get("left") for member in room["players"]
                ):
                    raise RoomError(400, "目标玩家无效")
            text = " ".join(text.split())[:160] if isinstance(text, str) else ""
            if not text and prop is None:
                raise RoomError(400, "消息不能为空")
            room["chat_seq"] += 1
            now = self._now()
            msg = {
                "id": room["chat_seq"],
                "name": p["name"],
                "text": text,
                "t": now,
                "seat": p["seat"],
                "system": False,
            }
            if prop is not None:
                msg.update(prop=prop, target=target)
            room["chat"].append(msg)
            if len(room["chat"]) > 2000:
                del room["chat"][:-1800]
            room["last_active"] = now
            return msg

    def _sync_achievement_chat(self, room):
        game = room.get("game")
        if not game:
            return
        players = game.get("players", [])
        last_move = game.get("last_move")
        last_move_id = room.get("last_move_chat_id", 0)
        if last_move and last_move.get("id", 0) > last_move_id:
            room["last_move_chat_id"] = last_move["id"]
            attacker_seat = last_move.get("seat")
            for cap in last_move.get("captures", []):
                title = engine.CAPTURE_MILESTONE_TITLES.get(cap.get("attack_total"))
                if title and attacker_seat is not None and 0 <= attacker_seat < len(players):
                    self._system_chat(room, "%s 获得了成就【%s】" % (players[attacker_seat]["name"], title))
                v_seat = cap.get("seat")
                hardship = engine.HARDSHIP_MILESTONE_TITLES.get(cap.get("hit_total"))
                if hardship and v_seat is not None and 0 <= v_seat < len(players):
                    self._system_chat(room, "%s 获得了成就【%s】" % (players[v_seat]["name"], hardship))
        last_ach_id = room.get("last_achievement_chat_id", 0)
        for ev in game.get("achievements", []):
            ev_id = ev.get("id", 0)
            if ev_id <= last_ach_id:
                continue
            last_ach_id = ev_id
            seat = ev.get("seat")
            title = engine.ACHIEVEMENT_TITLES.get(ev.get("key"))
            if title and seat is not None and 0 <= seat < len(players):
                self._system_chat(room, "%s 获得了成就【%s】" % (players[seat]["name"], title))
        room["last_achievement_chat_id"] = last_ach_id

    def _after_action(self, room):
        self._sync_achievement_chat(room)
        game = room.get("game")
        if not game:
            return
        if game["phase"] == "over":
            room["status"] = "finished"
            room["end_prompt"] = None
            room["end_vote"] = None
            room["last_active"] = self._now()
            return
        ranked = game.get("ranking", [])
        announced = room.get("announced_finishes", 0)
        if len(ranked) > announced:
            for s in ranked[announced:]:
                self._system_chat(room, "%s 已全部抵达终点！" % game["players"][s]["name"])
            room["announced_finishes"] = len(ranked)
            if room.get("end_vote") is None:
                room["end_vote_seq"] = room.get("end_vote_seq", 0) + 1
                last_seat = ranked[-1]
                room["end_prompt"] = {
                    "id": room["end_vote_seq"],
                    "seat": last_seat,
                    "name": game["players"][last_seat]["name"],
                    "expires_at": self._now() + 30.0,
                }

    def respond_end_prompt(self, token, code, action):
        with LOCK:
            room = self._get(code)
            p = self._member(room, token)
            if p is None or room["host_token"] != token:
                raise RoomError(403, "仅房主可操作")
            if room["status"] != "playing" or not room.get("game"):
                raise RoomError(409, "对局未进行中")
            prompt = room.get("end_prompt")
            if not prompt:
                raise RoomError(409, "当前没有待处理弹窗")
            now = self._now()
            if now >= prompt["expires_at"]:
                room["end_prompt"] = None
                raise RoomError(409, "弹窗已超时")
            if action == "dismiss":
                room["end_prompt"] = None
                self._touch_active(room, p)
                return self._serialize(room, p)
            if action != "start_vote":
                raise RoomError(400, "无效操作")
            room["end_prompt"] = None
            total = len(room["game"]["players"])
            needed = total // 2 + 1
            room["end_vote_seq"] = room.get("end_vote_seq", 0) + 1
            room["end_vote"] = {
                "id": room["end_vote_seq"],
                "initiator": p["seat"],
                "initiator_name": p["name"],
                "votes": {p["seat"]: True},
                "expires_at": now + 30.0,
                "total": total,
                "needed": needed,
            }
            self._system_chat(room, "%s 发起了提前结束对局投票（需 %d/%d 票通过）" % (p["name"], needed, total))
            self._touch_active(room, p)
            return self._serialize(room, p)

    def cast_end_vote(self, token, code, agree):
        with LOCK:
            room = self._get(code)
            p = self._member(room, token)
            if p is None:
                raise RoomError(403, "不在此房间")
            if room["status"] != "playing" or not room.get("game"):
                raise RoomError(409, "对局未进行中")
            vote = room.get("end_vote")
            if not vote:
                raise RoomError(409, "当前没有进行中的投票")
            now = self._now()
            if now >= vote["expires_at"]:
                room["end_vote"] = None
                self._system_chat(room, "提前结束对局投票已超时，继续对局")
                raise RoomError(409, "投票已超时")
            vote["votes"][p["seat"]] = bool(agree)
            yes_count = sum(1 for v in vote["votes"].values() if v)
            no_count = sum(1 for v in vote["votes"].values() if not v)
            if yes_count >= vote["needed"]:
                engine.force_finish_game(room["game"], "投票通过，提前结束对局")
                room["status"] = "finished"
                room["end_vote"] = None
                room["end_prompt"] = None
                self._system_chat(room, "投票通过，提前结束对局")
            elif no_count > vote["total"] - vote["needed"]:
                room["end_vote"] = None
                self._system_chat(room, "提前结束对局投票未通过，继续对局")
            self._touch_active(room, p)
            return self._serialize(room, p)

    # ---------------------------------------------------------------- state
    def _serialize(self, room, viewer=None):
        now = self._now()
        players = []
        for p in room["players"]:
            color = engine.color_for(p["color"]) if p["color"] else None
            players.append({
                "seat": p["seat"],
                "name": p["name"],
                "avatar": p["avatar"],
                "color": p["color"],
                "hex": color["hex"] if color else None,
                "color_name": color["name"] if color else None,
                "is_host": p["token"] == room["host_token"],
                "online": (not p.get("left")) and (now - p.get("last_seen", 0) < 12),
                "auto": bool(p.get("auto")),
            })
        game = engine.public_game(room["game"], viewer["seat"] if viewer else None) if room["game"] else None
        can_start = bool(
            viewer
            and viewer["token"] == room["host_token"]
            and room["status"] == "waiting"
            and len(players) >= 2
            and all(p["color"] for p in players)
        )
        end_prompt = room.get("end_prompt")
        if end_prompt and now >= end_prompt["expires_at"]:
            end_prompt = None
            room["end_prompt"] = None
        end_vote = room.get("end_vote")
        if end_vote and now >= end_vote["expires_at"]:
            end_vote = None
            room["end_vote"] = None
        end_vote_view = None
        if end_vote:
            yes_count = sum(1 for v in end_vote["votes"].values() if v)
            no_count = sum(1 for v in end_vote["votes"].values() if not v)
            end_vote_view = {
                "id": end_vote["id"],
                "initiator_name": end_vote["initiator_name"],
                "yes": yes_count,
                "no": no_count,
                "total": end_vote["total"],
                "needed": end_vote["needed"],
                "expires_at": end_vote["expires_at"],
                "your_vote": end_vote["votes"].get(viewer["seat"]) if viewer else None,
            }
        return {
            "code": room["code"],
            "name": room["name"],
            "status": room["status"],
            "host_name": room["host_name"],
            "max_players": room["max_players"],
            "round": room["round"],
            "players": players,
            "game": game,
            "chat": room["chat"][-50:],
            "color_options": engine.COLOR_OPTIONS,
            "you": {
                "seat": viewer["seat"],
                "name": viewer["name"],
                "avatar": viewer["avatar"],
                "color": viewer["color"],
            } if viewer else None,
            "is_host": bool(viewer and viewer["token"] == room["host_token"]),
            "can_start": can_start,
            "end_prompt": end_prompt,
            "end_vote": end_vote_view,
            "server_now": now,
        }

    def preview(self, code):
        with LOCK:
            room = self._get(code)
            return {
                "code": room["code"],
                "name": room["name"],
                "status": room["status"],
                "host_name": room["host_name"],
                "players": len(room["players"]),
                "max_players": room["max_players"],
                "joinable": room["status"] == "waiting" and len(room["players"]) < room["max_players"],
                "colors_taken": [p["color"] for p in room["players"] if p["color"]],
            }

    def state(self, token, code):
        with LOCK:
            room = self._get(code)
            p = self._member(room, token)
            if p is None:
                raise RoomError(403, "未加入此房间")
            self._mark_seen(room, p)
            return self._serialize(room, p)

    def public_stats(self):
        with LOCK:
            now = self._now()
            total = waiting = playing = 0
            online = set()
            for room in self.rooms.values():
                total += 1
                if room["status"] == "waiting":
                    waiting += 1
                elif room["status"] == "playing":
                    playing += 1
                for p in room["players"]:
                    if not p.get("left") and now - p.get("last_seen", 0) < 30:
                        online.add(p["token"])
            return {"rooms": total, "waiting": waiting, "playing": playing, "online": len(online)}

    # ---------------------------------------------------------------- ticker
    def tick(self):
        with LOCK:
            now = self._now()
            for code, room in list(self.rooms.items()):
                if room["status"] == "playing" and room["game"]:
                    self._tick_game(room, now)
                    idle = all(
                        p.get("auto") or p.get("left") or now - p.get("last_seen", 0) > 120
                        for p in room["players"]
                    )
                    if idle and now - room["last_active"] > 1800:
                        del self.rooms[code]
                        continue
                elif room["status"] == "waiting":
                    self._maybe_transfer_stale_host(room, now)
                    if now - room["last_active"] > 7200:
                        del self.rooms[code]
                elif room["status"] == "finished" and now - room["last_active"] > 1800:
                    del self.rooms[code]

    @staticmethod
    def _maybe_transfer_stale_host(room, now):
        host = next((p for p in room["players"] if p["token"] == room["host_token"]), None)
        if host is not None and now - host.get("last_seen", 0) <= 120:
            return
        candidates = [
            p for p in room["players"]
            if p is not host and not p.get("left") and now - p.get("last_seen", 0) < 30
        ]
        if candidates:
            room["host_token"] = candidates[0]["token"]
            room["host_name"] = candidates[0]["name"]

    def _tick_game(self, room, now):
        g = room["game"]
        if room.get("end_prompt") and now >= room["end_prompt"]["expires_at"]:
            room["end_prompt"] = None
        if room.get("end_vote") and now >= room["end_vote"]["expires_at"]:
            room["end_vote"] = None
            self._system_chat(room, "提前结束对局投票已超时，继续对局")
        if g["phase"] == "over":
            self._after_action(room)
            return
        seat = g["turn"]
        player = g["players"][seat]
        room_player = next((x for x in room["players"] if x["seat"] == seat), None)
        auto = room_player is None or room_player.get("auto")
        if room.get("dev"):
            # Developer rooms do not auto-timeout turns
            return
        if room_player is not None and not auto and now - room_player.get("last_seen", 0) > 60:
            room_player["auto"] = True
            self._transfer_host(room)
            auto = True

        if g["phase"] == "roll":
            if auto:
                try:
                    engine.roll(g, seat)
                except ValueError:
                    engine.end_turn(g)
                self._after_action(room)
            elif not auto and now >= g["turn_deadline"]:
                try:
                    engine.roll(g, seat)
                    engine._log(g, "%s 超时自动掷骰" % player["name"], "warn")
                    if g["phase"] == "move":
                        g["turn_deadline"] = now + 2.0
                except ValueError:
                    engine.end_turn(g)
                self._after_action(room)
        elif g["phase"] == "move":
            if not g["moves"]:
                if now >= g.get("auto_pass_at", 0):
                    engine.pass_after_empty_roll(g)
                return
            if auto:
                move = engine.choose_auto_move(g)
                if move is None:
                    engine.pass_after_empty_roll(g)
                else:
                    engine.apply_move(g, seat, move)
                self._after_action(room)
            elif not auto and now >= g["turn_deadline"]:
                move = engine.choose_auto_move(g)
                if move is None:
                    engine.pass_after_empty_roll(g)
                else:
                    try:
                        engine.apply_move(g, seat, move)
                    except ValueError:
                        engine.end_turn(g)
                    engine._log(g, "%s 超时自动走子" % player["name"], "warn")
                self._after_action(room)


MANAGER = RoomManager()
