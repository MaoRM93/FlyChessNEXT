# -*- coding: utf-8 -*-
"""Clockwise N-player Aeroplane Chess rule engine (2-6 players).

Zones
-----
- airport : initial home base (4 planes per player, safe).
- runway  : launch staging pad outside the board (safe, isolated from collisions).
            Rolling 5 or 6 moves a plane from airport to runway.
- board   : closed clockwise outer loop of M = n * S cells, cyclically colored
            by ``pos % n``. Consists exclusively of four cell roles per player:
              * normal : opponent-colored cell (stop / capture opponents).
              * jump   : same-colored non-corner, non-turn cell (jumps +n).
              * flight : same-colored first corner cell (flies to next same-color corner).
              * turn   : midpoint of the edge immediately counter-clockwise from
                         the player's first board cell (enters slide; not safe).
- slide   : private inner lane of length L = 6 (t = 1..6, safe).
            t = 6 is the goal (终点). Overshooting bounces back: 2*L - (t + d).

Linkage & Dice
--------------
- Jump and flight link in both directions (max 1 jump and max 1 flight per move):
    * jump -> flight (lands on own flight corner -> flies to next same-color corner)
    * flight -> jump (flies to next same-color corner -> jumps +n)
- Rolling 6 grants at most ONE extra roll per turn (a second consecutive 6 plays
  normally and ends the turn). Rolling 5 allows launching to runway without an extra roll.
"""
import os
import secrets
import time

TURN_SECONDS = 30
TEST_DICE = os.environ.get("SKYRACERS_TEST_DICE")
PLANES_PER_PLAYER = 4


def planes_per_player(num_players):
    if num_players <= 4:
        return 4
    if num_players == 5:
        return 3
    if num_players == 6:
        return 2
    return 1

ACHIEVEMENT_TITLES = {
    "double_capture": "一箭双雕",
    "revenge": "一雪前耻",
    "comeback": "绝地反击",
    "double_six": "洪福齐天",
    "grounded": "原地坐牢",
    "airport_regular": "机场常客",
    "near_goal_loss": "终点惨案",
    "first_finish": "身先士卒",
    "clean_sweep": "一骑绝尘",
}
CAPTURE_MILESTONE_TITLES = {
    2: "锋芒毕露",
    3: "无坚不摧",
    4: "无人可挡",
    5: "横扫千军",
    6: "天下无双",
}
HARDSHIP_MILESTONE_TITLES = {
    3: "连连翻车",
}

COLOR_OPTIONS = [
    {"key": "red",    "name": "赤红", "hex": "#e53935"},
    {"key": "yellow", "name": "明黄", "hex": "#f59e0b"},
    {"key": "green",  "name": "翠绿", "hex": "#2ea836"},
    {"key": "cyan",   "name": "天青", "hex": "#00b8d9"},
    {"key": "blue",   "name": "深蓝", "hex": "#2546e8"},
    {"key": "purple", "name": "紫红", "hex": "#a824d6"},
]
COLOR_BY_KEY = {c["key"]: c for c in COLOR_OPTIONS}

# Verified 2-6 player configurations:
# - S is odd (exact midpoint turn cell t = S // 2)
# - gcd(S, n) == 1 (all n colors evenly own corners & turn cells)
# - Symmetric corners (c1, c2) with c1 + c2 == S - 1 give exactly 2n corners,
#   2 per color, strictly before turn_pos, with safe linked jump & flight.
BOARD_CONFIGS = {
    2: {"segment": 13, "c1": 3, "c2": 9,  "inner": 6},
    3: {"segment": 13, "c1": 4, "c2": 8,  "inner": 6},
    4: {"segment": 13, "c1": 0, "c2": 12, "inner": 6},
    5: {"segment": 11, "c1": 3, "c2": 7,  "inner": 6},
    6: {"segment": 7,  "c1": 1, "c2": 5,  "inner": 6},
}


