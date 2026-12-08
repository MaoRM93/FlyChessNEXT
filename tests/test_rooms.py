# -*- coding: utf-8 -*-
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from server import rooms  # noqa: E402


class RoomManagerTest(unittest.TestCase):
    def setUp(self):
        self.mgr = rooms.RoomManager()

    def test_create_join_color_and_host_transfer(self):
        created = self.mgr.create("Host", "preset:pilot", "Test", 4)
        code, host = created["code"], created["token"]
        joined = self.mgr.join(code, "Guest", "preset:fox")
        guest = joined["token"]
        self.mgr.set_color(host, code, "red")
        with self.assertRaises(rooms.RoomError):
            self.mgr.set_color(guest, code, "red")
        self.mgr.set_color(guest, code, "blue")
        state = self.mgr.state(host, code)
        self.assertEqual(len(state["players"]), 2)
        self.assertTrue(state["can_start"])
        self.mgr.leave(host, code)
        state = self.mgr.state(guest, code)
        self.assertTrue(state["is_host"])
        self.assertEqual(state["host_name"], "Guest")

    def test_start_and_finished_reset_prunes_left_players(self):
        created = self.mgr.create("Host", "preset:pilot", "Test", 3)
        code, host = created["code"], created["token"]
        guest = self.mgr.join(code, "Guest", "preset:fox")["token"]
        leaver = self.mgr.join(code, "Leaver", "preset:cat")["token"]
        self.mgr.set_color(host, code, "red")
        self.mgr.set_color(guest, code, "blue")
        self.mgr.set_color(leaver, code, "green")
        self.mgr.start(host, code)
        room = self.mgr.rooms[code]
        self.assertEqual(room["status"], "playing")

        # Leaver leaves mid-game -> auto=True, left=True
        self.mgr.leave(leaver, code)
        # Polling state by leaver should NOT undo left/auto
        st = self.mgr.state(leaver, code)
        lp = next(p for p in st["players"] if p["name"] == "Leaver")
        self.assertTrue(lp["auto"])

        # Simulate finished game, then reset
        room["game"]["phase"] = "over"
        room["game"]["winner"] = 0
        room["game"]["ranking"] = [0, 1, 2]
        room["status"] = "finished"
        with self.assertRaises(rooms.RoomError):
            self.mgr.reset(guest, code)
        state = self.mgr.reset(host, code)
        self.assertEqual(state["status"], "waiting")
        self.assertEqual(state["round"], 2)
        # Leaver was pruned cleanly
        self.assertEqual(len(state["players"]), 2)
        self.assertTrue(all(p["name"] != "Leaver" for p in state["players"]))

    def test_polling_does_not_extend_last_active(self):
        created = self.mgr.create("Host", "preset:pilot", "Test", 2)
        code, host = created["code"], created["token"]
        room = self.mgr.rooms[code]
        room["last_active"] = 1000.0
        self.mgr.state(host, code)
        self.assertEqual(room["last_active"], 1000.0)

    def test_auto_tick_uses_plane_id(self):
        created = self.mgr.create("Host", "preset:pilot", "Auto", 2)
        code, host = created["code"], created["token"]
        guest = self.mgr.join(code, "Guest", "preset:fox")["token"]
        self.mgr.set_color(host, code, "red")
        self.mgr.set_color(guest, code, "blue")
        self.mgr.start(host, code)
        room = self.mgr.rooms[code]
        room["players"][0]["auto"] = True
        room["game"]["bot_act_at"] = 0
        for _ in range(8):
            self.mgr.tick()
            room["game"]["bot_act_at"] = 0
            room["game"]["auto_pass_at"] = 0
        self.assertGreater(room["game"]["version"], 2)

    def test_create_and_join_with_color_and_dev_mode(self):
        created = self.mgr.create("Host", max_players=4, color="red")
        code, host = created["code"], created["token"]
        self.assertEqual(created["room"]["you"]["color"], "red")
        with self.assertRaises(rooms.RoomError):
            self.mgr.join(code, "Dup", color="red")
        joined = self.mgr.join(code, "Guest", color="cyan")
        self.assertEqual(joined["room"]["you"]["color"], "cyan")
        self.assertTrue(self.mgr.state(host, code)["can_start"])
        # Non-dev room rejects dev endpoints
        with self.assertRaises(rooms.RoomError):
            self.mgr.dev_roll(host, code, 6)

        # Dev room creates all n seats started immediately & supports forced dice + presets
        dev = self.mgr.create_dev(5)
        dcode, dtoks = dev["code"], dev["tokens"]
        self.assertEqual(len(dtoks), 5)
        self.assertEqual(dev["room"]["status"], "playing")
        g = self.mgr.dev_roll(dtoks[0], dcode, 6)
        self.assertEqual(g["dice"], 6)
        st = self.mgr.dev_setup(dtoks[0], dcode, "crash")
        self.assertEqual(st["game"]["dice"], 2)
        self.assertTrue(len(st["game"]["moves"]) >= 1)

    def test_developer_achievement_scenarios(self):
        keys = (
            "double_capture", "revenge", "comeback", "double_six", "grounded",
            "airport_regular", "near_goal_loss", "first_finish", "clean_sweep",
        )
        victim_keys = {"grounded", "airport_regular", "near_goal_loss"}
        for count in range(2, 7):
            dev = self.mgr.create_dev(count)
            for key in keys:
                with self.subTest(count=count, key=key):
                    args = (dev["tokens"][0], dev["code"], "achievement_" + key)
                    if key == "near_goal_loss" and count < 4:
                        with self.assertRaises(rooms.RoomError):
                            self.mgr.dev_setup(*args)
                        continue
                    result = self.mgr.dev_setup(*args)
                    events = result["game"]["achievements"]
                    event, = events
                    self.assertEqual(event["key"], key)
                    self.assertEqual(event["role"], "victim" if key in victim_keys else "attacker")
                    self.assertEqual(event["seat"], int(key in ("airport_regular", "near_goal_loss")))
                    expected_title = rooms.engine.ACHIEVEMENT_TITLES[key]
                    expected_player = result["game"]["players"][event["seat"]]["name"]
                    self.assertTrue(any(
                        m.get("system") and expected_player in m.get("text", "") and expected_title in m.get("text", "")
                        for m in result["chat"]
                    ))

    def test_end_prompt_timeout_and_majority_vote(self):
        created = self.mgr.create("Host", "", max_players=3)
        code, t0 = created["code"], created["token"]
        t1 = self.mgr.join(code, "P2")["token"]
        t2 = self.mgr.join(code, "P3")["token"]
        self.mgr.set_color(t0, code, "red")
        self.mgr.set_color(t1, code, "blue")
        self.mgr.set_color(t2, code, "green")
        self.mgr.start(t0, code)

        room = self.mgr.rooms[code]
        g = room["game"]
        g["players"][0]["planes"] = [
            {"zone": "slide", "pos": -1, "t": 6},
            {"zone": "slide", "pos": -1, "t": 6},
            {"zone": "slide", "pos": -1, "t": 6},
            {"zone": "slide", "pos": -1, "t": 5},
        ]
        g["turn"] = 0
        g["phase"] = "roll"
        rooms.engine.roll(g, 0, forced_dice=1)
        self.mgr.move(t0, code, 3)

        # Prompt appears for host, game continues
        s0 = self.mgr.state(t0, code)
        self.assertEqual(s0["status"], "playing")
        self.assertIsNotNone(s0["end_prompt"])
        self.assertIsNone(s0["end_vote"])

        # Simulate 30s prompt timeout -> expires silently without starting vote
        room["end_prompt"]["expires_at"] = self.mgr._now() - 1
        self.mgr.tick()
        s0_after = self.mgr.state(t0, code)
        self.assertIsNone(s0_after["end_prompt"])
        self.assertIsNone(s0_after["end_vote"])
        self.assertEqual(s0_after["status"], "playing")

        # Re-open prompt and host starts vote -> majority (2/3) ends game
        room["end_prompt"] = {"id": 99, "seat": 0, "name": "Host", "expires_at": self.mgr._now() + 30}
        started = self.mgr.respond_end_prompt(t0, code, "start_vote")
        self.assertIsNone(started["end_prompt"])
        self.assertIsNotNone(started["end_vote"])
        self.assertEqual(started["end_vote"]["yes"], 1)
        self.assertEqual(started["end_vote"]["needed"], 2)

        # P2 votes agree -> 2/3 >= needed -> game ends!
        voted = self.mgr.cast_end_vote(t1, code, True)
        self.assertEqual(voted["status"], "finished")
        self.assertEqual(voted["game"]["phase"], "over")
        self.assertIsNone(voted["end_vote"])


if __name__ == "__main__":
    unittest.main()
