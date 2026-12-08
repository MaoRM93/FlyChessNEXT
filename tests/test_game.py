# -*- coding: utf-8 -*-
import math
import os
import sys
import unittest
from unittest.mock import patch

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from server import game as g  # noqa: E402


def make_game(n=4):
    return g.new_game([
        {"name": "P%d" % i, "avatar": "preset:pilot", "color": g.COLOR_OPTIONS[i]["key"]}
        for i in range(n)
    ])


def set_turn(game, seat, dice, six_count=0):
    game["turn"] = seat
    game["phase"] = "move"
    game["dice"] = dice
    game["six_count"] = six_count
    game["moves"] = g.legal_moves(game)


class BoardConfigTest(unittest.TestCase):
    def test_all_player_counts_mathematically_valid(self):
        for n in range(2, 7):
            cfg = g.board_config(n)
            S = cfg["segment"]
            M = cfg["outer"]
            self.assertEqual(M, n * S)
            self.assertEqual(S % 2, 1)
            self.assertEqual(math.gcd(S, n), 1)
            self.assertEqual(len(cfg["corners"]), 2 * n)
            self.assertEqual(len(cfg["flights"]), n)
            for seat in range(n):
                tp = cfg["turn_pos"][seat]
                fp = cfg["first_pos"][seat]
                self.assertEqual(tp % n, seat)
                self.assertNotEqual(fp % n, seat)
                fl = cfg["flights"][seat]
                self.assertEqual(fl["from"] % n, seat)
                self.assertEqual(fl["to"] % n, seat)
                step_from = (fl["from"] - fp) % M + 1
                step_to = (fl["to"] - fp) % M + 1
                step_turn = (tp - fp) % M + 1
                self.assertTrue(1 < step_from < step_to < step_turn)
                self.assertGreaterEqual(step_from - n, 1)
                self.assertLessEqual(step_to + n, step_turn)