def board_config(player_count):
    if player_count not in BOARD_CONFIGS:
        raise ValueError("需要 2～6 位玩家")
    base = BOARD_CONFIGS[player_count]
    seg = base["segment"]
    c1 = base["c1"]
    c2 = base["c2"]
    inner = base["inner"]
    mid = seg // 2
    outer = player_count * seg

    corners = []
    for s in range(player_count):
        corners.append(s * seg + c1)
        corners.append(s * seg + c2)

    home_edges = []
    turn_pos = []
    first_pos = []
    turn_steps = []
    flights = []

    for seat in range(player_count):
        s_home = next(s for s in range(player_count) if (s * seg + mid) % player_count == seat)
        t_pos = s_home * seg + mid
        f_pos = ((s_home + 1) % player_count) * seg
        t_step = (t_pos - f_pos) % outer + 1

        my_corners = sorted(
            (((pos - f_pos) % outer) + 1, pos)
            for pos in corners
            if pos % player_count == seat
        )
        home_edges.append(s_home)
        turn_pos.append(t_pos)
        first_pos.append(f_pos)
        turn_steps.append(t_step)
        flights.append({
            "seat": seat,
            "from": my_corners[0][1],
            "to": my_corners[1][1],
        })

    return {
        "player_count": player_count,
        "outer": outer,
        "segment": seg,
        "mid": mid,
        "c1": c1,
        "c2": c2,
        "inner": inner,
        "home_edges": home_edges,
        "turn_pos": turn_pos,
        "first_pos": first_pos,
        "turn_steps": turn_steps,
        "corners": corners,
        "flights": flights,
        # Aliases for clarity
        "start": first_pos,
        "entry": turn_pos,
        "ports": turn_pos,
    }


def color_for(key):
    return COLOR_BY_KEY.get(key)


def new_game(player_infos):
    count = len(player_infos)
    if count < 2 or count > 6:
        raise ValueError("需要 2～6 位玩家")
    config = board_config(count)
    players = []
    plane_count = planes_per_player(len(player_infos))
    for seat, info in enumerate(player_infos):
        color = color_for(info.get("color")) or COLOR_OPTIONS[seat]
        players.append({
            "seat": seat,
            "name": info["name"],
            "avatar": info.get("avatar", ""),
            "color": color["key"],
            "hex": color["hex"],
            "color_name": color["name"],
            "is_bot": bool(info.get("is_bot")),
            "planes": [{"zone": "airport", "pos": -1, "t": 0} for _ in range(plane_count)],
            "captures": 0,
            "captures_by_seat": {},
            "captured_by_seat": {},
            "last_attacker": None,
            "returned_planes": set(),
            "grounded_turns": 0,
            "launched_this_turn": False,
            "airport_dry_rolls": 0,
        })
    now = time.time()
    game = {
        "config": config,
        "players": players,
        "turn": 0,
        "phase": "roll",
        "dice": None,
        "last_roll": None,
        "moves": [],
        "six_count": 0,
        "winner": None,
        "ranking": [],
        "log": [],
        "version": 1,
        "event_seq": 0,
        "roll_seq": 0,
        "move_seq": 0,
        "last_event": None,
        "last_roll_event": None,
        "last_move": None,
        "recent_moves": [],
        "achievements": [],
        "achievement_seq": 0,
        "started": now,
        "turn_deadline": now + TURN_SECONDS,
        "auto_pass_at": 0,
        "bot_act_at": now + 1.0,
    }
    _log(game, "对局开始，%s 先手" % players[0]["name"], "start")
    return game


def _achievement(game, seat, key, role="attacker"):
    game["achievement_seq"] += 1
    game["achievements"].append({
        "id": game["achievement_seq"], "seat": seat, "key": key, "role": role,
    })
    del game["achievements"][:-64]


def _log(game, text, kind="info"):
    game["log"].append({"t": time.time(), "text": text, "kind": kind})
    if len(game["log"]) > 2000:
        del game["log"][:-1800]
    game["event_seq"] += 1
    game["last_event"] = {"id": game["event_seq"], "type": kind, "text": text}


