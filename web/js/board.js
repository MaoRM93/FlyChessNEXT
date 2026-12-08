/* Colored truncated-polygon Flight Chess board with Material SVG airplane & crash animations */
(function () {
  "use strict";

  const SIZE = 880;
  const CX = SIZE / 2;
  const CY = SIZE / 2;
  const PLANE_SVG_PATH =
    "M21 16v-2l-8-5V3.5c0-.83-.67-1.5-1.5-1.5S10 2.67 10 3.5V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z";
  const PLANE_PATH2D = typeof Path2D !== "undefined" ? new Path2D(PLANE_SVG_PATH) : null;

  function rgba(hex, alpha) {
    if (!hex || hex[0] !== "#") return "rgba(120,140,180," + alpha + ")";
    const n = parseInt(hex.slice(1), 16);
    return "rgba(" + ((n >> 16) & 255) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + alpha + ")";
  }

  function roundRect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function insetPoly(pts, d) {
    const n = pts.length;
    if (n < 3 || d <= 0) return pts;
    let area = 0;
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      area += a.x * b.y - b.x * a.y;
    }
    const sign = area >= 0 ? 1 : -1;
    const edges = [];
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = (-dy / len) * sign;
      const ny = (dx / len) * sign;
      edges.push({ x1: a.x + nx * d, y1: a.y + ny * d, dx, dy });
    }
    const out = [];
    for (let i = 0; i < n; i++) {
      const e1 = edges[(i - 1 + n) % n];
      const e2 = edges[i];
      const det = e1.dx * e2.dy - e1.dy * e2.dx;
      if (Math.abs(det) < 1e-6) {
        out.push({ x: e2.x1, y: e2.y1 });
      } else {
        const t = ((e2.x1 - e1.x1) * e2.dy - (e2.y1 - e1.y1) * e2.dx) / det;
        out.push({ x: e1.x1 + e1.dx * t, y: e1.y1 + e1.dy * t });
      }
    }
    return out;
  }

  function roundPoly(ctx, pts, r) {
    const n = pts.length;
    if (n < 3) return;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const p0 = pts[(i - 1 + n) % n];
      const p1 = pts[i];
      const p2 = pts[(i + 1) % n];
      const d1 = Math.hypot(p1.x - p0.x, p1.y - p0.y) || 1;
      const d2 = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1;
      const rad = Math.min(r, d1 * 0.36, d2 * 0.36);
      const sx = p1.x + ((p0.x - p1.x) / d1) * rad;
      const sy = p1.y + ((p0.y - p1.y) / d1) * rad;
      const ex = p1.x + ((p2.x - p1.x) / d2) * rad;
      const ey = p1.y + ((p2.y - p1.y) / d2) * rad;
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
      ctx.quadraticCurveTo(p1.x, p1.y, ex, ey);
    }
    ctx.closePath();
  }

  function easeOutCubic(t) {
    return 1 - Math.pow(1 - t, 3);
  }

  function easeInOutQuad(t) {
    return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  }

  class Board {
    constructor(canvas, opts) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.opts = opts || {};
      this.game = null;
      this.mySeat = null;
      this.moves = [];
      this.movable = new Set();
      this.hover = null;

      this.model = null;
      this.staticCanvas = document.createElement("canvas");
      this.staticKey = "";

      this.lastMoveId = 0;
      this.initializedForGame = null;
      this.moveQueue = [];
      this.moveAnim = null;
      this.stepIndex = -1;
      this.pinnedVictims = new Map();
      this.knockbacks = [];
      this.impacts = [];
      this.shakeUntil = 0;

      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.canvas.width = SIZE * this.dpr;
      this.canvas.height = SIZE * this.dpr;
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

      this._bind();
      this._loop = this._loop.bind(this);
      this.raf = requestAnimationFrame(this._loop);
    }

    destroy() {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      this._unbind();
    }

    isBusy() {
      return Boolean(
        (this.moveAnim && !this.moveAnim.ended) ||
        this.moveQueue.length > 0 ||
        this.knockbacks.length > 0
      );
    }

    _bind() {
      this._onDown = (e) => {
        const hit = this._hitTest(e);
        if (hit != null && this.opts.onPlane) this.opts.onPlane(hit);
      };
      this._onMove = (e) => {
        const hit = this._hitTest(e);
        this.hover = hit;
        this.canvas.style.cursor = hit != null ? "pointer" : "default";
      };
      this._onLeave = () => {
        this.hover = null;
        this.canvas.style.cursor = "default";
      };
      this._onAirportClick = (event) => {
        const target = this.model?.players.find((player, seat) => {
          if (seat === this.mySeat) return false;
          const r = this.airportRect(seat);
          return event.clientX >= r.left && event.clientX <= r.right &&
            event.clientY >= r.top && event.clientY <= r.bottom;
        });
        if (target && this.opts.onAirport) {
          event.stopPropagation();
          const seat = this.model.players.indexOf(target);
          this.opts.onAirport(seat, this.airportRect(seat));
        }
      };
      this.canvas.addEventListener("click", this._onAirportClick);
      this.canvas.addEventListener("pointerdown", this._onDown);
      this.canvas.addEventListener("pointermove", this._onMove);
      this.canvas.addEventListener("pointerleave", this._onLeave);
      this._onResize = () => this._fitSquare();
      window.addEventListener("resize", this._onResize);
      if (typeof ResizeObserver !== "undefined" && this.canvas.parentElement) {
        this._resizeObserver = new ResizeObserver(this._onResize);
        this._resizeObserver.observe(this.canvas.parentElement);
      }
      this._fitSquare();
    }

    _unbind() {
      this.canvas.removeEventListener("click", this._onAirportClick);
      this.canvas.removeEventListener("pointerdown", this._onDown);
      this.canvas.removeEventListener("pointermove", this._onMove);
      this.canvas.removeEventListener("pointerleave", this._onLeave);
      window.removeEventListener("resize", this._onResize);
      if (this._resizeObserver) {
        this._resizeObserver.disconnect();
        this._resizeObserver = null;
      }
    }

    _fitSquare() {
      const wrap = this.canvas.parentElement;
      if (!wrap) return;
      const cs = getComputedStyle(wrap);
      const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
      const availW = wrap.clientWidth - padX;
      const availH = wrap.clientHeight - padY;
      const mobile = window.innerWidth <= 979;
      const dev = document.body.classList.contains("dev-active");
      const reserveY = mobile ? (dev ? 136 : 86) : (dev ? 186 : 136);
      const vhCap = Math.max(200, (window.innerHeight || 800) - reserveY);
      const maxH = availH > 0 ? Math.min(availH, vhCap) : vhCap;
      if (availW <= 0 || maxH <= 0) return;
      const side = Math.floor(Math.min(availW, maxH));
      if (side > 0) {
        this.canvas.style.width = side + "px";
        this.canvas.style.height = side + "px";
      }
    }

    setState(game, mySeat) {
      this._fitSquare();
      if (!game) {
        this.game = null;
        this.model = null;
        this.moves = [];
        this.movable.clear();
        this.moveQueue = [];
        this.moveAnim = null;
        this.pinnedVictims.clear();
        this.knockbacks = [];
        this.impacts = [];
        this.lastMoveId = 0;
        this.initializedForGame = null;
        return;
      }

      const isNewGame = this.initializedForGame !== game.started;
      this.game = game;
      this.mySeat = mySeat;
      this.moves = game.moves || [];
      this.movable = new Set(this.moves.map((m) => m.plane));
      this._ensureModel();

      if (isNewGame) {
        this.initializedForGame = game.started;
        this.moveQueue = [];
        this.moveAnim = null;
        this.pinnedVictims.clear();
        this.knockbacks = [];
        this.impacts = [];
        // If joining mid-game (already many moves in), skip old replay;
        // if brand new game (move 0 or 1), animate from move 1!
        const latest = game.last_move ? game.last_move.id : 0;
        this.lastMoveId = latest > 1 ? latest : 0;
      }

      const recent = Array.isArray(game.recent_moves) && game.recent_moves.length
        ? game.recent_moves
        : (game.last_move ? [game.last_move] : []);

      for (const mv of recent) {
        if (mv && mv.id > this.lastMoveId) {
          this.lastMoveId = mv.id;
          this.moveQueue.push(mv);
        }
      }
      if (!this.moveAnim && this.moveQueue.length > 0) {
        this._startNextMove();
      }
    }

    _mobileScale() {
      const cssW = this.canvas.clientWidth || 600;
      if (cssW >= 540) return 1.0;
      return Math.min(1.34, 1.0 + (540 - cssW) / 620);
    }

    // ------------------------------------------------------------ geometry model
    _ensureModel() {
      const cfg = this.game.config;
      const theme = document.documentElement.getAttribute("data-theme") || "dark";
      const compact = (this.canvas.clientWidth || 600) < 520 ? "m" : "d";
      const colorsSig = this.game.players.map((p) => p.seat + ":" + p.hex + ":" + p.name).join("|");
      const key = cfg.player_count + ":" + cfg.outer + ":" + theme + ":" + compact + ":" + colorsSig;
      if (this.model && this.staticKey === key) return;
      this.staticKey = key;
      this.model = this._buildModel(cfg, this.game.players);
      this._bakeStaticBoard();
    }

    _buildModel(cfg, gamePlayers) {
      if (cfg.player_count === 4) {
        return this._buildModel4(cfg, gamePlayers);
      }
      const n = cfg.player_count;
      const S = cfg.segment;
      const M = cfg.outer;
      const c1 = cfg.c1;
      const c2 = cfg.c2;
      const inner = cfg.inner;
      const R = n === 2 ? 296 : 292;

      const mSteps = c2 - c1;
      const kSteps = S - mSteps;
      const dTheta = (Math.PI * 2) / n;
      const half = dTheta / 2;
      const u = Math.atan2(mSteps * Math.sin(half), kSteps + mSteps * Math.cos(half));
      const alphaMain = 2 * u;
      const stepLen = (2 * R * Math.sin(u)) / mSteps;

      const sectorAngles = [];
      const cornersL = [];
      const cornersR = [];
      for (let s = 0; s < n; s++) {
        const th = -Math.PI / 2 + s * dTheta;
        sectorAngles.push(th);
        const aL = th - alphaMain / 2;
        const aR = th + alphaMain / 2;
        cornersL.push({ x: CX + Math.cos(aL) * R, y: CY + Math.sin(aL) * R });
        cornersR.push({ x: CX + Math.cos(aR) * R, y: CY + Math.sin(aR) * R });
      }

      const cells = new Array(M);
      for (let s = 0; s < n; s++) {
        const L = cornersL[s];
        const Rv = cornersR[s];
        const nextL = cornersL[(s + 1) % n];

        const mainAng = Math.atan2(Rv.y - L.y, Rv.x - L.x);
        for (let local = c1; local <= c2; local++) {
          const f = (local - c1) / mSteps;
          const pos = s * S + local;
          cells[pos] = {
            pos,
            colorIdx: pos % n,
            x: L.x + (Rv.x - L.x) * f,
            y: L.y + (Rv.y - L.y) * f,
            tangent: mainAng,
            isCorner: local === c1 || local === c2,
            isTurn: local === cfg.mid,
          };
        }

        const connAng = Math.atan2(nextL.y - Rv.y, nextL.x - Rv.x);
        for (let step = 1; step < kSteps; step++) {
          const f = step / kSteps;
          const pos = (s * S + c2 + step) % M;
          cells[pos] = {
            pos,
            colorIdx: pos % n,
            x: Rv.x + (nextL.x - Rv.x) * f,
            y: Rv.y + (nextL.y - Rv.y) * f,
            tangent: connAng,
            isCorner: false,
            isTurn: false,
          };
        }
      }

      const players = gamePlayers.map((gp) => {
        const seat = gp.seat;
        const sHome = cfg.home_edges[seat];
        const turnPos = cfg.turn_pos[seat];
        const firstPos = cfg.first_pos[seat];
        const flight = cfg.flights[seat];
        const armAngle = sectorAngles[sHome];
        const turnCell = cells[turnPos];
        const outerR = Math.hypot(turnCell.x - CX, turnCell.y - CY);
        const centerR = 54;

        const slide = [];
        for (let k = 1; k < inner; k++) {
          const r = outerR - 18 - (outerR - 18 - centerR) * ((k - 0.35) / (inner - 0.8));
          slide.push({
            t: k,
            x: CX + Math.cos(armAngle) * r,
            y: CY + Math.sin(armAngle) * r,
            angle: armAngle,
          });
        }

        const firstCell = cells[firstPos];
        const connStart = cornersR[sHome];
        const connEnd = cornersL[(sHome + 1) % n];
        const connDx = connEnd.x - connStart.x;
        const connDy = connEnd.y - connStart.y;
        const connLen = Math.hypot(connDx, connDy) || 1;
        const tx = connDx / connLen;
        const ty = connDy / connLen;
        let nx = ty;
        let ny = -tx;
        const midX = (connStart.x + connEnd.x) / 2;
        const midY = (connStart.y + connEnd.y) / 2;
        if (nx * (midX - CX) + ny * (midY - CY) < 0) {
          nx = -nx;
          ny = -ny;
        }

        const runwayDist = Math.max(36, Math.min(46, stepLen * 1.05));
        const runway = {
          x: firstCell.x + nx * runwayDist,
          y: firstCell.y + ny * runwayDist,
          nx, ny,
          targetX: firstCell.x,
          targetY: firstCell.y,
          heading: Math.atan2(firstCell.y - (firstCell.y + ny * runwayDist), firstCell.x - (firstCell.x + nx * runwayDist)),
        };

        const apOut = n === 6 ? 94 : n === 5 ? 92 : 96;
        const airport = {
          x: midX + nx * apOut + tx * -24,
          y: midY + ny * apOut + ty * -24,
          size: n >= 5 ? 74 : 82,
        };

        cells[flight.from].flightRole = "from";
        cells[flight.to].flightRole = "to";

        return {
          seat,
          name: gp.name,
          hex: gp.hex,
          armAngle,
          turnPos,
          firstPos,
          flight,
          slide,
          runway,
          airport,
        };
      });

      // Compute tight bounding box across cells, runways, airports & labels so canvas has zero wasted margin
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      const expand = (x, y, padX, padTop, padBot) => {
        if (x - padX < minX) minX = x - padX;
        if (x + padX > maxX) maxX = x + padX;
        if (y - padTop < minY) minY = y - padTop;
        if (y + padBot > maxY) maxY = y + padBot;
      };
      cells.forEach((c) => expand(c.x, c.y, 24, 24, 24));
      players.forEach((pl) => {
        expand(pl.runway.x, pl.runway.y, 20, 20, 20);
        const hs = pl.airport.size / 2;
        expand(pl.airport.x, pl.airport.y, hs + 6, hs + 24, hs + 24);
      });

      const span = Math.max(maxX - minX, maxY - minY) || SIZE;
      const fitScale = (SIZE - 24) / span;
      const midBx = (minX + maxX) / 2;
      const midBy = (minY + maxY) / 2;
      const txPt = (pt) => {
        pt.x = CX + (pt.x - midBx) * fitScale;
        pt.y = CY + (pt.y - midBy) * fitScale;
      };

      const center = { x: CX + (CX - midBx) * fitScale, y: CY + (CY - midBy) * fitScale };
      cornersL.forEach(txPt);
      cornersR.forEach(txPt);
      cells.forEach(txPt);
      players.forEach((pl) => {
        pl.slide.forEach(txPt);
        txPt(pl.runway);
        pl.runway.targetX = CX + (pl.runway.targetX - midBx) * fitScale;
        pl.runway.targetY = CY + (pl.runway.targetY - midBy) * fitScale;
        txPt(pl.airport);
        pl.airport.size = pl.airport.size * fitScale;
      });

      return {
        n, S, M, inner,
        isClassic4: false,
        stepLen: stepLen * fitScale,
        fitScale,
        center,
        cells, players, cornersL, cornersR,
      };
    }

    _buildModel4(cfg, gamePlayers) {
      const n = 4;
      const S = 13;
      const M = 52;
      const inner = cfg.inner;
      const PAD = 8;
      const G = SIZE - PAD * 2;
      const u = G / 15;

      const rot = (gx, gy, times) => {
        let x = gx, y = gy;
        for (let k = 0; k < times; k++) {
          const nx = 15 - y;
          const ny = x;
          x = nx;
          y = ny;
        }
        return { x: PAD + x * u, y: PAD + y * u };
      };
      const rotPoly = (pts, times) => pts.map(([gx, gy]) => rot(gx, gy, times));

      // Arm 0 (Top arm, local 0..12) in 15x15 classic cross layout
      const arm0 = [
        { poly: [[3.4, 3.4], [5.1, 3.4], [5.1, 5.1]],                cx: 4.53, cy: 3.97, tang: -Math.PI / 2, isCorner: true },
        { poly: [[3.4, 2.5], [5.1, 2.5], [5.1, 3.4], [3.4, 3.4]],    cx: 4.25, cy: 2.95, tang: -Math.PI / 2, isCorner: false },
        { poly: [[3.4, 1.6], [5.1, 1.6], [5.1, 2.5], [3.4, 2.5]],    cx: 4.25, cy: 2.05, tang: -Math.PI / 2, isCorner: false },
        { poly: [[3.4, 1.6], [5.1, 0.0], [5.1, 1.6]],                cx: 4.53, cy: 1.07, tang: -Math.PI / 4, isCorner: false },
        { poly: [[5.1, 0.0], [6.06, 0.0], [6.06, 1.6], [5.1, 1.6]],  cx: 5.58, cy: 0.80, tang: 0,            isCorner: false },
        { poly: [[6.06, 0.0], [7.02, 0.0], [7.02, 1.6], [6.06, 1.6]], cx: 6.54, cy: 0.80, tang: 0,           isCorner: false },
        { poly: [[7.02, 0.0], [7.98, 0.0], [7.98, 1.6], [7.02, 1.6]], cx: 7.50, cy: 0.80, tang: 0,           isCorner: false, isTurn: true },
        { poly: [[7.98, 0.0], [8.94, 0.0], [8.94, 1.6], [7.98, 1.6]], cx: 8.46, cy: 0.80, tang: 0,           isCorner: false },
        { poly: [[8.94, 0.0], [9.90, 0.0], [9.90, 1.6], [8.94, 1.6]], cx: 9.42, cy: 0.80, tang: 0,           isCorner: false },
        { poly: [[9.9, 0.0], [11.6, 1.6], [9.9, 1.6]],               cx: 10.47, cy: 1.07, tang: Math.PI / 4, isCorner: false },
        { poly: [[9.9, 1.6], [11.6, 1.6], [11.6, 2.5], [9.9, 2.5]],  cx: 10.75, cy: 2.05, tang: Math.PI / 2, isCorner: false },
        { poly: [[9.9, 2.5], [11.6, 2.5], [11.6, 3.4], [9.9, 3.4]],  cx: 10.75, cy: 2.95, tang: Math.PI / 2, isCorner: false },
        { poly: [[9.9, 3.4], [11.6, 3.4], [9.9, 5.1]],               cx: 10.47, cy: 3.97, tang: Math.PI / 2, isCorner: true },
      ];

      const cells = new Array(M);
      for (let s = 0; s < 4; s++) {
        for (let local = 0; local < S; local++) {
          const def = arm0[local];
          const pos = s * S + local;
          const pt = rot(def.cx, def.cy, s);
          cells[pos] = {
            pos,
            colorIdx: pos % 4,
            x: pt.x,
            y: pt.y,
            tangent: def.tang + s * (Math.PI / 2),
            poly: rotPoly(def.poly, s),
            isCorner: Boolean(def.isCorner),
            isTurn: Boolean(def.isTurn),
          };
        }
      }

      // Cross silhouette outline for subtle Material surface backing
      const crossBacking = [
        [5.1, 0.0], [9.9, 0.0], [11.6, 1.6], [11.6, 3.4], [13.4, 3.4], [15.0, 5.1],
        [15.0, 9.9], [13.4, 11.6], [11.6, 11.6], [11.6, 13.4], [9.9, 15.0],
        [5.1, 15.0], [3.4, 13.4], [3.4, 11.6], [1.6, 11.6], [0.0, 9.9],
        [0.0, 5.1], [1.6, 3.4], [3.4, 3.4], [3.4, 1.6],
      ].map(([gx, gy]) => ({ x: PAD + gx * u, y: PAD + gy * u }));

      const slideYs = [2.15, 2.96, 3.77, 4.58, 5.39];
      const goalTri0 = [[5.95, 5.95], [9.05, 5.95], [7.5, 7.5]];
      const goalPt0 = [7.5, 6.45];

      const players = gamePlayers.map((gp) => {
        const seat = gp.seat;
        const sHome = cfg.home_edges[seat];
        const turnPos = cfg.turn_pos[seat];
        const firstPos = cfg.first_pos[seat];
        const flight = cfg.flights[seat];
        const armAngle = -Math.PI / 2 + sHome * (Math.PI / 2);

        const slide = slideYs.map((gy, idx) => {
          const pt = rot(7.5, gy, sHome);
          return { t: idx + 1, x: pt.x, y: pt.y, angle: armAngle };
        });
        const goalCenter = rot(goalPt0[0], goalPt0[1], sHome);
        const goalTri = rotPoly(goalTri0, sHome);

        // Corner square airport pad (sHome=0 -> Top-Right)
        const apBox = rotPoly([[12.32, 0.12], [14.88, 0.12], [14.88, 2.68], [12.32, 2.68]], sHome);
        const apCenter = rot(13.60, 1.40, sHome);
        const apSlots = [
          rot(12.96, 0.76, sHome),
          rot(14.24, 0.76, sHome),
          rot(12.96, 2.04, sHome),
          rot(14.24, 2.04, sHome),
        ];
        // Horizontal nickname cleanly in the wide strip between airport and horizontal arm
        const labelGrid = [[13.60, 3.04], [13.60, 11.96], [1.40, 11.96], [1.40, 3.04]][sHome];
        const labelPt = { x: PAD + labelGrid[0] * u, y: PAD + labelGrid[1] * u };

        // Runway sits cleanly between airport and first_pos
        const rwCenter = rot(12.02, 3.02, sHome);
        const firstCell = cells[firstPos];
        const heading = Math.atan2(firstCell.y - rwCenter.y, firstCell.x - rwCenter.x);
        const runway = {
          x: rwCenter.x,
          y: rwCenter.y,
          targetX: firstCell.x,
          targetY: firstCell.y,
          heading,
        };

        cells[flight.from].flightRole = "from";
        cells[flight.to].flightRole = "to";

        // Straight dashed flight shortcut across arm s_flight
        const sFlight = Math.floor(flight.from / S);
        const flSeg1 = [rot(5.26, 4.24, sFlight), rot(6.86, 4.24, sFlight)];
        const flSeg2 = [rot(8.14, 4.24, sFlight), rot(9.74, 4.24, sFlight)];

        return {
          seat,
          name: gp.name,
          hex: gp.hex,
          sHome,
          armAngle,
          turnPos,
          firstPos,
          flight,
          slide,
          goalCenter,
          goalTri,
          flSeg1,
          flSeg2,
          runway,
          airport: {
            x: apCenter.x,
            y: apCenter.y,
            size: 2.56 * u,
            box: apBox,
            slots: apSlots,
            labelPt,
          },
        };
      });

      return {
        n, S, M, inner, u,
        isClassic4: true,
        stepLen: u * 0.96,
        fitScale: 1.0,
        center: { x: CX, y: CY },
        crossBacking,
        cells, players,
      };
    }

    _palette() {
      const light = document.documentElement.getAttribute("data-theme") === "light";
      return light
        ? {
            bg1: "#fbfcff",
            bg2: "#eef3fc",
            track: "#ffffff",
            stroke: "#cbd6ea",
            text: "#121c2d",
            muted: "#5b6b86",
            center: "#ffffff",
            ringFill: "rgba(255,255,255,0.55)",
          }
        : {
            bg1: "#141d31",
            bg2: "#0d1424",
            track: "#1b2640",
            stroke: "rgba(160,188,240,0.18)",
            text: "#e8eefb",
            muted: "#8ea0c2",
            center: "#121a2d",
            ringFill: "rgba(25,36,62,0.45)",
          };
    }

    _airportSlot(seat, index) {
      const ap = this.model.players[seat].airport;
      if (this.model.isClassic4 && ap.slots) {
        const s = ap.slots[index % 4];
        return { x: s.x, y: s.y, angle: -Math.PI / 2 };
      }
      const off = ap.size * 0.22;
      const slots = [[-off, -off], [off, -off], [-off, off], [off, off]];
      const s = slots[index % 4];
      return { x: ap.x + s[0], y: ap.y + s[1], angle: -Math.PI / 2 };
    }

    _runwayPoint(seat) {
      const rw = this.model.players[seat].runway;
      return { x: rw.x, y: rw.y, angle: rw.heading };
    }

    _goalPoint(seat, index) {
      const pl = this.model.players[seat];
      if (this.model.isClassic4 && pl.goalCenter) {
        const ang = (Math.PI * 2 * (index % 4)) / 4 - Math.PI / 4;
        return {
          x: pl.goalCenter.x + Math.cos(ang) * 11,
          y: pl.goalCenter.y + Math.sin(ang) * 11,
          angle: pl.armAngle + Math.PI,
        };
      }
      const ctr = this.model.center;
      const r = 28 * this.model.fitScale;
      const a = pl.armAngle + (index - 1.5) * 0.19;
      return { x: ctr.x + Math.cos(a) * r, y: ctr.y + Math.sin(a) * r, angle: pl.armAngle + Math.PI };
    }

    _pointForState(state, seat, index) {
      if (!state || !this.model) return { x: CX, y: CY, angle: 0 };
      if (state.zone === "airport") return this._airportSlot(seat, index);
      if (state.zone === "runway") return this._runwayPoint(seat);
      if (state.zone === "slide") {
        if (state.t >= this.model.inner) return this._goalPoint(seat, index);
        const sc = this.model.players[seat].slide[Math.max(0, state.t - 1)];
        return { x: sc.x, y: sc.y, angle: sc.angle + Math.PI };
      }
      const cell = this.model.cells[state.pos];
      return { x: cell.x, y: cell.y, angle: cell.tangent };
    }

    _flightControlPoint(a, b) {
      if (this.model && this.model.isClassic4) {
        return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      }
      const ctr = this.model ? this.model.center : { x: CX, y: CY };
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      let nx = -dy / len;
      let ny = dx / len;
      if (nx * (ctr.x - mx) + ny * (ctr.y - my) < 0) {
        nx = -nx;
        ny = -ny;
      }
      const bend = 30 * (this.model ? this.model.fitScale : 1);
      return { x: mx + nx * bend, y: my + ny * bend };
    }

    // ------------------------------------------------------------ static board cache
    _bakeStaticBoard() {
      if (this.model && this.model.isClassic4) {
        this._bakeStaticBoard4();
        return;
      }
      const m = this.model;
      const P = this._palette();
      this.staticCanvas.width = SIZE * this.dpr;
      this.staticCanvas.height = SIZE * this.dpr;
      const ctx = this.staticCanvas.getContext("2d");
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, SIZE, SIZE);

      // Background
      const bg = ctx.createRadialGradient(CX, CY, 30, CX, CY, SIZE * 0.65);
      bg.addColorStop(0, P.bg1);
      bg.addColorStop(1, P.bg2);
      roundRect(ctx, 0, 0, SIZE, SIZE, 20);
      ctx.fillStyle = bg;
      ctx.fill();

      // Truncated polygon ring (pure tonal color block, zero outline)
      ctx.save();
      ctx.beginPath();
      for (let s = 0; s < m.n; s++) {
        const L = m.cornersL[s];
        const Rv = m.cornersR[s];
        if (s === 0) ctx.moveTo(L.x, L.y);
        else ctx.lineTo(L.x, L.y);
        ctx.lineTo(Rv.x, Rv.y);
      }
      ctx.closePath();
      ctx.fillStyle = P.ringFill;
      ctx.fill();
      ctx.strokeStyle = P.track;
      ctx.lineWidth = Math.min(44, m.stepLen * 1.05);
      ctx.lineJoin = "round";
      ctx.stroke();
      ctx.restore();

      // Flight chords (with arrowheads)
      m.players.forEach((pl) => {
        const a = m.cells[pl.flight.from];
        const b = m.cells[pl.flight.to];
        this._drawCurvedArrow(ctx, a, b, rgba(pl.hex, 0.42), 2.2, [7, 5], 8);
      });

      // Slides
      const ctr = m.center;
      const fs = m.fitScale;
      const ms = this._mobileScale();
      m.players.forEach((pl) => {
        const turnCell = m.cells[pl.turnPos];
        ctx.save();
        ctx.strokeStyle = rgba(pl.hex, 0.18);
        ctx.lineWidth = 24 * fs;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(turnCell.x, turnCell.y);
        ctx.lineTo(ctr.x + Math.cos(pl.armAngle) * 50 * fs, ctr.y + Math.sin(pl.armAngle) * 50 * fs);
        ctx.stroke();
        ctx.restore();

        pl.slide.forEach((sc, idx) => {
          const sz = (m.n === 2 ? 22 : 24) * fs;
          ctx.save();
          ctx.translate(sc.x, sc.y);
          ctx.rotate(sc.angle + Math.PI / 2);
          roundRect(ctx, -sz / 2, -sz / 2, sz, sz, 7 * fs);
          ctx.fillStyle = P.track;
          ctx.fill();
          ctx.fillStyle = rgba(pl.hex, 0.34 + (idx + 1) * 0.11);
          ctx.fill();
          ctx.restore();
        });
      });

      // Center Goal (pure tonal color blocks, zero outline)
      ctx.save();
      const goalR = 46 * fs;
      m.players.forEach((pl) => {
        const a0 = pl.armAngle - Math.PI / m.n + 0.03;
        const a1 = pl.armAngle + Math.PI / m.n - 0.03;
        ctx.beginPath();
        ctx.moveTo(ctr.x, ctr.y);
        ctx.arc(ctr.x, ctr.y, goalR, a0, a1);
        ctx.closePath();
        ctx.fillStyle = rgba(pl.hex, 0.44);
        ctx.fill();
      });
      ctx.beginPath();
      ctx.arc(ctr.x, ctr.y, 21 * fs * Math.min(1.18, ms), 0, Math.PI * 2);
      ctx.fillStyle = P.center;
      ctx.fill();
      ctx.fillStyle = P.text;
      ctx.font = "800 " + Math.round(12 * fs * Math.min(1.22, ms)) + "px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("终点", ctr.x, ctr.y + 0.5);
      ctx.restore();

      // Colored outer cells (pure rounded color blocks, zero border)
      const cellSz = Math.max(22, Math.min(34, m.stepLen * 0.82));
      m.cells.forEach((cell) => {
        const owner = m.players[cell.colorIdx];
        const w = cell.isCorner ? cellSz + 5 : cell.isTurn ? cellSz + 4 : cellSz;
        const h = w;

        ctx.save();
        ctx.translate(cell.x, cell.y);
        if (!cell.isCorner && !cell.isTurn) ctx.rotate(cell.tangent);
        roundRect(ctx, -w / 2, -h / 2, w, h, cell.isTurn ? 11 : cell.isCorner ? 10 : 8);
        ctx.fillStyle = P.track;
        ctx.fill();
        ctx.fillStyle = rgba(owner.hex, cell.isCorner || cell.isTurn ? 0.44 : 0.28);
        ctx.fill();
        ctx.strokeStyle = rgba(owner.hex, cell.isCorner || cell.isTurn ? 0.70 : 0.46);
        ctx.lineWidth = 1.4;
        ctx.stroke();

        // Cell icon (pure filled glyphs)
        const cellInk = document.documentElement.dataset.theme === "dark" ? "#ffffff" : owner.hex;
        ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        ctx.translate(cell.x, cell.y);
        if (cell.isTurn) {
          const inAng = Math.atan2(ctr.y - cell.y, ctr.x - cell.x);
          ctx.rotate(inAng);
          ctx.fillStyle = cellInk;
          ctx.beginPath();
          ctx.moveTo(-4, -5.5);
          ctx.lineTo(5.5, 0);
          ctx.lineTo(-4, 5.5);
          ctx.closePath();
          ctx.fill();
        } else if (cell.isCorner && cell.flightRole === "from") {
          const target = m.cells[owner.flight.to];
          const ang = Math.atan2(target.y - cell.y, target.x - cell.x);
          this._drawMiniFlightGlyph(ctx, 0, 0, 15, ang, cellInk);
        } else if (cell.isCorner) {
          ctx.beginPath();
          ctx.arc(0, 0, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = cellInk;
          ctx.globalAlpha = 0.82;
          ctx.fill();
          ctx.globalAlpha = 1;
        }
        ctx.restore();
      });

      // Runways & Airports (pure color blocks, zero borders)
      m.players.forEach((pl) => {
        const rw = pl.runway;
        const ap = pl.airport;

        // Airport -> Runway dashed connector
        this._drawStraightArrow(ctx, ap.x, ap.y, rw.x, rw.y, rgba(pl.hex, 0.45), 1.6 * fs, [4, 4], 7 * fs);
        // Runway -> First board cell arrow
        this._drawStraightArrow(
          ctx,
          rw.x - rw.nx * 14 * fs, rw.y - rw.ny * 14 * fs,
          rw.targetX + rw.nx * 18 * fs, rw.targetY + rw.ny * 18 * fs,
          rgba(pl.hex, 0.92), 2.3 * fs, null, 8 * fs
        );

        // Runway pad
        ctx.save();
        ctx.translate(rw.x, rw.y);
        ctx.beginPath();
        ctx.arc(0, 0, 16 * fs * Math.min(1.18, ms), 0, Math.PI * 2);
        ctx.fillStyle = P.track;
        ctx.fill();
        ctx.fillStyle = rgba(pl.hex, 0.32);
        ctx.fill();
        ctx.fillStyle = P.text;
        ctx.font = "700 " + Math.round(10 * fs * Math.min(1.22, ms)) + "px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("跑道", 0, 0.5);
        ctx.restore();

        // Airport pad
        const sz = ap.size;
        ctx.save();
        ctx.translate(ap.x, ap.y);
        roundRect(ctx, -sz / 2, -sz / 2, sz, sz, 16 * fs);
        ctx.fillStyle = P.track;
        ctx.fill();
        ctx.fillStyle = rgba(pl.hex, 0.16);
        ctx.fill();

        const off = sz * 0.22;
        [[-off, -off], [off, -off], [-off, off], [off, off]].forEach(([ox, oy]) => {
          ctx.beginPath();
          ctx.arc(ox, oy, 11.5 * fs, 0, Math.PI * 2);
          ctx.fillStyle = rgba(pl.hex, 0.24);
          ctx.fill();
        });

        // Player name label placed on the side away from the runway so it never overlaps
        ctx.fillStyle = pl.hex;
        ctx.font = "800 " + Math.round(12.5 * fs * Math.min(1.25, ms)) + "px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const label = pl.name.length > 7 ? pl.name.slice(0, 6) + "…" : pl.name;
        const labelY = rw.y > ap.y ? (-sz / 2 - 13 * fs) : (sz / 2 + 14 * fs);
        ctx.fillText(label, 0, labelY);
        ctx.restore();
      });
    }

    _bakeStaticBoard4() {
      const m = this.model;
      const P = this._palette();
      const ms = this._mobileScale();
      const ctr = m.center;

      this.staticCanvas.width = SIZE * this.dpr;
      this.staticCanvas.height = SIZE * this.dpr;
      const ctx = this.staticCanvas.getContext("2d");
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, SIZE, SIZE);

      // 1. Unified Material 3 Expressive radial background (matches 2/3/5/6-player boards)
      const bg = ctx.createRadialGradient(CX, CY, 30, CX, CY, SIZE * 0.65);
      bg.addColorStop(0, P.bg1);
      bg.addColorStop(1, P.bg2);
      roundRect(ctx, 0, 0, SIZE, SIZE, 20);
      ctx.fillStyle = bg;
      ctx.fill();

      // 2. Subtle classic cross silhouette surface backing (pure fill, zero outline)
      ctx.save();
      roundPoly(ctx, m.crossBacking, 18);
      ctx.fillStyle = P.ringFill;
      ctx.fill();
      ctx.restore();

      // 3. Straight dashed flight shortcut arrows across each arm
      m.players.forEach((pl) => {
        this._drawStraightArrow(ctx, pl.flSeg1[0].x, pl.flSeg1[0].y, pl.flSeg1[1].x, pl.flSeg1[1].y, rgba(pl.hex, 0.56), 3.2, [8, 5], 10);
        this._drawStraightArrow(ctx, pl.flSeg2[0].x, pl.flSeg2[0].y, pl.flSeg2[1].x, pl.flSeg2[1].y, rgba(pl.hex, 0.56), 3.2, [8, 5], 10);
      });

      // 4. Four colored slides (soft lane + 5 pure rounded color blocks, zero borders)
      m.players.forEach((pl) => {
        const turnCell = m.cells[pl.turnPos];
        ctx.save();
        ctx.strokeStyle = rgba(pl.hex, 0.14);
        ctx.lineWidth = 34;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(turnCell.x, turnCell.y);
        ctx.lineTo(ctr.x + Math.cos(pl.armAngle) * 76, ctr.y + Math.sin(pl.armAngle) * 76);
        ctx.stroke();
        ctx.restore();

        pl.slide.forEach((sc, idx) => {
          const sz = 36;
          ctx.save();
          ctx.translate(sc.x, sc.y);
          roundRect(ctx, -sz / 2, -sz / 2, sz, sz, 11);
          ctx.fillStyle = P.track;
          ctx.fill();
          ctx.fillStyle = rgba(pl.hex, 0.34 + (idx + 1) * 0.11);
          ctx.fill();
          ctx.restore();
        });
      });

      // 5. Classic 4-way diamond/X center goal (pure color blocks, zero borders)
      ctx.save();
      m.players.forEach((pl) => {
        const inset = insetPoly(pl.goalTri, 2.6);
        roundPoly(ctx, inset, 8);
        ctx.fillStyle = P.track;
        ctx.fill();
        ctx.fillStyle = rgba(pl.hex, 0.46);
        ctx.fill();
      });
      const badgeR = Math.round(24 * Math.min(1.18, ms));
      ctx.beginPath();
      ctx.arc(ctr.x, ctr.y, badgeR, 0, Math.PI * 2);
      ctx.fillStyle = P.center;
      ctx.fill();
      ctx.fillStyle = P.text;
      ctx.font = "800 " + Math.round(13 * Math.min(1.18, ms)) + "px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("终点", ctr.x, ctr.y + 0.5);
      ctx.restore();

      // 6. Outer 52 cross cells (pure rounded color blocks, zero borders)
      m.cells.forEach((cell) => {
        const owner = m.players[cell.colorIdx];
        const tilePts = insetPoly(cell.poly, 3.0);
        ctx.save();
        roundPoly(ctx, tilePts, cell.isCorner ? 9 : 11);
        ctx.fillStyle = P.track;
        ctx.fill();
        ctx.fillStyle = rgba(owner.hex, cell.isCorner || cell.isTurn ? 0.44 : 0.28);
        ctx.fill();
        ctx.strokeStyle = rgba(owner.hex, cell.isCorner || cell.isTurn ? 0.70 : 0.46);
        ctx.lineWidth = 1.4;
        ctx.stroke();

        // Clean filled cell glyph
        const cellInk = document.documentElement.dataset.theme === "dark" ? "#ffffff" : owner.hex;
        ctx.translate(cell.x, cell.y);
        if (cell.isTurn) {
          const inAng = Math.atan2(ctr.y - cell.y, ctr.x - cell.x);
          ctx.rotate(inAng);
          ctx.fillStyle = cellInk;
          ctx.beginPath();
          ctx.moveTo(-5, -6.5);
          ctx.lineTo(6.5, 0);
          ctx.lineTo(-5, 6.5);
          ctx.closePath();
          ctx.fill();
        } else if (cell.isCorner && cell.flightRole === "from") {
          const target = m.cells[owner.flight.to];
          const ang = Math.atan2(target.y - cell.y, target.x - cell.x);
          this._drawMiniFlightGlyph(ctx, 0, 0, 20, ang, cellInk);
        } else if (cell.isCorner) {
          ctx.beginPath();
          ctx.arc(0, 0, 5.5, 0, Math.PI * 2);
          ctx.fillStyle = cellInk;
          ctx.globalAlpha = 0.82;
          ctx.fill();
          ctx.globalAlpha = 1;
        }
        ctx.restore();
      });

      // 7. Four corner square airports + runways (pure rounded color blocks, zero borders)
      m.players.forEach((pl) => {
        const ap = pl.airport;
        const rw = pl.runway;
        const sz = ap.size;

        // Airport card
        ctx.save();
        ctx.translate(ap.x, ap.y);
        roundRect(ctx, -sz / 2, -sz / 2, sz, sz, 22);
        ctx.fillStyle = P.track;
        ctx.fill();
        ctx.fillStyle = rgba(pl.hex, 0.16);
        ctx.fill();
        ctx.restore();

        // 4 circular hangar pads (pure tonal fills)
        ctx.save();
        ap.slots.forEach((s) => {
          ctx.beginPath();
          ctx.arc(s.x, s.y, m.u * 0.43, 0, Math.PI * 2);
          ctx.fillStyle = rgba(pl.hex, 0.24);
          ctx.fill();
        });

        // Player nickname beside airport
        ctx.fillStyle = pl.hex;
        ctx.font = "800 " + Math.round(15 * Math.min(1.2, ms)) + "px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const label = pl.name.length > 7 ? pl.name.slice(0, 6) + "…" : pl.name;
        ctx.fillText(label, ap.labelPt.x, ap.labelPt.y);

        // Runway -> first_pos arrow
        const dx = rw.targetX - rw.x;
        const dy = rw.targetY - rw.y;
        const len = Math.hypot(dx, dy) || 1;
        const rwR = Math.round(19 * Math.min(1.12, ms));
        this._drawStraightArrow(
          ctx,
          rw.x + (dx / len) * (rwR + 1), rw.y + (dy / len) * (rwR + 1),
          rw.targetX - (dx / len) * 20, rw.targetY - (dy / len) * 20,
          rgba(pl.hex, 0.92), 2.8, null, 9
        );

        // Runway circle pad (pure tonal fill)
        ctx.beginPath();
        ctx.arc(rw.x, rw.y, rwR, 0, Math.PI * 2);
        ctx.fillStyle = P.track;
        ctx.fill();
        ctx.fillStyle = rgba(pl.hex, 0.30);
        ctx.fill();
        ctx.fillStyle = P.text;
        ctx.font = "700 " + Math.round(11 * Math.min(1.18, ms)) + "px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("跑道", rw.x, rw.y + 0.5);
        ctx.restore();
      });
    }

    _drawStraightArrow(ctx, x1, y1, x2, y2, color, width, dashed, head) {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy);
      if (len < 6) return;
      const ang = Math.atan2(dy, dx);
      ctx.save();
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = width;
      ctx.lineCap = "round";
      if (dashed) ctx.setLineDash(dashed);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2 - (dx / len) * head * 0.7, y2 - (dy / len) * head * 0.7);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - Math.cos(ang - 0.42) * head, y2 - Math.sin(ang - 0.42) * head);
      ctx.lineTo(x2 - Math.cos(ang + 0.42) * head, y2 - Math.sin(ang + 0.42) * head);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    _drawCurvedArrow(ctx, a, b, color, width, dashed, head) {
      const cp = this._flightControlPoint(a, b);
      ctx.save();
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = width;
      ctx.lineCap = "round";
      if (dashed) ctx.setLineDash(dashed);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo(cp.x, cp.y, b.x, b.y);
      ctx.stroke();
      ctx.setLineDash([]);
      const ang = Math.atan2(b.y - cp.y, b.x - cp.x);
      ctx.beginPath();
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x - Math.cos(ang - 0.42) * head, b.y - Math.sin(ang - 0.42) * head);
      ctx.lineTo(b.x - Math.cos(ang + 0.42) * head, b.y - Math.sin(ang + 0.42) * head);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    _drawMiniFlightGlyph(ctx, x, y, size, headingRad, color) {
      ctx.save();
      ctx.translate(x, y);
      // Material flight SVG nose points UP (-PI/2), so add +PI/2 to align with headingRad
      ctx.rotate(headingRad + Math.PI / 2);
      const scale = size / 24;
      ctx.scale(scale, scale);
      ctx.translate(-12, -12);
      ctx.fillStyle = color;
      if (PLANE_PATH2D) ctx.fill(PLANE_PATH2D);
      ctx.restore();
    }

    // ------------------------------------------------------------ move & crash animation
    _startNextMove() {
      const move = this.moveQueue.shift();
      if (!move || !move.path || !move.path.length) {
        this.moveAnim = null;
        if (this.opts.onIdle && !this.isBusy()) this.opts.onIdle();
        return;
      }

      const seat = move.seat;
      const index = move.plane;
      const points = [this._pointForState(move.from, seat, index)];
      const kinds = [];
      move.path.forEach((step) => {
        points.push(this._pointForState(step, seat, index));
        kinds.push(step.kind || "walk");
      });
      const durations = kinds.map((k) => {
        if (k === "launch") return 320;
        if (k === "fly") return 480;
        if (k === "jump") return 340;
        if (k === "enter_board") return 220;
        return 145;
      });

      // Pin victims at their pre-crash board cells until attacker reaches step_index
      const pendingCaptures = (move.captures || []).map((c) => {
        const key = c.seat + ":" + c.plane;
        const atCell = this.model.cells[c.at_pos];
        this.pinnedVictims.set(key, { x: atCell.x, y: atCell.y, angle: atCell.tangent });
        return { ...c, key, triggered: false };
      });

      this.stepIndex = -1;
      this.moveAnim = {
        key: seat + ":" + index,
        seat,
        plane: index,
        points,
        kinds,
        durations,
        total: durations.reduce((a, b) => a + b, 0),
        start: performance.now(),
        ended: false,
        move,
        captures: pendingCaptures,
      };
    }

    _triggerCapture(cap, ts) {
      if (cap.triggered) return;
      cap.triggered = true;
      this.pinnedVictims.delete(cap.key);
      const fromPt = this.model.cells[cap.at_pos];
      const toPt = this._airportSlot(cap.seat, cap.plane);
      const victimHex = this.model.players[cap.seat].hex;
      const attackerSeat = this.moveAnim ? this.moveAnim.seat : -1;

      // Campy arcade cartoon explosion: sparks + smoke puffs + jagged starburst + BOOM text
      const sparks = [];
      for (let i = 0; i < 18; i++) {
        const ang = (Math.PI * 2 * i) / 18 + (Math.random() - 0.5) * 0.28;
        const speed = 38 + Math.random() * 52;
        sparks.push({
          ang,
          speed,
          size: 2.8 + Math.random() * 3.4,
          color: i % 3 === 0 ? "#fff3a1" : i % 3 === 1 ? "#ff9500" : "#ff2d20",
        });
      }
      const smokes = [];
      for (let i = 0; i < 8; i++) {
        const ang = (Math.PI * 2 * i) / 8 + (Math.random() - 0.5) * 0.35;
        smokes.push({
          ang,
          dist: 18 + Math.random() * 28,
          r: 12 + Math.random() * 12,
          shade: i % 2 === 0 ? "rgba(55,58,68," : "rgba(185,190,200,",
        });
      }
      this.impacts.push({
        x: fromPt.x,
        y: fromPt.y,
        hex: victimHex,
        start: ts,
        dur: 980,
        sparks,
        smokes,
        rot: Math.random() * Math.PI,
      });
      this.knockbacks.push({
        key: cap.key,
        seat: cap.seat,
        plane: cap.plane,
        hex: victimHex,
        from: { x: fromPt.x, y: fromPt.y },
        to: { x: toPt.x, y: toPt.y },
        start: ts,
        dur: 620,
      });
      this.shakeUntil = ts + 260;
      if (this.opts.onStep) this.opts.onStep("crash");
      if (this.opts.onCrash && attackerSeat >= 0) {
        this.opts.onCrash({
          attackerSeat,
          victimSeat: cap.seat,
          attackTotal: cap.attack_total,
          hitTotal: cap.hit_total,
        });
      }
    }

    _updateAnimations(ts) {
      const anim = this.moveAnim;
      if (anim) {
        const elapsed = ts - anim.start;
        let idx = 0;
        let left = elapsed;
        while (idx < anim.durations.length && left >= anim.durations[idx]) {
          left -= anim.durations[idx];
          idx++;
        }

        // Fire step callbacks & captures as each step starts/completes
        const currentStep = Math.min(idx, anim.kinds.length - 1);
        if (this.stepIndex < currentStep) {
          for (let k = this.stepIndex + 1; k <= currentStep; k++) {
            if (this.opts.onStep) this.opts.onStep(anim.kinds[k], k);
          }
          this.stepIndex = currentStep;
        }
        // Trigger captures right when their landing step finishes
        anim.captures.forEach((cap) => {
          if (!cap.triggered && idx > cap.step_index) {
            this._triggerCapture(cap, ts);
          }
        });

        if (elapsed >= anim.total) {
          anim.captures.forEach((cap) => this._triggerCapture(cap, ts));
          if (!anim.ended) {
            anim.ended = true;
            if (anim.move.finished && this.opts.onStep) this.opts.onStep("finish");
            if (this.opts.onStep) this.opts.onStep("end");
          }
          this.moveAnim = null;
          if (this.moveQueue.length > 0) {
            this._startNextMove();
          } else if (this.opts.onIdle && !this.isBusy()) {
            this.opts.onIdle();
          }
        }
      }

      // Clean up finished knockbacks & impacts
      const hadKnockbacks = this.knockbacks.length > 0;
      this.knockbacks = this.knockbacks.filter((kb) => ts - kb.start < kb.dur);
      this.impacts = this.impacts.filter((im) => ts - im.start < im.dur);
      if (hadKnockbacks && this.knockbacks.length === 0 && !this.isBusy() && this.opts.onIdle) {
        this.opts.onIdle();
      }
    }

    _currentMovePose(ts) {
      const anim = this.moveAnim;
      if (!anim) return null;
      let left = ts - anim.start;
      let idx = 0;
      while (idx < anim.durations.length && left >= anim.durations[idx]) {
        left -= anim.durations[idx];
        idx++;
      }
      if (idx >= anim.durations.length) {
        const last = anim.points[anim.points.length - 1];
        return { x: last.x, y: last.y, angle: last.angle, scale: 1, kind: "walk" };
      }
      const rawT = Math.min(1, left / anim.durations[idx]);
      const kind = anim.kinds[idx];
      const a = anim.points[idx];
      const b = anim.points[idx + 1];

      if (kind === "fly") {
        const t = easeInOutQuad(rawT);
        const cp = this._flightControlPoint(a, b);
        const u = 1 - t;
        const x = u * u * a.x + 2 * u * t * cp.x + t * t * b.x;
        const y = u * u * a.y + 2 * u * t * cp.y + t * t * b.y;
        const dx = 2 * u * (cp.x - a.x) + 2 * t * (b.x - cp.x);
        const dy = 2 * u * (cp.y - a.y) + 2 * t * (b.y - cp.y);
        const scale = 1 + Math.sin(rawT * Math.PI) * 0.34;
        return { x, y, angle: Math.atan2(dy, dx), scale, kind, from: a, to: b, t };
      }

      if (kind === "jump") {
        const t = easeOutCubic(rawT);
        const x = a.x + (b.x - a.x) * t;
        const y = a.y + (b.y - a.y) * t - Math.sin(rawT * Math.PI) * 14;
        const scale = 1 + Math.sin(rawT * Math.PI) * 0.24;
        return { x, y, angle: Math.atan2(b.y - a.y, b.x - a.x), scale, kind, from: a, to: b, t };
      }

      const t = easeOutCubic(rawT);
      const x = a.x + (b.x - a.x) * t;
      const y = a.y + (b.y - a.y) * t;
      const heading = Math.hypot(b.x - a.x, b.y - a.y) > 1 ? Math.atan2(b.y - a.y, b.x - a.x) : b.angle;
      const scale = kind === "launch" ? 1 + Math.sin(rawT * Math.PI) * 0.16 : 1 + Math.sin(rawT * Math.PI) * 0.08;
      return { x, y, angle: heading, scale, kind };
    }

    // ------------------------------------------------------------ render loop
    _loop() {
      this.raf = requestAnimationFrame(this._loop);
      this.draw(performance.now());
    }

    draw(ts) {
      const ctx = this.ctx;
      ctx.clearRect(0, 0, SIZE, SIZE);
      if (!this.game || !this.model) return;

      this._ensureModel();
      this._updateAnimations(ts);

      ctx.save();
      if (ts < this.shakeUntil) {
        const mag = ((this.shakeUntil - ts) / 260) * 8;
        ctx.translate((Math.random() - 0.5) * mag * 2, (Math.random() - 0.5) * mag * 2);
      }

      // Draw cached static board
      ctx.drawImage(this.staticCanvas, 0, 0, SIZE, SIZE);

      this._drawMoveHints(ctx, ts);
      this._drawActiveTrail(ctx, ts);
      this._drawPlanes(ctx, ts);
      this._drawKnockbacks(ctx, ts);
      this._drawImpacts(ctx, ts);

      ctx.restore();
    }

    _drawMoveHints(ctx, ts) {
      if (!this.moves.length || this.isBusy()) return;
      const pulse = 0.5 + 0.5 * Math.sin(ts / 360);
      const targets = this.hover != null
        ? this.moves.filter((m) => m.plane === this.hover)
        : this.moves;

      targets.forEach((m) => {
        if (!m.preview) return;
        const pt = this._pointForState(m.preview, this.mySeat, m.plane);
        ctx.save();
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 13 + pulse * 4.5, 0, Math.PI * 2);
        const col = m.flight ? "#ffd60a" : "#42e0c2";
        ctx.fillStyle = rgba(col, (this.hover === m.plane ? 0.42 : 0.26) + pulse * 0.16);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = rgba(col, 0.92);
        ctx.fill();
        ctx.restore();
      });
    }

    _drawActiveTrail(ctx, ts) {
      const pose = this._currentMovePose(ts);
      if (!pose || (pose.kind !== "fly" && pose.kind !== "jump")) return;
      const hex = this.model.players[this.moveAnim.seat].hex;
      if (pose.kind === "fly") {
        this._drawCurvedArrow(ctx, pose.from, pose.to, rgba(hex, 0.92), 3.4, [8, 5], 10);
      } else {
        this._drawStraightArrow(ctx, pose.from.x, pose.from.y, pose.to.x, pose.to.y, rgba(hex, 0.78), 2.4, [4, 4], 8);
      }
    }

    _stackOffset(seat, plane, index) {
      if (plane.zone === "airport" || (plane.zone === "slide" && plane.t >= this.model.inner)) {
        return { x: 0, y: 0 };
      }
      const group = [];
      this.game.players.forEach((p) => {
        p.planes.forEach((pp, i) => {
          const key = p.seat + ":" + i;
          if (this.pinnedVictims.has(key)) return;
          if (this.knockbacks.some((kb) => kb.key === key)) return;
          if (plane.zone === "runway" || plane.zone === "slide") {
            if (p.seat === seat && pp.zone === plane.zone && pp.t === plane.t) group.push(key);
          } else if (plane.zone === "board") {
            if (pp.zone === "board" && pp.pos === plane.pos) group.push(key);
          }
        });
      });
      if (group.length <= 1) return { x: 0, y: 0 };
      const order = group.indexOf(seat + ":" + index);
      const ang = (Math.PI * 2 * order) / group.length - Math.PI / 2;
      const r = (group.length > 2 ? 10 : 8) * this._mobileScale();
      return { x: Math.cos(ang) * r, y: Math.sin(ang) * r };
    }

    _drawPlanes(ctx, ts) {
      const pose = this._currentMovePose(ts);
      const movingKey = this.moveAnim ? this.moveAnim.key : null;
      const delayed = [];

      this.game.players.forEach((p) => {
        p.planes.forEach((plane, i) => {
          const key = p.seat + ":" + i;
          if (this.knockbacks.some((kb) => kb.key === key)) return;

          if (key === movingKey && pose) {
            delayed.push({ p, plane, i, pt: pose, scale: pose.scale, movable: false, finished: false });
            return;
          }

          let pt;
          let stacked = false;
          if (this.pinnedVictims.has(key)) {
            pt = this.pinnedVictims.get(key);
          } else {
            const base = this._pointForState(plane, p.seat, i);
            const off = this._stackOffset(p.seat, plane, i);
            stacked = off.x !== 0 || off.y !== 0;
            pt = { x: base.x + off.x, y: base.y + off.y, angle: base.angle };
          }
          const finished = plane.zone === "slide" && plane.t >= this.model.inner;
          const movable = p.seat === this.mySeat && this.movable.has(i) && !this.isBusy();
          if (movable) {
            delayed.push({ p, plane, i, pt, scale: 1, movable: true, finished, stacked });
          } else {
            this._drawPlaneToken(ctx, pt.x, pt.y, pt.angle, p.hex, i, 1, false, false, finished, ts, stacked);
          }
        });
      });

      // Draw movable & currently moving planes on top
      delayed.forEach((item) => {
        const hover = item.movable && this.hover === item.i && item.p.seat === this.mySeat;
        this._drawPlaneToken(ctx, item.pt.x, item.pt.y, item.pt.angle, item.p.hex, item.i, item.scale, item.movable, hover, item.finished, ts, item.stacked);
      });
    }

    _drawPlaneToken(ctx, x, y, heading, hex, index, scale, movable, hover, finished, ts, stacked = false) {
      ctx.save();
      const fs = this.model ? this.model.fitScale : 1;
      const ms = this._mobileScale();
      const classic = Boolean(this.model && this.model.isClassic4);
      const baseR = (finished ? 10.5 : (classic ? 17 : 15)) * fs * ms;
      const r = (hover ? baseR + 2.4 : baseR) * scale;

      if (movable) {
        const pulse = 0.5 + 0.5 * Math.sin(ts / 340);
        ctx.beginPath();
        ctx.arc(x, y, r + 5.5 + pulse * 4.5, 0, Math.PI * 2);
        ctx.strokeStyle = rgba(hex, 0.45 + pulse * 0.48);
        ctx.lineWidth = 2.8 * ms;
        ctx.stroke();
      }

      const shadowY = y + r * 0.12;
      const shadowRadius = r * 1.2;
      const shadow = ctx.createRadialGradient(x, shadowY, r * 0.88, x, shadowY, shadowRadius);
      shadow.addColorStop(0, stacked ? "rgba(0,0,0,.11)" : "rgba(0,0,0,.19)");
      shadow.addColorStop(1, "rgba(0,0,0,0)");
      ctx.beginPath();
      ctx.arc(x, shadowY, shadowRadius, 0, Math.PI * 2);
      ctx.fillStyle = shadow;
      ctx.fill();

      // Vivid 100% color disc with crisp white rim for unmistakable contrast against pastel cells
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = hex;
      ctx.fill();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = (finished ? 1.8 : 2.5) * Math.min(1.2, ms);
      ctx.stroke();

      // Material filled airplane SVG in crisp white
      const iconSz = r * 1.48;
      this._drawMiniFlightGlyph(ctx, x, y, iconSz, heading, "#ffffff");

      // Clear plane index badge (1-4)
      if (!finished) {
        const br = 6.6 * ms;
        ctx.beginPath();
        ctx.arc(x + r * 0.68, y - r * 0.68, br, 0, Math.PI * 2);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
        ctx.strokeStyle = hex;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = hex;
        ctx.font = "800 " + Math.round(8.5 * ms) + "px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(index + 1), x + r * 0.68, y - r * 0.68 + 0.5);
      }

      ctx.restore();
    }

    _drawKnockbacks(ctx, ts) {
      this.knockbacks.forEach((kb) => {
        const rawT = Math.min(1, (ts - kb.start) / kb.dur);
        const t = easeOutCubic(rawT);
        const x = kb.from.x + (kb.to.x - kb.from.x) * t;
        const y = kb.from.y + (kb.to.y - kb.from.y) * t - Math.sin(rawT * Math.PI) * 54;
        const spin = rawT * Math.PI * 5;
        const scale = 1 + Math.sin(rawT * Math.PI) * 0.35;
        this._drawPlaneToken(ctx, x, y, spin, kb.hex, kb.plane, scale, false, false, false, ts);
      });
    }

    _drawStarburst(ctx, x, y, spikes, outerR, innerR, rot) {
      ctx.beginPath();
      for (let i = 0; i < spikes * 2; i++) {
        const r = i % 2 === 0 ? outerR : innerR;
        const a = rot + (i * Math.PI) / spikes;
        const px = x + Math.cos(a) * r;
        const py = y + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    }

    _drawImpacts(ctx, ts) {
      this.impacts.forEach((im) => {
        const t = Math.min(1, (ts - im.start) / im.dur);
        const fade = 1 - t;
        const pop = t < 0.18 ? easeOutCubic(t / 0.18) : 1 - (t - 0.18) * 0.25;
        ctx.save();

        // 1. Puffy cartoon smoke clouds drifting outward (pure filled color blocks)
        if (t > 0.08) {
          const st = Math.min(1, (t - 0.08) / 0.92);
          const sFade = Math.max(0, 1 - st * 1.05);
          (im.smokes || []).forEach((sm) => {
            const dist = easeOutCubic(st) * sm.dist * 1.45;
            const sx = im.x + Math.cos(sm.ang) * dist;
            const sy = im.y + Math.sin(sm.ang) * dist - st * 12;
            const r = sm.r * (0.65 + st * 0.75);
            ctx.beginPath();
            ctx.arc(sx, sy, r, 0, Math.PI * 2);
            ctx.fillStyle = sm.shade + (sFade * 0.62) + ")";
            ctx.fill();
          });
        }

        // 2. Multi-layer starburst (pure filled shapes, zero outline)
        if (t < 0.72) {
          const bt = t / 0.72;
          const bFade = bt < 0.55 ? 1 : 1 - (bt - 0.55) / 0.45;
          const baseScale = Math.max(0.2, pop);
          ctx.globalAlpha = Math.max(0, bFade);

          this._drawStarburst(ctx, im.x, im.y, 13, 54 * baseScale, 25 * baseScale, im.rot + bt * 0.35);
          ctx.fillStyle = "#e62419";
          ctx.fill();

          this._drawStarburst(ctx, im.x, im.y, 10, 39 * baseScale, 17 * baseScale, im.rot - bt * 0.45 + 0.3);
          ctx.fillStyle = "#ff8c00";
          ctx.fill();

          this._drawStarburst(ctx, im.x, im.y, 8, 24 * baseScale, 11 * baseScale, im.rot + bt * 0.6);
          ctx.fillStyle = "#fff166";
          ctx.fill();
          ctx.globalAlpha = 1;
        }

        // 3. Expanding soft filled flash wave
        ctx.beginPath();
        ctx.arc(im.x, im.y, 14 + easeOutCubic(t) * 58, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(255, 220, 70, " + (fade * 0.24) + ")";
        ctx.fill();

        // 4. Flying fire sparks & debris
        im.sparks.forEach((sp) => {
          const dist = easeOutCubic(t) * sp.speed * 1.25;
          const sx = im.x + Math.cos(sp.ang) * dist;
          const sy = im.y + Math.sin(sp.ang) * dist + t * t * 14;
          ctx.beginPath();
          ctx.arc(sx, sy, Math.max(0.5, sp.size * fade), 0, Math.PI * 2);
          ctx.fillStyle = sp.color;
          ctx.globalAlpha = fade;
          ctx.fill();
          ctx.globalAlpha = 1;
        });

        ctx.restore();
      });
    }

    airportRect(seat) {
      const airport = this.model?.players[seat]?.airport;
      if (!airport) return null;
      const rect = this.canvas.getBoundingClientRect();
      const left = rect.left + (airport.x - airport.size / 2) * rect.width / SIZE;
      const top = rect.top + (airport.y - airport.size / 2) * rect.height / SIZE;
      const width = airport.size * rect.width / SIZE;
      const height = airport.size * rect.height / SIZE;
      return { left, top, width, height, right: left + width, bottom: top + height };
    }

    _hitTest(e) {
      if (!this.game || !this.model || this.mySeat == null || !this.movable.size || this.isBusy()) return null;
      const rect = this.canvas.getBoundingClientRect();
      const x = ((e.clientX - rect.left) / rect.width) * SIZE;
      const y = ((e.clientY - rect.top) / rect.height) * SIZE;
      const player = this.game.players.find((p) => p.seat === this.mySeat);
      if (!player) return null;
      let best = null;
      let bestDist = 30 * this._mobileScale();
      player.planes.forEach((plane, i) => {
        if (!this.movable.has(i)) return;
        const base = this._pointForState(plane, this.mySeat, i);
        const off = this._stackOffset(this.mySeat, plane, i);
        const d = Math.hypot(base.x + off.x - x, base.y + off.y - y);
        if (d < bestDist) {
          bestDist = d;
          best = i;
        }
      });
      return best;
    }
  }

  window.SkyBoard = Board;
})();