class RuleTest(unittest.TestCase):
    def test_new_game_starts_in_airport(self):
        game = make_game(4)
        self.assertEqual(game["config"]["outer"], 52)
        for p in game["players"]:
            self.assertEqual(len(p["planes"]), 4)
            self.assertTrue(all(x["zone"] == "airport" for x in p["planes"]))

    def test_launch_to_runway_on_five_and_six(self):
        # 5 launches to runway and ENDS turn (no extra roll)
        game = make_game(4)
        set_turn(game, 0, 5, six_count=0)
        g.apply_move(game, 0, 0)
        self.assertEqual(game["players"][0]["planes"][0]["zone"], "runway")
        self.assertEqual(game["turn"], 1)
        self.assertEqual(game["phase"], "roll")

        # First 6 launches to runway and GRANTS one extra roll
        game = make_game(4)
        set_turn(game, 0, 6, six_count=1)
        g.apply_move(game, 0, 0)
        self.assertEqual(game["players"][0]["planes"][0]["zone"], "runway")
        self.assertEqual(game["turn"], 0)
        self.assertEqual(game["phase"], "roll")
        self.assertEqual(game["six_count"], 1)

    def test_second_six_plays_normally_then_ends_turn(self):
        game = make_game(4)
        with patch.object(g.secrets, "randbelow", return_value=5):  # dice 6
            g.roll(game, 0)
        self.assertEqual(game["six_count"], 1)
        pub_roll = g.public_game(game, viewer_seat=0)
        self.assertEqual(pub_roll["last_roll_event"]["dice"], 6)
        self.assertEqual(pub_roll["last_roll_event"]["name"], "P0")
        g.apply_move(game, 0, 0)  # plane 0 airport -> runway
        self.assertEqual(game["turn"], 0)
        self.assertEqual(game["phase"], "roll")

        # Second 6 in same turn: still moves normally, then ends turn (no 3rd roll!)
        with patch.object(g.secrets, "randbelow", return_value=5):  # dice 6
            g.roll(game, 0)
        self.assertEqual(game["six_count"], 2)
        self.assertEqual(game["phase"], "move")
        g.apply_move(game, 0, 1)  # plane 1 airport -> runway
        self.assertEqual(game["players"][0]["planes"][1]["zone"], "runway")
        self.assertEqual(game["turn"], 1)
        self.assertEqual(game["phase"], "roll")
        self.assertEqual(game["six_count"], 0)

    def test_runway_enters_board_by_dice(self):
        game = make_game(4)
        cfg = game["config"]
        game["players"][0]["planes"][0] = {"zone": "runway", "pos": -1, "t": 0}
        set_turn(game, 0, 1)
        res = g.apply_move(game, 0, 0)
        self.assertEqual(game["players"][0]["planes"][0], {"zone": "board", "pos": cfg["first_pos"][0], "t": 0})
        self.assertEqual(res["last_move"]["path"][0]["kind"], "enter_board")

    def test_same_color_jump(self):
        game = make_game(4)
        cfg = game["config"]
        # seat 0: first_pos = 39, step 1 = 39 (color 3), step 2 = 40 (color 0 -> jump +4 -> 44)
        game["players"][0]["planes"][0] = {"zone": "board", "pos": 39, "t": 0}
        set_turn(game, 0, 1)
        res = g.apply_move(game, 0, 0)
        self.assertEqual(game["players"][0]["planes"][0]["pos"], 44)
        self.assertTrue(res["last_move"]["jump"])
        self.assertFalse(res["last_move"]["flight"])

    def test_linked_jump_then_flight(self):
        game = make_game(4)
        cfg = game["config"]
        fl = cfg["flights"][0]
        pre_jump = (fl["from"] - 4) % cfg["outer"]
        start_pos = (pre_jump - 1) % cfg["outer"]
        game["players"][0]["planes"][0] = {"zone": "board", "pos": start_pos, "t": 0}
        set_turn(game, 0, 1)
        res = g.apply_move(game, 0, 0)
        self.assertEqual(game["players"][0]["planes"][0]["pos"], fl["to"])
        self.assertTrue(res["last_move"]["jump"])
        self.assertTrue(res["last_move"]["flight"])
        self.assertEqual([p["kind"] for p in res["last_move"]["path"]], ["walk", "jump", "fly"])

    def test_linked_flight_then_jump(self):
        game = make_game(4)
        cfg = game["config"]
        fl = cfg["flights"][0]
        start_pos = (fl["from"] - 1) % cfg["outer"]
        game["players"][0]["planes"][0] = {"zone": "board", "pos": start_pos, "t": 0}
        set_turn(game, 0, 1)
        res = g.apply_move(game, 0, 0)
        expected = (fl["to"] + 4) % cfg["outer"]
        self.assertEqual(game["players"][0]["planes"][0]["pos"], expected)
        self.assertTrue(res["last_move"]["flight"])
        self.assertTrue(res["last_move"]["jump"])
        self.assertEqual([p["kind"] for p in res["last_move"]["path"]], ["walk", "fly", "jump"])

    def test_preview_matches_actual_final_pos(self):
        game = make_game(4)
        cfg = game["config"]
        fl = cfg["flights"][0]
        game["players"][0]["planes"][0] = {"zone": "board", "pos": (fl["from"] - 2) % cfg["outer"], "t": 0}
        set_turn(game, 0, 2)
        preview = game["moves"][0]["preview"]
        g.apply_move(game, 0, 0)
        self.assertEqual(game["players"][0]["planes"][0], preview)

    def test_turn_cell_stops_without_jump_and_allows_capture(self):
        game = make_game(4)
        cfg = game["config"]
        tp0 = cfg["turn_pos"][0]
        game["players"][0]["planes"][0] = {"zone": "board", "pos": (tp0 - 2) % cfg["outer"], "t": 0}
        set_turn(game, 0, 2)
        res = g.apply_move(game, 0, 0)
        # Stays on board at turn_pos, does NOT jump, and is NOT safe!
        self.assertEqual(game["players"][0]["planes"][0], {"zone": "board", "pos": tp0, "t": 0})
        self.assertFalse(res["last_move"]["jump"])
        self.assertFalse(res["last_move"]["safe"])

        # Opponent landing on player 0's turn cell CAN capture player 0!
        game["players"][1]["planes"][0] = {"zone": "board", "pos": (tp0 - 1) % cfg["outer"], "t": 0}
        set_turn(game, 1, 1)
        res2 = g.apply_move(game, 1, 0)
        self.assertEqual(len(res2["captured"]), 1)
        self.assertEqual(res2["captured"][0]["seat"], 0)
        self.assertEqual(res2["captured"][0]["at_pos"], tp0)
        self.assertEqual(game["players"][0]["planes"][0]["zone"], "airport")

        # Player 0 landing on own turn cell CAN also capture an opponent parked there!
        game["players"][0]["planes"][0] = {"zone": "board", "pos": (tp0 - 2) % cfg["outer"], "t": 0}
        set_turn(game, 0, 2)
        res3 = g.apply_move(game, 0, 0)
        self.assertEqual(len(res3["captured"]), 1)
        self.assertEqual(res3["captured"][0]["seat"], 1)
        self.assertEqual(res3["captured"][0]["at_pos"], tp0)
        self.assertEqual(game["players"][1]["planes"][0]["zone"], "airport")

    def test_turn_cell_enters_slide_and_bounces(self):
        game = make_game(4)
        cfg = game["config"]
        tp0 = cfg["turn_pos"][0]
        game["players"][0]["planes"][0] = {"zone": "board", "pos": (tp0 - 2) % cfg["outer"], "t": 0}
        set_turn(game, 0, 5)
        g.apply_move(game, 0, 0)
        self.assertEqual(game["players"][0]["planes"][0], {"zone": "slide", "pos": -1, "t": 3})

        # Bounce back from t=4 with dice=5 -> 4+5=9 -> 12-9=3
        game["players"][0]["planes"][0] = {"zone": "slide", "pos": -1, "t": 4}
        set_turn(game, 0, 5)
        res = g.apply_move(game, 0, 0)
        self.assertEqual(game["players"][0]["planes"][0]["t"], 3)
        self.assertEqual([s["t"] for s in res["last_move"]["path"]], [5, 6, 5, 4, 3])

    def test_capture_records_step_index_and_returns_to_airport(self):
        game = make_game(4)
        cfg = game["config"]
        # Pick an opponent-colored cell for player 0 (no jump)
        target = (cfg["first_pos"][0] + 2) % cfg["outer"]  # step 3 -> color != 0
        self.assertNotEqual(target % 4, 0)
        game["players"][0]["planes"][0] = {"zone": "board", "pos": (target - 2) % cfg["outer"], "t": 0}
        game["players"][1]["planes"][0] = {"zone": "board", "pos": target, "t": 0}
        set_turn(game, 0, 2)
        res = g.apply_move(game, 0, 0)
        self.assertEqual(len(res["captured"]), 1)
        self.assertEqual(res["captured"][0]["step_index"], 1)
        self.assertEqual(res["captured"][0]["at_pos"], target)
        self.assertEqual(game["players"][1]["planes"][0]["zone"], "airport")

        # Verify per-color capture stats exposed in public_game()
        pub = g.public_game(game, viewer_seat=0)
        p0 = pub["players"][0]
        p1 = pub["players"][1]
        self.assertEqual(p0["captures"], 1)
        self.assertEqual(len(p0["captures_detail"]), 1)
        self.assertEqual(p0["captures_detail"][0]["seat"], 1)
        self.assertEqual(p0["captures_detail"][0]["hex"], p1["hex"])
        self.assertEqual(p0["captures_detail"][0]["count"], 1)
        self.assertEqual(p0["captured_detail"], [])
        self.assertEqual(len(p1["captured_detail"]), 1)
        self.assertEqual(p1["captured_detail"][0]["seat"], 0)
        self.assertEqual(p1["captured_detail"][0]["hex"], p0["hex"])
        self.assertEqual(p1["captured_detail"][0]["count"], 1)

        # Second capture of a different color (seat 2) + stacking count on seat 1
        target2 = (cfg["first_pos"][0] + 1) % cfg["outer"]  # step 2 -> check opponent color
        if target2 % 4 == 0:
            target2 = (target2 + 1) % cfg["outer"]
        game["players"][0]["planes"][1] = {"zone": "board", "pos": (target2 - 1) % cfg["outer"], "t": 0}
        game["players"][1]["planes"][1] = {"zone": "board", "pos": target2, "t": 0}
        game["players"][2]["planes"][0] = {"zone": "board", "pos": target2, "t": 0}
        set_turn(game, 0, 1)
        res2 = g.apply_move(game, 0, 1)
        self.assertEqual(len(res2["captured"]), 2)
        for viewer in (0, 1, 2, 3):
            recent = g.public_game(game, viewer_seat=viewer)["recent_moves"]
            self.assertEqual([c["attack_total"] for c in recent[-1]["captures"]], [2, 3])
            hit_totals = {c["seat"]: c["hit_total"] for c in recent[-1]["captures"]}
            self.assertEqual(hit_totals, {1: 2, 2: 1})
        pub2 = g.public_game(game, viewer_seat=0)
        self.assertEqual(pub2["players"][0]["captures"], 3)
        self.assertEqual(
            [(x["seat"], x["count"]) for x in pub2["players"][0]["captures_detail"]],
            [(1, 2), (2, 1)],
        )
        self.assertEqual(
            [(x["seat"], x["count"]) for x in pub2["players"][1]["captured_detail"]],
            [(0, 2)],
        )
        self.assertEqual(
            [(x["seat"], x["count"]) for x in pub2["players"][2]["captured_detail"]],
            [(0, 1)],
        )

    def test_win_and_ranking(self):
        # 2-player game: 1st finisher leaves only 1 unfinished player, so game ends immediately.
        game2 = make_game(2)
        game2["players"][0]["planes"] = [
            {"zone": "slide", "pos": -1, "t": 6},
            {"zone": "slide", "pos": -1, "t": 6},
            {"zone": "slide", "pos": -1, "t": 6},
            {"zone": "slide", "pos": -1, "t": 5},
        ]
        set_turn(game2, 0, 1)
        res2 = g.apply_move(game2, 0, 3)
        self.assertTrue(res2["game_over"])
        self.assertEqual(game2["phase"], "over")
        self.assertEqual(game2["winner"], 0)
        self.assertEqual(game2["ranking"], [0, 1])

        # 4-player game: 1st finisher does not end the game; turns skip finished players until only 1 remains.
        game = make_game(4)
        game["players"][0]["planes"] = [
            {"zone": "slide", "pos": -1, "t": 6},
            {"zone": "slide", "pos": -1, "t": 6},
            {"zone": "slide", "pos": -1, "t": 6},
            {"zone": "slide", "pos": -1, "t": 5},
        ]
        set_turn(game, 0, 1)
        res = g.apply_move(game, 0, 3)
        self.assertFalse(res["game_over"])
        self.assertEqual(game["phase"], "roll")
        self.assertEqual(game["ranking"], [0])
        self.assertEqual(game["turn"], 1)

        # Finish seat 1 and seat 2 -> only seat 3 remains -> must end!
        game["players"][1]["planes"] = [
            {"zone": "slide", "pos": -1, "t": 6},
            {"zone": "slide", "pos": -1, "t": 6},
            {"zone": "slide", "pos": -1, "t": 6},
            {"zone": "slide", "pos": -1, "t": 5},
        ]
        set_turn(game, 1, 1)
        res_mid = g.apply_move(game, 1, 3)
        self.assertFalse(res_mid["game_over"])
        self.assertEqual(game["ranking"], [0, 1])

        game["players"][2]["planes"] = [
            {"zone": "slide", "pos": -1, "t": 6},
            {"zone": "slide", "pos": -1, "t": 6},
            {"zone": "slide", "pos": -1, "t": 6},
            {"zone": "slide", "pos": -1, "t": 5},
        ]
        set_turn(game, 2, 1)
        res_end = g.apply_move(game, 2, 3)
        self.assertTrue(res_end["game_over"])
        self.assertEqual(game["phase"], "over")
        self.assertEqual(game["winner"], 0)
        self.assertEqual(game["ranking"], [0, 1, 2, 3])

    def test_airport_pity_guarantee_within_three_rolls(self):
        game = make_game(2)
        p = game["players"][0]
        # With 4 planes in airport, 2 non-5/6 rolls trigger a guaranteed 5 or 6 on the 3rd roll.
        g.roll(game, 0, forced_dice=1)
        self.assertEqual(p["airport_dry_rolls"], 1)
        game["phase"] = "roll"
        g.roll(game, 0, forced_dice=4)
        self.assertEqual(p["airport_dry_rolls"], 2)
        game["phase"] = "roll"
        dice = g.roll(game, 0)
        self.assertIn(dice, (5, 6))
        self.assertEqual(p["airport_dry_rolls"], 0)

        # With exactly 3 planes in airport, pity still guarantees 5 or 6 on the 3rd roll.
        p["planes"][0] = {"zone": "board", "pos": 1, "t": 0}
        game["phase"] = "roll"
        g.roll(game, 0, forced_dice=2)
        game["phase"] = "roll"
        g.roll(game, 0, forced_dice=3)
        self.assertEqual(p["airport_dry_rolls"], 2)
        game["phase"] = "roll"
        dice2 = g.roll(game, 0)
        self.assertIn(dice2, (5, 6))
        self.assertEqual(p["airport_dry_rolls"], 0)

        # With <3 planes in airport, dry roll counter resets to 0.
        p["planes"][1] = {"zone": "board", "pos": 2, "t": 0}
        p["airport_dry_rolls"] = 2
        game["phase"] = "roll"
        g.roll(game, 0, forced_dice=1)
        self.assertEqual(p["airport_dry_rolls"], 0)


if __name__ == "__main__":
    unittest.main()