def _bump(game):
    game["version"] += 1


def current_player(game):
    return game["players"][game["turn"]]


def _finished(player, inner):
    return sum(1 for p in player["planes"] if p["zone"] == "slide" and p["t"] >= inner)


def _copy_plane(plane):
    return {"zone": plane["zone"], "pos": plane["pos"], "t": plane["t"]}


def _is_plane_safe(cfg, seat, plane):
    return plane["zone"] in ("airport", "runway", "slide")


def _slide_path(t, n, path, inner):
    """Append slide steps from t by n, bouncing back if overshooting inner."""
    target = t + n
    if target <= inner:
        for step in range(t + 1, target + 1):
            path.append({"zone": "slide", "pos": -1, "t": step, "kind": "walk"})
        return target, target == inner, False
    for step in range(t + 1, inner + 1):
        path.append({"zone": "slide", "pos": -1, "t": step, "kind": "walk"})
    bounce = 2 * inner - target
    if bounce < 1:
        bounce = 1
    for step in range(inner - 1, bounce - 1, -1):
        path.append({"zone": "slide", "pos": -1, "t": step, "kind": "walk"})
    return bounce, False, True


def _simulate_move(game, seat, plane, dice):
    """Pure simulation of a plane move returning final state, path, and flags."""
    cfg = game["config"]
    n = cfg["player_count"]
    outer = cfg["outer"]
    inner = cfg["inner"]
    turn_pos = cfg["turn_pos"][seat]
    first_pos = cfg["first_pos"][seat]
    flight = cfg["flights"][seat]

    result_plane = _copy_plane(plane)
    path = []
    landing_steps = []
    finished = False
    bounced = False
    jump_used = False
    flight_used = False
    entered_slide = False
    stopped_on_turn = False

    zone = plane["zone"]
    if zone == "airport":
        if dice not in (5, 6):
            raise ValueError("掷出 5 或 6 才能进入跑道")
        result_plane = {"zone": "runway", "pos": -1, "t": 0}
        path.append({"zone": "runway", "pos": -1, "t": 0, "kind": "launch"})
        return {
            "final": result_plane,
            "path": path,
            "landing_steps": [],
            "finished": False,
            "bounced": False,
            "jump": False,
            "flight": False,
            "entered_slide": False,
            "stopped_on_turn": False,
        }

    if zone == "runway":
        pos = first_pos
        path.append({"zone": "board", "pos": pos, "t": 0, "kind": "enter_board"})
        for _ in range(dice - 1):
            pos = (pos + 1) % outer
            path.append({"zone": "board", "pos": pos, "t": 0, "kind": "walk"})
        result_plane = {"zone": "board", "pos": pos, "t": 0}
        landing_steps.append((len(path) - 1, pos))
    elif zone == "board":
        pos = plane["pos"]
        remain = (turn_pos - pos) % outer
        if remain == 0:
            # Already parked on own turn cell: all points go down the slide
            new_t, finished, bounced = _slide_path(0, dice, path, inner)
            result_plane = {"zone": "slide", "pos": -1, "t": new_t}
            entered_slide = True
        elif dice < remain:
            for _ in range(dice):
                pos = (pos + 1) % outer
                path.append({"zone": "board", "pos": pos, "t": 0, "kind": "walk"})
            result_plane = {"zone": "board", "pos": pos, "t": 0}
            landing_steps.append((len(path) - 1, pos))
        elif dice == remain:
            for _ in range(remain):
                pos = (pos + 1) % outer
                path.append({"zone": "board", "pos": pos, "t": 0, "kind": "walk"})
            result_plane = {"zone": "board", "pos": turn_pos, "t": 0}
            landing_steps.append((len(path) - 1, turn_pos))
            stopped_on_turn = True
        else:
            for _ in range(remain):
                pos = (pos + 1) % outer
                path.append({"zone": "board", "pos": pos, "t": 0, "kind": "walk"})
            new_t, finished, bounced = _slide_path(0, dice - remain, path, inner)
            result_plane = {"zone": "slide", "pos": -1, "t": new_t}
            entered_slide = True
    elif zone == "slide":
        if plane["t"] >= inner:
            raise ValueError("该飞机已抵达终点")
        new_t, finished, bounced = _slide_path(plane["t"], dice, path, inner)
        result_plane = {"zone": "slide", "pos": -1, "t": new_t}
    else:
        raise ValueError("飞机状态异常")

    # Special cell triggers on board (excluding own turn cell)
    # Linked jump <-> flight, each at most once per move.
    if result_plane["zone"] == "board" and result_plane["pos"] != turn_pos:
        pos = result_plane["pos"]
        if pos % n == seat:
            if pos == flight["from"]:
                # Path B: Flight first -> Linked Jump
                pos = flight["to"]
                flight_used = True
                path.append({"zone": "board", "pos": pos, "t": 0, "kind": "fly"})
                landing_steps.append((len(path) - 1, pos))
                if pos != turn_pos:
                    pos = (pos + n) % outer
                    jump_used = True
                    path.append({"zone": "board", "pos": pos, "t": 0, "kind": "jump"})
                    landing_steps.append((len(path) - 1, pos))
                    if pos == turn_pos:
                        stopped_on_turn = True
            else:
                # Path A: Jump first -> Linked Flight if landing on own flight corner
                pos = (pos + n) % outer
                jump_used = True
                path.append({"zone": "board", "pos": pos, "t": 0, "kind": "jump"})
                landing_steps.append((len(path) - 1, pos))
                if pos == turn_pos:
                    stopped_on_turn = True
                elif pos == flight["from"]:
                    pos = flight["to"]
                    flight_used = True
                    path.append({"zone": "board", "pos": pos, "t": 0, "kind": "fly"})
                    landing_steps.append((len(path) - 1, pos))
            result_plane["pos"] = pos

    return {
        "final": result_plane,
        "path": path,
        "landing_steps": landing_steps,
        "finished": finished,
        "bounced": bounced,
        "jump": jump_used,
        "flight": flight_used,
        "entered_slide": entered_slide,
        "stopped_on_turn": stopped_on_turn,
    }


