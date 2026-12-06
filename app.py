#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Sky Racers — 飞行棋在线对战.

    python3 app.py --host 127.0.0.1 --port 8000
"""
import argparse
import os
import sys

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, BASE_DIR)

from server.http_server import main  # noqa: E402


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    main(args.host, args.port)