def _collect_captures(game, seat, landing_steps):
    seen = set()
    hits = []
    for step_idx, land_pos in landing_steps:
        for opp in game["players"]:
            if opp["seat"] == seat:
                continue
            for i, opp_plane in enumerate(opp["planes"]):
                key = (opp["seat"], i)
                if key in seen:
                    continue
                if opp_plane["zone"] == "board" and opp_plane["pos"] == land_pos:
                    seen.add(key)
                    hits.append({
                        "seat": opp["seat"],
                        "plane": i,
                        "step_index": step_idx,
                        "at_pos": land_pos,
                    })
    return hits


def legal_moves(game):
    if not game["dice"]:
        return []
    seat = game["turn"]
    player = game["players"][seat]
    dice = game["dice"]
    cfg = game["config"]
    moves = []
    for i, plane in enumerate(player["planes"]):
        zone = plane["zone"]
        if zone == "airport":
            if dice in (5, 6):
                sim = _simulate_move(game, seat, plane, dice)
                moves.append({
                    "plane": i,
                    "kind": "launch",
                    "preview": sim["final"],
                    "jump": False,
                    "flight": False,
                    "label": "进入跑道",
                })
        elif zone == "runway":
            sim = _simulate_move(game, seat, plane, dice)
            moves.append({
                "plane": i,
                "kind": "runway",
                "preview": sim["final"],
                "jump": sim["jump"],
                "flight": sim["flight"],
                "label": "驶入棋盘",
            })
        elif zone == "board":
            sim = _simulate_move(game, seat, plane, dice)
            moves.append({
                "plane": i,
                "kind": "board",
                "preview": sim["final"],
                "jump": sim["jump"],
                "flight": sim["flight"],
                "label": "前进",
            })
        elif zone == "slide" and plane["t"] < cfg["inner"]:
            sim = _simulate_move(game, seat, plane, dice)
            moves.append({
                "plane": i,
                "kind": "slide",
                "preview": sim["final"],
                "jump": False,
                "flight": False,
                "label": "冲向终点",
            })
    return moves


def roll(game, seat, forced_dice=None):
    if game["phase"] != "roll":
        raise ValueError("当前不是掷骰阶段")
    if game["turn"] != seat:
        raise ValueError("尚未轮到你")
    now = time.time()
    player = current_player(game)
    airport_count = sum(1 for p in player["planes"] if p["zone"] == "airport")
    if forced_dice is not None:
        dice = max(1, min(6, int(forced_dice)))
    elif TEST_DICE:
        dice = max(1, min(6, int(TEST_DICE)))
    elif airport_count >= 3 and player.get("airport_dry_rolls", 0) >= 2:
        dice = 5 if secrets.randbelow(2) == 0 else 6
    else:
        dice = secrets.randbelow(6) + 1
    if airport_count >= 3:
        player["airport_dry_rolls"] = 0 if dice in (5, 6) else player.get("airport_dry_rolls", 0) + 1
    else:
        player["airport_dry_rolls"] = 0
    game["dice"] = dice
    game["last_roll"] = dice
    if dice == 6:
        game["six_count"] += 1
    else:
        game["six_count"] = 0

    if game["six_count"] == 2:
        _achievement(game, seat, "double_six")
    game["roll_seq"] += 1
    game["last_roll_event"] = {
        "id": game["roll_seq"],
        "seat": seat,
        "name": current_player(game)["name"],
        "dice": dice,
    }
    _log(game, "%s 掷出 %d" % (current_player(game)["name"], dice), "roll")

    game["moves"] = legal_moves(game)
    game["phase"] = "move"
    game["turn_deadline"] = now + TURN_SECONDS
    game["bot_act_at"] = now + 1.05
    if not game["moves"]:
        game["auto_pass_at"] = now + 1.35
        _log(game, "%s 无可移动飞机" % current_player(game)["name"], "info")
    _bump(game)
    return dice


def apply_move(game, seat, plane_id, mode=None):
    if game["phase"] != "move":
        raise ValueError("当前不是走子阶段")
    if game["turn"] != seat:
        raise ValueError("尚未轮到你")
    if not game["moves"]:
        game["moves"] = legal_moves(game)
    move = next((m for m in game["moves"] if m["plane"] == plane_id), None)
    if move is None:
        raise ValueError("该飞机无法移动")

    player = game["players"][seat]
    plane = player["planes"][plane_id]
    cfg = game["config"]
    dice = game["dice"]
    inner = cfg["inner"]
    start_state = _copy_plane(plane)

    sim = _simulate_move(game, seat, plane, dice)
    final_plane = sim["final"]
    path = sim["path"]
    captured = _collect_captures(game, seat, sim["landing_steps"])

    first_finish = sim["finished"] and not any(_finished(p, inner) for p in game["players"])
    if start_state["zone"] == "airport":
        player["launched_this_turn"] = True

    if len(captured) >= 2:
        _achievement(game, seat, "double_capture")
    if any(c["seat"] == player["last_attacker"] for c in captured):
        _achievement(game, seat, "revenge")
        player["last_attacker"] = None
    if captured and plane_id in player["returned_planes"]:
        _achievement(game, seat, "comeback")
        player["returned_planes"].remove(plane_id)

    # Apply plane state
    plane["zone"] = final_plane["zone"]
    plane["pos"] = final_plane["pos"]
    plane["t"] = final_plane["t"]

    # Apply captures
    for c in captured:
        victim_player = game["players"][c["seat"]]
        victim_player["last_attacker"] = seat
        victim_player["returned_planes"].add(c["plane"])
        left = (cfg["turn_pos"][c["seat"]] - c["at_pos"]) % cfg["outer"] + inner
        if cfg["player_count"] >= 4 and left <= 15:
            _achievement(game, c["seat"], "near_goal_loss", "victim")
        victim = victim_player["planes"][c["plane"]]
        victim["zone"] = "airport"
        victim["pos"] = -1
        victim["t"] = 0

    # Logs
    if start_state["zone"] == "airport":
        _log(game, "%s %d号机进入跑道" % (player["name"], plane_id + 1), "launch")
    elif start_state["zone"] == "runway":
        _log(game, "%s %d号机驶入棋盘" % (player["name"], plane_id + 1), "move")
    elif sim["finished"]:
        _log(game, "%s %d号机抵达终点" % (player["name"], plane_id + 1), "finish")
    elif sim["bounced"]:
        _log(game, "%s %d号机超出终点退回第 %d 格" % (player["name"], plane_id + 1, plane["t"]), "bounce")
    elif sim["entered_slide"]:
        _log(game, "%s %d号机转入下滑道" % (player["name"], plane_id + 1), "enter")
    elif sim["stopped_on_turn"]:
        _log(game, "%s %d号机抵达转折格" % (player["name"], plane_id + 1), "enter")
    else:
        _log(game, "%s %d号机前进 %d 格" % (player["name"], plane_id + 1, dice), "move")

    if sim["jump"] and sim["flight"]:
        _log(game, "%s %d号机触发联动起飞" % (player["name"], plane_id + 1), "fly")
    elif sim["flight"]:
        _log(game, "%s %d号机沿角位起飞" % (player["name"], plane_id + 1), "fly")
    elif sim["jump"]:
        _log(game, "%s %d号机同色跳转" % (player["name"], plane_id + 1), "jump")

    if captured:
        player["captures"] += len(captured)
        for attack_total, c in enumerate(captured, player["captures"] - len(captured) + 1):
            v_seat = c["seat"]
            vk = str(v_seat)
            ak = str(seat)
            player["captures_by_seat"][vk] = player["captures_by_seat"].get(vk, 0) + 1
            victim_player = game["players"][v_seat]
            victim_player["captured_by_seat"][ak] = victim_player["captured_by_seat"].get(ak, 0) + 1
            c["attack_total"] = attack_total
            c["hit_total"] = sum(victim_player["captured_by_seat"].values())
            if c["hit_total"] == 5:
                _achievement(game, v_seat, "airport_regular", "victim")
        names = sorted({game["players"][c["seat"]]["name"] for c in captured})
        _log(
            game,
            "%s 撞回 %s 的 %d 架飞机" % (player["name"], "、".join(names), len(captured)),
            "capture",
        )

    safe = _is_plane_safe(cfg, seat, plane)
    game["move_seq"] += 1
    move_record = {
        "id": game["move_seq"],
        "seat": seat,
        "plane": plane_id,
        "dice": dice,
        "from": start_state,
        "path": path,
        "final": _copy_plane(plane),
        "captures": captured,
        "finished": sim["finished"],
        "safe": safe,
        "jump": sim["jump"],
        "flight": sim["flight"],
    }
    game["last_move"] = move_record
    game["recent_moves"].append(move_record)
    if len(game["recent_moves"]) > 8:
        del game["recent_moves"][:-8]

    if first_finish:
        _achievement(game, seat, "first_finish")
    if _finished(player, inner) >= len(player["planes"]):
        if seat not in game["ranking"]:
            game["ranking"].append(seat)
        if len(game["ranking"]) == 1 and not any(_finished(p, inner) for p in game["players"] if p["seat"] != seat):
            _achievement(game, seat, "clean_sweep")
        remaining = [p for p in game["players"] if _finished(p, inner) < len(p["planes"])]
        if len(remaining) <= 1:
            _finish_game(game)
            return {
                "captured": captured,
                "finished": sim["finished"],
                "game_over": True,
                "last_move": move_record,
            }
        _log(game, "%s 已全部抵达终点" % player["name"], "finish")
        game["dice"] = None
        game["moves"] = []
        game["auto_pass_at"] = 0
        end_turn(game)
        _bump(game)
        return {
            "captured": captured,
            "finished": sim["finished"],
            "game_over": False,
            "last_move": move_record,
        }

    game["dice"] = None
    game["moves"] = []
    game["auto_pass_at"] = 0

    # Extra roll rule: ONLY first 6 in a turn grants one extra roll.
    # Second consecutive 6 plays normally and ends the turn.
    if dice == 6 and game["six_count"] == 1:
        game["phase"] = "roll"
        game["turn_deadline"] = time.time() + TURN_SECONDS
        game["bot_act_at"] = time.time() + 1.05
        _log(game, "%s 掷出 6，再掷一次" % player["name"], "extra")
    else:
        end_turn(game)
    _bump(game)
    return {
        "captured": captured,
        "finished": sim["finished"],
        "game_over": False,
        "last_move": move_record,
    }


def _finish_game(game, reason=None):
    cfg = game["config"]
    inner = cfg["inner"]
    ranked = list(game["ranking"])
    remaining = sorted(
        [p for p in game["players"] if p["seat"] not in ranked],
        key=lambda p: _progress(p, cfg),
        reverse=True,
    )
    ranking = ranked + [p["seat"] for p in remaining]
    winner_seat = ranking[0]
    game["ranking"] = ranking
    game["winner"] = winner_seat
    game["phase"] = "over"
    game["turn_deadline"] = 0
    game["auto_pass_at"] = 0
    game["dice"] = None
    game["moves"] = []
    if reason:
        _log(game, reason, "win")
    else:
        _log(game, "%s 获胜" % game["players"][winner_seat]["name"], "win")
    _bump(game)


def force_finish_game(game, reason="投票通过，提前结束对局"):
    if game["phase"] == "over":
        return
    _finish_game(game, reason=reason)


def _plane_progress(seat, plane, cfg):
    zone = plane["zone"]
    if zone == "airport":
        return 0
    if zone == "runway":
        return 2
    if zone == "board":
        first = cfg["first_pos"][seat]
        return 3 + ((plane["pos"] - first) % cfg["outer"])
    if zone == "slide":
        if plane["t"] >= cfg["inner"]:
            return 10000
        return 500 + plane["t"] * 40
    return 0


def _progress(player, cfg):
    seat = player["seat"]
    return sum(_plane_progress(seat, p, cfg) for p in player["planes"])


def end_turn(game, keep_log=False):
    player = current_player(game)
    grounded = all(plane["zone"] == "airport" for plane in player["planes"])
    if grounded and not player["launched_this_turn"]:
        player["grounded_turns"] += 1
        if player["grounded_turns"] == 3:
            _achievement(game, player["seat"], "grounded", "victim")
    else:
        player["grounded_turns"] = 0
    player["launched_this_turn"] = False
    inner = game["config"]["inner"]
    n_players = len(game["players"])
    next_turn = game["turn"]
    for _ in range(n_players):
        next_turn = (next_turn + 1) % n_players
        if _finished(game["players"][next_turn], inner) < len(game["players"][next_turn]["planes"]):
            break
    game["turn"] = next_turn
    game["phase"] = "roll"
    game["dice"] = None
    game["moves"] = []
    game["six_count"] = 0
    game["auto_pass_at"] = 0
    game["turn_deadline"] = time.time() + TURN_SECONDS
    game["bot_act_at"] = time.time() + 1.0
    _bump(game)
    if not keep_log:
        _log(game, "轮到 %s" % current_player(game)["name"], "turn")


def pass_after_empty_roll(game):
    if game["dice"] == 6 and game["six_count"] == 1:
        game["phase"] = "roll"
        game["dice"] = None
        game["moves"] = []
        game["auto_pass_at"] = 0
        game["turn_deadline"] = time.time() + TURN_SECONDS
        game["bot_act_at"] = time.time() + 1.0
        _log(game, "%s 再掷一次" % current_player(game)["name"], "extra")
        _bump(game)
    else:
        end_turn(game)


def choose_auto_move(game):
    moves = legal_moves(game)
    if not moves:
        return None
    seat = game["turn"]
    player = game["players"][seat]
    cfg = game["config"]
    dice = game["dice"]
    best = []
    best_score = -10**9

    for m in moves:
        plane = player["planes"][m["plane"]]
        sim = _simulate_move(game, seat, plane, dice)
        captures = _collect_captures(game, seat, sim["landing_steps"])
        before = _plane_progress(seat, plane, cfg)
        after = _plane_progress(seat, sim["final"], cfg)

        score = (after - before) * 15
        if sim["finished"]:
            score += 20000
        if sim["final"]["zone"] == "slide":
            score += 6000 + sim["final"]["t"] * 200
        if sim["stopped_on_turn"]:
            score += 4500
        if sim["flight"]:
            score += 3200
        if sim["jump"]:
            score += 900
        if captures:
            score += 2800 * len(captures)
        if m["kind"] == "launch":
            score += 1800
        elif m["kind"] == "runway":
            score += 1500
        if sim["bounced"]:
            score -= 800

        if score > best_score:
            best_score = score
            best = [m]
        elif score == best_score:
            best.append(m)

    return secrets.choice(best)["plane"]


def public_game(game, viewer_seat=None):
    cfg = game["config"]
    inner = cfg["inner"]
    players = []
    for p in game["players"]:
        planes = []
        for plane in p["planes"]:
            planes.append({
                "zone": plane["zone"],
                "pos": plane["pos"],
                "t": plane["t"],
                "finished": plane["zone"] == "slide" and plane["t"] >= inner,
                "safe": _is_plane_safe(cfg, p["seat"], plane),
            })
        cap_detail = []
        for s_key, cnt in sorted(p.get("captures_by_seat", {}).items(), key=lambda kv: int(kv[0])):
            if cnt > 0:
                tp = game["players"][int(s_key)]
                cap_detail.append({"seat": tp["seat"], "hex": tp["hex"], "name": tp["name"], "count": cnt})
        hit_detail = []
        for s_key, cnt in sorted(p.get("captured_by_seat", {}).items(), key=lambda kv: int(kv[0])):
            if cnt > 0:
                tp = game["players"][int(s_key)]
                hit_detail.append({"seat": tp["seat"], "hex": tp["hex"], "name": tp["name"], "count": cnt})
        players.append({
            "seat": p["seat"],
            "name": p["name"],
            "avatar": p["avatar"],
            "color": p["color"],
            "hex": p["hex"],
            "color_name": p["color_name"],
            "is_bot": p["is_bot"],
            "planes": planes,
            "finished": _finished(p, inner),
            "captures": p["captures"],
            "captures_detail": cap_detail,
            "captured_detail": hit_detail,
        })
    moves = []
    if viewer_seat is not None and viewer_seat == game["turn"] and game["phase"] == "move":
        moves = [
            {
                "plane": m["plane"],
                "kind": m["kind"],
                "preview": m["preview"],
                "jump": m.get("jump", False),
                "flight": m.get("flight", False),
                "label": m["label"],
            }
            for m in game["moves"]
        ]
    return {
        "config": cfg,
        "players": players,
        "turn": game["turn"],
        "phase": game["phase"],
        "dice": game["dice"],
        "last_roll": game["last_roll"],
        "moves": moves,
        "six_count": game["six_count"],
        "winner": game["winner"],
        "ranking": game["ranking"],
        "log": game["log"][-60:],
        "version": game["version"],
        "turn_deadline": game["turn_deadline"],
        "started": game["started"],
        "last_event": game["last_event"],
        "last_roll_event": game.get("last_roll_event"),
        "last_move": game["last_move"],
        "recent_moves": game["recent_moves"],
        "achievements": game["achievements"],
        "is_your_turn": viewer_seat is not None and viewer_seat == game["turn"],
    }
