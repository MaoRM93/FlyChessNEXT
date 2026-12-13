/* Flight Chess room controller, Three.js 3D dice hook, hidden developer mode & Web Audio */
(function () {
  "use strict";

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.prototype.slice.call((root || document).querySelectorAll(sel));

  // Maximally distinct 6-color palette matching backend COLOR_OPTIONS
  const COLORS = [
    { key: "red",    hex: "#e53935" },
    { key: "yellow", hex: "#eab308" },
    { key: "green",  hex: "#16a34a" },
    { key: "cyan",   hex: "#0891b2" },
    { key: "blue",   hex: "#3454e8" },
    { key: "purple", hex: "#a12bcc" },
  ];

  const QUICK_PHRASES = [
    "快点吧，我等到花儿也谢了！",
    "你的牌打得也太好了！",
    "和你合作真是太愉快了！",
    "别吵了，专心玩游戏吧！",
    "不要走，决战到天亮！",
    "怎么又断线了，网络怎么这么差啊！",
    "不好意思，我要离开一会儿。",
    "再见了，我会想念大家的。",
    "下次再玩吧，我要先走了。",
    "交个朋友吧，能告诉我怎么联系吗？",
    "你是 MM 还是 GG 啊？",
    "赞一个，好手气！",
    "别这样，人家一世英名全毁啦！",
    "就这？就这？",
    "太难了，我太难了……",
    "得得得得得得……",
    "超级加倍！",
    "加倍，么得问题！",
    "王炸！管上！",
    "分清大小王，我就是地主！",
    "要不起！",
  ];

  const S = {
    view: "home",
    roomCode: null,
    room: null,
    token: null,
    identity: null,
    roomTimer: 0,
    pollBusy: false,
    actionBusy: false,
    clockOffset: 0,
    lastEventId: 0,
    lastRollId: 0,
    rollInitialized: false,
    lastChatId: 0,
    chatInitialized: false,
    lastLogVersion: -1,
    lastChatSig: "",
    overKey: "",
    pendingOverRoom: null,
    activeTab: "log",
    board: null,
    dice3d: null,
    theme: localStorage.getItem("skyracers.theme") === "light" ? "light" : "dark",
    sound: localStorage.getItem("skyracers.sound") !== "off",
    identityMode: "create",
    identityColor: "red",
    identityTaken: [],
    networkErrors: 0,
    lastGameStarted: null,
    // Hidden Developer Mode state
    devMode: false,
    devTokens: [],
    devDblClicks: [],
    danmakuLanes: [0, 0, 0, 0],
  };

  // ---------------------------------------------------------------- utils
  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (ch) => {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  function svgIcon(id, cls) {
    return '<svg class="icon' + (cls ? " " + cls : "") + '"><use href="#' + id + '"/></svg>';
  }

  function toast(message, type, duration) {
    const wrap = $("#toastWrap");
    if (!wrap) return;
    while (wrap.children.length >= 3) wrap.removeChild(wrap.firstChild);
    const el = document.createElement("div");
    el.className = "toast" + (type ? " " + type : "");
    const dur = duration || 2500;
    el.style.setProperty("--toast-out-delay", Math.max(0.2, (dur - 220) / 1000) + "s");
    el.textContent = message;
    wrap.appendChild(el);
    setTimeout(() => el.remove(), dur);
  }

  function setModal(id, open) {
    const el = document.getElementById(id);
    if (!el) return;
    el.hidden = !open;
    document.body.style.overflow = open ? "hidden" : "";
  }

  function closeAllModals() {
    $$(".modal").forEach((m) => (m.hidden = true));
    document.body.style.overflow = "";
  }

  function identityKey(code) { return "skyracers.identity." + code; }

  function readIdentity(code) {
    try {
      const raw = localStorage.getItem(identityKey(code));
      return raw ? JSON.parse(raw) : null;
    } catch (err) { return null; }
  }

  function saveIdentity(code, identity) {
    localStorage.setItem(identityKey(code), JSON.stringify(identity));
    localStorage.setItem("skyracers.lastName", identity.name || "");
    if (identity.color) localStorage.setItem("skyracers.lastColor", identity.color);
  }

  function clearIdentity(code) {
    localStorage.removeItem(identityKey(code));
  }

  function activeToken() {
    if (S.devMode && S.room && S.room.game && S.devTokens.length) {
      return S.devTokens[S.room.game.turn] || S.devTokens[0];
    }
    return S.token;
  }

  // ---------------------------------------------------------------- Web Audio Synth (Loud & Auto-Unlocked)
  const Sound = {
    ctx: null,
    master: null,
    noiseBuf: null,
    ensure() {
      if (!this.ctx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return null;
        this.ctx = new Ctx();
        const comp = this.ctx.createDynamicsCompressor();
        comp.threshold.value = -10;
        comp.knee.value = 18;
        comp.ratio.value = 8;
        comp.attack.value = 0.003;
        comp.release.value = 0.12;
        this.master = this.ctx.createGain();
        this.master.gain.value = 1.0;
        this.master.connect(comp);
        comp.connect(this.ctx.destination);
      }
      return this.ctx;
    },
    unlock() {
      const ctx = this.ensure();
      if (!ctx) return;
      if (ctx.state === "suspended") {
        ctx.resume().catch(() => null);
      }
    },
    getNoise(ctx) {
      if (this.noiseBuf) return this.noiseBuf;
      const len = Math.floor(ctx.sampleRate * 0.6);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuf = buf;
      return buf;
    },
    tone(ctx, freq, dur, type, vol, delay, endFreq) {
      const t0 = ctx.currentTime + (delay || 0);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type || "sine";
      osc.frequency.setValueAtTime(freq, t0);
      if (endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(22, endFreq), t0 + dur);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(vol || 0.3, t0 + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(gain).connect(this.master);
      osc.start(t0);
      osc.stop(t0 + dur + 0.03);
    },
    noise(ctx, dur, freq, q, vol, delay, endFreq) {
      const t0 = ctx.currentTime + (delay || 0);
      const src = ctx.createBufferSource();
      src.buffer = this.getNoise(ctx);
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(freq, t0);
      if (endFreq) filter.frequency.exponentialRampToValueAtTime(Math.max(60, endFreq), t0 + dur);
      filter.Q.value = q || 1.6;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(vol || 0.35, t0 + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      src.connect(filter).connect(gain).connect(this.master);
      src.start(t0);
      src.stop(t0 + dur + 0.03);
    },
    play(name, stepIdx, force) {
      if (!S.sound && !force) return;
      const ctx = this.ensure();
      if (!ctx) return;
      if (ctx.state === "suspended") {
        ctx.resume().then(() => this._playNow(ctx, name, stepIdx)).catch(() => null);
        return;
      }
      this._playNow(ctx, name, stepIdx);
    },
    _playNow(ctx, name, stepIdx) {
      if (name === "click") {
        this.tone(ctx, 740, 0.05, "sine", 0.22, 0, 520);
      } else if (name === "roll") {
        const bounces = [
          { d: 0.00, f: 1850, v: 0.42, t: 310 },
          { d: 0.14, f: 1620, v: 0.36, t: 260 },
          { d: 0.28, f: 1980, v: 0.32, t: 330 },
          { d: 0.39, f: 1450, v: 0.38, t: 230 },
          { d: 0.56, f: 1700, v: 0.26, t: 270 },
        ];
        bounces.forEach((b) => {
          this.noise(ctx, 0.04, b.f, 4.2, b.v, b.d);
          this.tone(ctx, b.t, 0.045, "triangle", b.v * 0.72, b.d, b.t * 0.58);
        });
        this.tone(ctx, 580, 0.1, "sine", 0.28, 0.62, 740);
      } else if (name === "walk" || name === "enter_board") {
        const pitch = 440 + Math.min(8, stepIdx || 0) * 34;
        this.tone(ctx, pitch, 0.065, "sine", 0.26, 0, pitch * 0.92);
      } else if (name === "launch") {
        this.tone(ctx, 330, 0.11, "triangle", 0.34, 0, 440);
        this.tone(ctx, 554, 0.16, "triangle", 0.38, 0.08, 659);
      } else if (name === "jump") {
        this.tone(ctx, 392, 0.1, "sine", 0.36, 0, 620);
        this.tone(ctx, 659, 0.15, "triangle", 0.38, 0.08, 880);
      } else if (name === "fly") {
        this.noise(ctx, 0.42, 460, 1.5, 0.48, 0, 2700);
        this.tone(ctx, 440, 0.26, "sine", 0.32, 0.02, 1180);
        this.tone(ctx, 660, 0.28, "triangle", 0.28, 0.1, 1560);
      } else if (name === "capture") {
        // Big punchy explosion boom + blast noise + knockback drop
        this.tone(ctx, 130, 0.36, "sine", 0.75, 0, 32);
        this.tone(ctx, 90, 0.32, "sawtooth", 0.35, 0, 28);
        this.noise(ctx, 0.42, 720, 0.9, 0.7, 0, 140);
        this.noise(ctx, 0.24, 1800, 1.8, 0.45, 0.03, 420);
        this.tone(ctx, 620, 0.32, "triangle", 0.28, 0.08, 160);
      } else if (name === "finish") {
        [523, 659, 784, 1046].forEach((f, i) => this.tone(ctx, f, 0.22, "sine", 0.36, i * 0.075));
      } else if (name === "win") {
        [523, 659, 784, 1046, 1318].forEach((f, i) => this.tone(ctx, f, 0.38, "triangle", 0.4, i * 0.1));
      } else if (name === "error") {
        this.tone(ctx, 180, 0.16, "sawtooth", 0.26, 0, 110);
      }
    },
  };

  const extraAchievements = {
    double_capture: ["一箭双雕", "09"],
    revenge: ["一雪前耻", "10"],
    comeback: ["绝地反击", "11"],
    double_six: ["洪福齐天", "12"],
    grounded: ["原地坐牢", "13"],
    airport_regular: ["机场常客", "14"],
    near_goal_loss: ["终点惨案", "15"],
    first_finish: ["身先士卒", "16"],
    clean_sweep: ["一骑绝尘", "18"],
  };
  const achievementArt = new Map([
    ...Object.values(extraAchievements),
    ["锋芒毕露", "01"],
    ["无坚不摧", "02"],
    ["无人可挡", "03"],
    ["横扫千军", "04"],
    ["天下无双", "05"],
    ["连连翻车", "06"],
    ["屡战屡败", "07"],
  ]);
  const milestoneQueue = [];
  let milestonePlaying = false;

  function showMilestone(title, role) {
    milestoneQueue.push({ title, role, roomCode: S.room.code });
    if (!milestonePlaying) playNextMilestone();
  }

  function playNextMilestone() {
    const banner = $("#milestoneBanner");
    let item = milestoneQueue.shift();
    while (item && item.roomCode !== S.room?.code) item = milestoneQueue.shift();
    if (!item) {
      milestonePlaying = false;
      banner.hidden = true;
      banner.textContent = "";
      return;
    }
    milestonePlaying = true;
    banner.className = "milestone-banner " + item.role;
    const art = achievementArt.get(item.title);
    if (art) {
      const image = document.createElement("img");
      image.src = "/assets/achievements/" + art + ".svg";
      image.alt = item.title;
      image.addEventListener("error", () => image.replaceWith(document.createTextNode(item.title)), { once: true });
      banner.replaceChildren(image);
    } else {
      banner.textContent = item.title;
    }
    banner.hidden = false;
    banner.animate([
      { opacity: 0, scale: 0.78 },
      { opacity: 1, scale: 1.07, offset: 0.085 },
      { opacity: 1, scale: 1, offset: 0.3 / 2.2 },
      { opacity: 1, scale: 1, offset: 1.8 / 2.2, easing: "ease-out" },
      { opacity: 0, scale: 1 },
    ].map(({ scale, ...frame }) => ({
      ...frame,
      transform: (art ? "" : "skewX(-13deg) rotate(-4deg) ") + "scale(" + (matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : scale) + ")",
    })), 2200).onfinish = playNextMilestone;
  }

  // ---------------------------------------------------------------- theme & icons
  function applyTheme() {
    document.documentElement.setAttribute("data-theme", S.theme);
    const btn = $("#btnTheme");
    if (btn) btn.innerHTML = svgIcon(S.theme === "light" ? "ic-dark" : "ic-light");
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", S.theme === "light" ? "#f7f9ff" : "#0d1322");
  }

  function updateSoundButton() {
    const btn = $("#btnSound");
    if (btn) btn.innerHTML = svgIcon(S.sound ? "ic-volume-up" : "ic-volume-off");
  }

  async function loadStats() {
    try {
      const data = await API.stats();
      const s = data.stats || {};
      $("#statOnline").textContent = s.online == null ? "0" : s.online;
      $("#statOpen").textContent = s.waiting == null ? "0" : s.waiting;
      $("#statPlaying").textContent = s.playing == null ? "0" : s.playing;
    } catch (err) { /* silent */ }
  }

  // ---------------------------------------------------------------- onboarding (nickname -> color -> [max] -> start)
  function renderIdentityColors() {
    const wrap = $("#identityColors");
    if (!wrap) return;
    wrap.innerHTML = COLORS.map((c) => {
      const taken = S.identityTaken.includes(c.key);
      const selected = !taken && S.identityColor === c.key;
      return '<button type="button" class="plane-swatch' + (selected ? " selected" : "") + '" ' +
        'style="--c:' + c.hex + '" data-pick-color="' + c.key + '" aria-label="颜色"' +
        (taken ? " disabled" : "") + ">" + svgIcon("ic-flight") + "</button>";
    }).join("");
  }

  function openIdentity(mode, preview) {
    S.identityMode = mode;
    const isCreate = mode === "create";
    S.identityTaken = (!isCreate && preview && Array.isArray(preview.colors_taken)) ? preview.colors_taken : [];
    const lastColor = localStorage.getItem("skyracers.lastColor") || COLORS[0].key;
    if (!S.identityTaken.includes(lastColor) && COLORS.some((c) => c.key === lastColor)) {
      S.identityColor = lastColor;
    } else {
      const avail = COLORS.find((c) => !S.identityTaken.includes(c.key));
      S.identityColor = avail ? avail.key : COLORS[0].key;
    }

    $("#identityTitle").textContent = isCreate ? "创建房间" : "加入房间";
    $("#identityRoom").textContent = isCreate
      ? "设置昵称、人数和颜色"
      : (preview ? preview.name + "（" + preview.players + "/" + preview.max_players + "）" : "设置昵称和颜色");
    $("#identityMaxRow").hidden = !isCreate;
    $("#identitySubmit").textContent = isCreate ? "开始" : "进入";
    $("#identityName").value = localStorage.getItem("skyracers.lastName") || "";
    renderIdentityColors();
    const err = $("#identityError");
    if (err) err.hidden = true;
    setModal("identityModal", true);
    setTimeout(() => { const el = $("#identityName"); if (el) el.focus(); }, 100);
  }

  async function submitIdentity(e) {
    e.preventDefault();
    const name = $("#identityName").value.trim();
    const errEl = $("#identityError");
    const btn = $("#identitySubmit");
    errEl.hidden = true;
    if (!name) {
      errEl.textContent = "请填写昵称";
      errEl.hidden = false;
      return;
    }
    if (!S.identityColor || S.identityTaken.includes(S.identityColor)) {
      errEl.textContent = "请选择可用颜色";
      errEl.hidden = false;
      return;
    }
    btn.disabled = true;
    btn.textContent = "请稍候";
    try {
      let data;
      if (S.identityMode === "create") {
        data = await API.createRoom({
          player_name: name,
          color: S.identityColor,
          max_players: parseInt($("#identityMax").value, 10) || 4,
        });
      } else {
        data = await API.joinRoom(S.roomCode, {
          player_name: name,
          color: S.identityColor,
        });
      }
      const identity = { token: data.token, name, color: S.identityColor };
      S.token = data.token;
      S.identity = identity;
      saveIdentity(data.code, identity);
      setModal("identityModal", false);
      Sound.play("launch");
      if (location.hash !== "#/r/" + data.code) {
        location.hash = "#/r/" + data.code;
      } else {
        S.roomCode = data.code;
        S.room = null;
        pollRoom();
      }
    } catch (err) {
      errEl.textContent = err.message || "操作失败";
      errEl.hidden = false;
      Sound.play("error");
    } finally {
      btn.disabled = false;
      btn.textContent = S.identityMode === "create" ? "开始" : "进入";
    }
  }

  // ---------------------------------------------------------------- hidden developer mode
  async function enterDevMode(playerCount) {
    const n = Math.max(2, Math.min(6, playerCount || 4));
    try {
      if (S.roomCode) exitRoom();
      const data = await API.createDevRoom(n);
      S.devMode = true;
      S.devTokens = data.tokens || [];
      S.roomCode = data.code;
      S.token = S.devTokens[0];
      document.body.classList.add("dev-active");
      $("#devBar").hidden = false;
      $$("[data-dev-n]").forEach((b) => b.classList.toggle("active", Number(b.dataset.devN) === n));
      showView("room");
      applyRoom(data.room);
      Sound.play("launch");
      schedulePoll();
    } catch (err) {
      toast(err.message || "启动失败", "error");
    }
  }

  function exitDevMode() {
    if (S.roomCode && S.devTokens.length) {
      // Leave room quietly
      S.devTokens.forEach((t) => API.leave(S.roomCode, t).catch(() => null));
    }
    S.devMode = false;
    S.devTokens = [];
    document.body.classList.remove("dev-active");
    $("#devBar").hidden = true;
    exitRoom();
    location.hash = "#/";
    showView("home");
  }

  async function devRollDice(forcedDice) {
    if (!S.devMode || !S.roomCode || S.actionBusy) return;
    const tok = activeToken();
    if (!tok) return;
    S.actionBusy = true;
    try {
      await API.devRoll(S.roomCode, tok, forcedDice);
      pollSoon(40);
    } catch (err) {
      toast(err.message || "无法掷骰", "error");
      Sound.play("error");
    } finally {
      S.actionBusy = false;
    }
  }

  async function devSetupPreset(preset) {
    if (!S.devMode || !S.roomCode || S.actionBusy) return;
    const tok = activeToken();
    if (!tok) return;
    S.actionBusy = true;
    try {
      const data = await API.devSetup(S.roomCode, tok, preset);
      if (data.room) applyRoom(data.room);
      Sound.play("click");
    } catch (err) {
      toast(err.message || "设置失败", "error");
    } finally {
      S.actionBusy = false;
    }
  }

  // ---------------------------------------------------------------- routing
  function showView(name) {
    S.view = name;
    $$(".view").forEach((v) => (v.hidden = v.id !== "view-" + name));
    if (name !== "room") document.body.classList.remove("in-game");
    window.scrollTo({ top: 0, behavior: "instant" });
    document.title = "飞行棋";
    if (name === "home") loadStats();
  }

  function route() {
    if (S.devMode) return;
    const hash = location.hash || "#/";
    const match = hash.match(/^#\/(?:r|room)\/([A-Za-z0-9]{4,8})/);
    if (match) {
      enterRoom(match[1].toUpperCase());
      return;
    }
    if (S.roomCode) {
      const code = S.roomCode;
      const token = S.token;
      if (token) API.leave(code, token).catch(() => null);
      exitRoom();
    }
    showView("home");
  }

  function enterRoom(code) {
    if (S.roomCode === code && S.roomTimer) {
      showView("room");
      return;
    }
    if (S.roomCode && S.roomCode !== code) {
      if (S.token) API.leave(S.roomCode, S.token).catch(() => null);
      exitRoom();
    } else if (S.roomCode !== code) {
      exitRoom();
    }
    S.roomCode = code;
    S.room = null;
    S.token = null;
    S.identity = null;
    showView("room");
    $("#waitingRoom").hidden = false;
    $("#gameRoom").hidden = true;
    $("#roomTitle").textContent = "连接中";
    $("#waitingHint").textContent = "正在读取房间";
    const stored = readIdentity(code);
    if (stored && stored.token) {
      S.token = stored.token;
      S.identity = stored;
      pollRoom();
    } else {
      loadPreviewAndJoin(code);
    }
  }

  async function loadPreviewAndJoin(code) {
    try {
      const data = await API.preview(code);
      const preview = data.room;
      $("#roomTitle").textContent = preview.name;
      $("#roomCode").textContent = preview.code;
      $("#roomRound").textContent = "第 1 局";
      if (preview.status !== "waiting") {
        showJoinBlocked("对局已开始，无法中途加入");
        return;
      }
      if (!preview.joinable) {
        showJoinBlocked("房间人数已满");
        return;
      }
      if (S.roomCode === code) openIdentity("join", preview);
    } catch (err) {
      toast(err.message || "房间不存在", "error");
      exitRoom();
      location.hash = "#/";
    }
  }

  function showJoinBlocked(message) {
    $("#waitGrid").innerHTML = '<div class="join-blocked"><h3>无法加入</h3><p>' + esc(message) + '</p><a class="btn btn-filled" href="#/">返回首页</a></div>';
    $("#colorPanel").hidden = true;
    $("#btnStart").hidden = true;
    $("#waitingHint").textContent = "";
  }

  function exitRoom() {
    clearTimeout(S.roomTimer);
    S.roomTimer = 0;
    S.pollBusy = false;
    S.actionBusy = false;
    document.body.classList.remove("in-game");
    if (S.board) {
      S.board.destroy();
      S.board = null;
    }
    if (S.dice3d) {
      S.dice3d.destroy();
      S.dice3d = null;
    }
    setModal("overModal", false);
    S.roomCode = null;
    S.room = null;
    S.token = null;
    S.identity = null;
    S.lastEventId = 0;
    S.lastChatId = 0;
    S.chatInitialized = false;
    S.lastLogVersion = -1;
    S.lastChatSig = "";
    S.overKey = "";
    S.pendingOverRoom = null;
    S.activeTab = "log";
    S.danmakuLanes = [0, 0, 0, 0];
    const dmLayer = $("#danmakuLayer");
    if (dmLayer) dmLayer.innerHTML = "";
  }

  function confirmLeave(targetHash) {
    if (S.devMode) {
      exitDevMode();
      return;
    }
    if (!S.roomCode) {
      location.hash = targetHash || "#/";
      return;
    }
    const playing = S.room && S.room.status === "playing";
    if (playing && !window.confirm("离开后将由系统托管，确定离开？")) return;
    const code = S.roomCode;
    const token = S.token;
    const done = () => {
      exitRoom();
      location.hash = targetHash || "#/";
    };
    if (token) API.leave(code, token).catch(() => null).finally(done);
    else done();
  }

  // ---------------------------------------------------------------- polling
  async function pollRoom() {
    const tok = activeToken();
    if (!S.roomCode || S.view !== "room" || !tok) return;
    if (S.pollBusy) return;
    S.pollBusy = true;
    const code = S.roomCode;
    try {
      const data = await API.state(code, tok);
      if (S.roomCode !== code) return;
      S.networkErrors = 0;
      applyRoom(data.room);
    } catch (err) {
      if (S.roomCode !== code) return;
      if (err.status === 403) {
        if (S.devMode) { exitDevMode(); return; }
        clearIdentity(code);
        S.token = null;
        S.identity = null;
        clearTimeout(S.roomTimer);
        S.roomTimer = 0;
        if (S.room && S.room.status !== "waiting") showJoinBlocked("你已不在房间内");
        else loadPreviewAndJoin(code);
        return;
      }
      if (err.status === 404) {
        toast("房间已解散", "error");
        if (S.devMode) exitDevMode();
        else { exitRoom(); location.hash = "#/"; }
        return;
      }
      S.networkErrors++;
      if (S.networkErrors === 1) toast("网络波动，重连中", "error");
    } finally {
      S.pollBusy = false;
      schedulePoll();
    }
  }

  function schedulePoll() {
    clearTimeout(S.roomTimer);
    if (!S.roomCode || S.view !== "room" || !activeToken()) return;
    let delay = S.devMode ? 1000 : (S.room && S.room.status === "playing" ? 750 : 1400);
    if (S.networkErrors) delay = Math.min(5000, 1000 + S.networkErrors * 700);
    S.roomTimer = setTimeout(pollRoom, delay);
  }

  function pollSoon(delay) {
    clearTimeout(S.roomTimer);
    S.roomTimer = setTimeout(pollRoom, delay || 80);
  }

  function applyRoom(room) {
    S.room = room;
    S.clockOffset = (room.server_now || Date.now() / 1000) * 1000 - Date.now();
    if (!room.game) {
      S.lastGameStarted = null;
      S.overKey = "";
      S.pendingOverRoom = null;
    } else if (room.game.started !== S.lastGameStarted) {
      S.lastGameStarted = room.game.started;
      S.lastEventId = 0;
      S.lastRollId = 0;
      S.rollInitialized = false;
      S.lastLogVersion = -1;
      S.chatInitialized = false;
      S.lastChatId = 0;
      S.lastChatSig = "";
      S.overKey = "";
      S.pendingOverRoom = null;
    }
    if (!S.devMode && room.you) {
      S.identity = { token: S.token, name: room.you.name, color: room.you.color };
      saveIdentity(room.code, S.identity);
    }
    renderRoom(room);
  }

  function shareLink(code) {
    return location.origin + "/#/r/" + code;
  }

  function renderRoom(room) {
    const inGame = room.status !== "waiting";
    document.body.classList.toggle("in-game", inGame);
    $("#waitingRoom").hidden = inGame;
    $("#gameRoom").hidden = !inGame;
    if (!inGame) {
      if (S.board) { S.board.destroy(); S.board = null; }
      if (S.dice3d) { S.dice3d.destroy(); S.dice3d = null; }
      renderWaiting(room);
      renderChat(room.chat || [], $("#waitingChat"), false);
      setModal("overModal", false);
      document.title = room.name;
    } else {
      renderGame(room);
      renderChat(room.chat || [], $("#gameChat"), true);
      document.title = room.name;
    }
    renderProps(room);
  }

  const props = {
    chicken: ["🐔", "扔鸡"],
    brick: ["🧱", "扔砖头"],
    water: ["💧", "泼水"],
    tea: ["🍵", "倒茶"],
    tomato: ["🍅", "扔番茄"],
    flower: ["🌹", "送花"],
  };
  let propRoom = null;
  let lastPropId = 0;
  let propFx = null;

  function ensurePropFx() {
    if (propFx) return propFx;
    const canvas = $("#propEffectsCanvas");
    if (canvas && window.MahjongEffects) {
      propFx = new window.MahjongEffects(canvas);
    }
    return propFx;
  }

  function renderProps(room) {
    const events = room.chat || [];
    const latest = events.at(-1)?.id || 0;
    if (propRoom !== room.code) {
      propRoom = room.code;
      lastPropId = latest;
      return;
    }
    for (const event of events) {
      if (event.id > lastPropId && props[event.prop]) playProp(event);
    }
    lastPropId = latest;
  }

  function playProp(event) {
    const fx = ensurePropFx();
    if (!fx || !props[event.prop]) return;
    const panel = document.body.classList.contains("in-game") ? "#gameRoom" : "#waitingRoom";
    const point = (seat) => {
      const r = (panel === "#gameRoom" ? S.board?.airportRect(seat) : null) || document.querySelector(panel + ' [data-prop-seat="' + seat + '"]')?.getBoundingClientRect();
      return r && r.width && r.bottom > 0 && r.top < innerHeight
        ? [r.left + r.width / 2, r.top + r.height / 2]
        : [innerWidth / 2, innerHeight / 2];
    };
    let [x, y] = point(event.seat);
    let [tx, ty] = point(event.target);
    if (Math.hypot(tx - x, ty - y) < 20) {
      x = innerWidth * 0.72;
      y = innerHeight * 0.72;
      tx = innerWidth * 0.28;
      ty = innerHeight * 0.28;
    }
    fx.play(event.prop, {
      from: { x, y },
      to: { x: tx, y: ty },
      scale: 1,
      rate: 1,
    }).catch((err) => {
      console.error("playProp failed:", err);
    });
  }

  document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-prop-seat]");
    const menu = $("#propMenu");
    if (!button || menu.contains(event.target)) {
      if (!menu.contains(event.target)) menu.hidden = true;
      return;
    }
    openPropMenu(Number(button.dataset.propSeat), button.getBoundingClientRect());
  });

  function openPropMenu(target, r) {
    const menu = $("#propMenu");
    const mySeat = S.devMode ? (S.room?.game ? S.room.game.turn : 0) : S.room?.you?.seat;
    if (!S.room || !activeToken() || mySeat === target) return;
    const code = S.room.code;
    menu.replaceChildren();
    for (const [prop, [emoji, label]] of Object.entries(props)) {
      const option = document.createElement("button");
      option.type = "button";
      option.textContent = emoji + " " + label;
      option.onclick = async () => {
        menu.hidden = true;
        if (S.room?.code !== code) return;
        try {
          await API.chat(code, activeToken(), "", prop, target);
          pollSoon(80);
        } catch (err) {
          toast(err.message || "道具发送失败", "error");
        }
      };
      menu.append(option);
    }
    menu.hidden = false;
    menu.style.left = Math.max(8, Math.min(r.left, innerWidth - menu.offsetWidth - 8)) + "px";
    menu.style.top = (r.bottom + menu.offsetHeight + 8 <= innerHeight
      ? r.bottom + 4 : Math.max(8, r.top - menu.offsetHeight - 4)) + "px";
  }

  // ---------------------------------------------------------------- waiting
  function renderWaiting(room) {
    $("#roomTitle").textContent = room.name;
    $("#roomCode").textContent = room.code;
    $("#roomRound").textContent = "第 " + room.round + " 局";
    $("#colorPanel").hidden = false;

    const cards = [];
    for (let seat = 0; seat < room.max_players; seat++) {
      const p = room.players.find((x) => x.seat === seat);
      if (!p) {
        cards.push('<div class="wait-card empty"><span>空座</span></div>');
        continue;
      }
      const host = p.is_host ? '<span class="tag-pill">房主</span>' : "";
      const mine = room.you && p.seat === room.you.seat ? '<span class="tag-pill secondary">你</span>' : "";
      const status = !p.online ? "离线" : p.auto ? "托管" : "在线";
      cards.push('<div class="wait-card' + (mine ? " mine" : "") + '">' +
        '<button type="button" class="wait-plane-badge" aria-label="互动道具" data-prop-seat="' + p.seat + '" style="--c:' + (p.hex || "var(--outline)") + '">' + svgIcon("ic-flight") + "</button>" +
        '<div class="wait-info"><div class="wait-name">' + esc(p.name) + host + mine + "</div>" +
        '<div class="wait-sub"><span class="' + (p.online ? "dot-online" : "dot-offline") + '"></span>' + status + "</div></div></div>");
    }
    $("#waitGrid").innerHTML = cards.join("");

    const me = room.you ? room.players.find((p) => p.seat === room.you.seat) : null;
    renderSwatches(room, me);

    const startBtn = $("#btnStart");
    startBtn.hidden = !room.is_host;
    startBtn.disabled = !room.can_start;
    $("#waitingHint").textContent = waitingHint(room);
  }

  function waitingHint(room) {
    if (room.players.length < 2) return "至少需要 2 位玩家，复制链接邀请好友";
    const noColor = room.players.filter((p) => !p.color);
    if (noColor.length) return "等待 " + noColor.map((p) => p.name).join("、") + " 选色";
    if (!room.is_host) return "等待房主开始";
    return "已就绪，可以开始";
  }

  function renderSwatches(room, me) {
    const wrap = $("#colorSwatches");
    if (!wrap) return;
    wrap.innerHTML = (room.color_options || COLORS).map((c) => {
      const takenBy = room.players.find((p) => p.color === c.key && (!me || p.seat !== me.seat));
      const selected = me && me.color === c.key;
      return '<button type="button" class="plane-swatch' + (selected ? " selected" : "") + '" ' +
        'style="--c:' + c.hex + '" data-color="' + c.key + '" aria-label="颜色"' +
        (takenBy ? " disabled" : "") + ">" + svgIcon("ic-flight") + "</button>";
    }).join("");
  }

  async function chooseColor(color) {
    if (!S.room || !S.token || S.room.status !== "waiting") return;
    try {
      await API.setColor(S.roomCode, S.token, color);
      Sound.play("click");
      pollSoon(80);
    } catch (err) {
      toast(err.message || "选色失败", "error");
      Sound.play("error");
      pollSoon(200);
    }
  }

  // ---------------------------------------------------------------- game
  function ensureDice3D() {
    if (S.dice3d) return S.dice3d;
    const stage = $("#diceStage");
    if (!stage || !window.Dice3D) return null;
    S.dice3d = new window.Dice3D(stage);
    return S.dice3d;
  }

  function ensureBoard() {
    if (S.board) return S.board;
    const canvas = $("#boardCanvas");
    if (!canvas) return null;
    S.board = new SkyBoard(canvas, {
      onPlane: (plane) => handlePlane(plane),
      onAirport: openPropMenu,
      onStep: (kind, idx) => {
        if (kind === "walk" || kind === "enter_board") Sound.play("walk", idx);
        else if (kind === "launch") Sound.play("launch");
        else if (kind === "jump") Sound.play("jump");
        else if (kind === "fly") Sound.play("fly");
        else if (kind === "crash") Sound.play("capture");
        else if (kind === "finish") Sound.play("finish");
      },
      onCrash: ({ attackerSeat, victimSeat, attackTotal, hitTotal }) => {
        if (!S.room || !S.room.game) return;
        const players = S.room.game.players || [];
        const attacker = players.find((p) => p.seat === attackerSeat);
        const victim = players.find((p) => p.seat === victimSeat);
        if (!attacker || !victim) return;
        const mySeat = S.room.you ? S.room.you.seat : -1;
        const attack = {2: "锋芒毕露", 3: "无坚不摧", 4: "无人可挡", 5: "横扫千军", 6: "天下无双"};
        const hardship = {3: "连连翻车", 5: "屡战屡败"};
        if (S.devMode && hardship[hitTotal]) {
          showMilestone(hardship[hitTotal], "victim");
        }
        if (mySeat === victimSeat && !S.devMode) {
          showMilestone(hardship[hitTotal] || ("用户" + attacker.name + "把您撞飞了"), "victim");
        } else if (mySeat === attackerSeat || (S.devMode && (attack[attackTotal] || !hardship[hitTotal]))) {
          showMilestone(attack[attackTotal] || ("您撞飞了用户" + victim.name), "attacker");
        }
      },
      onIdle: () => {
        if (S.room && S.room.game) {
          renderGameControls(S.room);
          if (S.pendingOverRoom) {
            const overRoom = S.pendingOverRoom;
            S.pendingOverRoom = null;
            showOverModal(overRoom);
          }
        }
      },
    });
    return S.board;
  }

  function boardBusy() {
    return Boolean(S.board && S.board.isBusy());
  }

  let achievementGame = null;
  let achievementId = 0;

  function renderAchievements(room) {
    const game = room.game;
    const events = game.achievements || [];
    const latest = events.at(-1)?.id || 0;
    if (achievementGame !== game.started) {
      achievementGame = game.started;
      achievementId = S.devMode ? 0 : latest;
    }
    for (const event of events) {
      const title = extraAchievements[event.key]?.[0];
      if (title && event.id > achievementId && (S.devMode || event.seat === room.you?.seat)) {
        showMilestone(title, event.role);
      }
    }
    achievementId = Math.max(achievementId, latest);
  }

  function renderGame(room) {
    const game = room.game;
    if (!game) return;
    $("#gameRoomName").textContent = room.name;
    $("#gameRoomCode").textContent = room.code;
    const activeSeat = S.devMode ? game.turn : (room.you ? room.you.seat : null);
    const board = ensureBoard();
    if (board) board.setState(game, activeSeat);

    renderGameControls(room);
    renderGamePlayers(game, room);
    renderLog(game);
    handleGameEvent(game);
    renderAchievements(room);

    if (game.phase === "over") {
      setModal("endPromptModal", false);
      setModal("endVoteModal", false);
      if (boardBusy()) S.pendingOverRoom = room;
      else showOverModal(room);
    } else {
      setModal("overModal", false);
      renderEndVoteModals(room);
    }
    updateCountdown();
  }

  function renderGameControls(room) {
    const game = room.game;
    if (!game) return;
    const mySeat = S.devMode ? game.turn : (room.you ? room.you.seat : -1);
    const myTurn = game.turn === mySeat && room.status === "playing";
    const turnPlayer = game.players.find((p) => p.seat === game.turn) || game.players[0];

    const banner = $("#turnBanner");
    if (game.phase === "over") {
      banner.textContent = "对局结束";
      banner.className = "turn-pill";
    } else if (myTurn) {
      banner.textContent = S.devMode
        ? (turnPlayer.name + (game.phase === "roll" ? " 掷骰" : " 选机"))
        : (game.phase === "roll" ? "轮到你掷骰" : "轮到你选机");
      banner.className = "turn-pill your";
    } else {
      banner.textContent = "等待 " + turnPlayer.name;
      banner.className = "turn-pill";
    }

    $("#turnLabel").textContent = game.phase === "over" ? "已结束" : myTurn ? "当前操作" : "当前回合";
    $("#turnName").textContent = game.phase === "over" ? "结算完成" : turnPlayer.name;
    $("#turnName").style.color = game.phase === "over" ? "" : turnPlayer.hex;

    renderDice(game, myTurn, turnPlayer.hex);

    const rollBtn = $("#btnRoll");
    const rollLbl = $("#btnRollLabel");
    const autoBtn = $("#btnAuto");
    if (autoBtn) {
      const meRoom = room.you ? (room.players || []).find((x) => x.seat === room.you.seat) : null;
      const isAuto = !!(meRoom && meRoom.auto);
      autoBtn.hidden = S.devMode || !meRoom || game.phase === "over";
      autoBtn.classList.toggle("active", isAuto);
      autoBtn.textContent = isAuto ? "取消托管" : "机器人托管";
    }
    const canRoll = myTurn && game.phase === "roll" && !S.actionBusy && !boardBusy();
    rollBtn.disabled = !canRoll;
    const diceStage = $("#diceStage");
    if (diceStage) diceStage.classList.toggle("can-roll", canRoll);
    const turnCard = $("#turnCard");
    if (turnCard) turnCard.classList.toggle("can-roll", canRoll);
    const compact = window.innerWidth <= 979;
    if (game.phase === "over") rollLbl.textContent = compact ? "结束" : "对局结束";
    else if (game.phase === "move") rollLbl.textContent = myTurn ? (compact ? "选机" : "选择高亮飞机") : (compact ? "走子" : "等待走子");
    else if (myTurn) rollLbl.textContent = boardBusy() ? (compact ? "飞行" : "移动中") : (S.actionBusy ? (compact ? "掷骰" : "掷骰中") : (compact ? "掷骰" : "掷骰子"));
    else rollLbl.textContent = compact ? "等待" : "等待掷骰";

    const hint = $("#boardHint");
    if (game.phase === "over") hint.textContent = "对局结束";
    else if (boardBusy()) hint.textContent = "飞行中";
    else if (myTurn) {
      if (game.phase === "roll") hint.textContent = game.six_count === 1 ? "已掷出 6，可再掷一次" : "点击掷骰子";
      else if (game.moves && game.moves.length) hint.textContent = "点击高亮飞机移动";
      else hint.textContent = "无可移动飞机，即将跳过";
    } else {
      hint.textContent = "等待 " + turnPlayer.name;
    }
  }

  function renderDice(game, myTurn, accentHex) {
    const d3 = ensureDice3D();
    const face = game.dice || game.last_roll || 1;
    if (d3) {
      d3.setAccent(accentHex);
      d3.setFace(face);
    }
    const text = $("#diceText");
    const hint = $("#diceHint");
    if (game.phase === "over") {
      text.textContent = "对局结束";
      hint.textContent = "查看本局排名";
    } else if (game.phase === "move") {
      text.textContent = (game.dice || game.last_roll || "?") + " 点";
      if (myTurn) {
        if (game.moves && game.moves.length) {
          hint.textContent = game.dice === 6 && game.six_count === 2 ? "本次走完结束回合" : "点击高亮飞机";
        } else {
          hint.textContent = "无可移动飞机";
        }
      } else {
        hint.textContent = "等待对手选择";
      }
    } else {
      text.textContent = myTurn ? "请掷骰" : "等待掷骰";
      hint.textContent = game.six_count === 1 ? "奖励掷骰（再出 6 不再追加）" : "掷出 5 或 6 可进跑道";
    }
  }

  function triggerDiceAnimation(face) {
    const d3 = ensureDice3D();
    if (d3) d3.rollTo(face || 1);
    Sound.play("roll");
  }

  function renderColorCounts(list) {
    if (!list || !list.length) return '<span class="pc-stat-zero">0</span>';
    return list.map((item) =>
      '<span class="pc-color-chip" style="--cc:' + item.hex + '" title="' + esc(item.name || "") + '">' +
        svgIcon("ic-flight") + "<span>×" + item.count + "</span></span>"
    ).join("");
  }

  function renderGamePlayers(game, room) {
    const wrap = $("#gamePlayers");
    wrap.innerHTML = game.players.map((p) => {
      const meta = room.players.find((x) => x.seat === p.seat) || {};
      const active = game.turn === p.seat && game.phase !== "over";
      const dots = p.planes.map((plane) => {
        let cls = "airport";
        if (plane.finished) cls = "goal";
        else if (plane.zone === "slide") cls = "slide";
        else if (plane.zone === "board") cls = "board";
        else if (plane.zone === "runway") cls = "runway";
        return '<span class="pc-plane ' + cls + '">' + svgIcon("ic-flight") + "</span>";
      }).join("");
      const status = S.devMode ? "" : (p.is_bot ? "托管" : meta.auto ? "托管" : meta.online === false ? "离线" : "");
      return '<div class="player-card' + (active ? " active" : "") + '" style="--pc:' + p.hex + '">' +
        '<div class="player-card-head"><span class="pc-plane-dot">' + svgIcon("ic-flight") + '</span>' +
        '<span class="pc-name">' + esc(p.name) + "</span>" +
        (status ? '<span class="pc-off">' + status + "</span>" : "") +
        "</div>" +
        '<div class="pc-crash-stats">' +
          '<div class="pc-stat-row"><span class="pc-stat-lbl">撞飞</span><span class="pc-stat-vals">' + renderColorCounts(p.captures_detail) + "</span></div>" +
          '<div class="pc-stat-row"><span class="pc-stat-lbl">被撞</span><span class="pc-stat-vals">' + renderColorCounts(p.captured_detail) + "</span></div>" +
        "</div>" +
        '<div class="pc-foot"><div class="pc-planes">' + dots + '</div><span class="pc-goal-cnt">到达 ' + p.finished + "/" + p.planes.length + '</span></div></div>';
    }).join("");
  }

  function renderLog(game) {
    if (game.version === S.lastLogVersion) return;
    S.lastLogVersion = game.version;
    const list = $("#logList");
    if (!list) return;
    const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 32;
    const prevTop = list.scrollTop;
    const logs = game.log || [];
    list.innerHTML = logs.map((item) => '<div class="log-item ' + esc(item.kind || "info") + '">' + esc(item.text) + "</div>").join("");
    list.scrollTop = atBottom ? list.scrollHeight : prevTop;
  }

  function handleGameEvent(game) {
    const re = game.last_roll_event;
    if (!S.rollInitialized) {
      S.rollInitialized = true;
      S.lastRollId = re ? re.id : 0;
    } else if (re && re.id > S.lastRollId) {
      S.lastRollId = re.id;
      triggerDiceAnimation(re.dice || game.dice || game.last_roll || 1);
      const rollActor = re.name ? re.name + " " : "";
      toast(rollActor + "掷出了 " + re.dice + " 点", "roll", 2500);
    }
    const ev = game.last_event;
    if (ev) S.lastEventId = ev.id;
  }

  function updateCountdown() {
    const room = S.room;
    const timer = $("#turnTimer");
    const bar = $("#turnProgressBar");
    if (!room || !room.game || !timer) return;
    const game = room.game;
    if (S.devMode || room.status !== "playing" || game.phase === "over") {
      timer.textContent = S.devMode ? "∞" : "—";
      timer.classList.remove("warn");
      if (bar) bar.style.width = S.devMode ? "100%" : "0%";
      return;
    }
    const remain = Math.max(0, (game.turn_deadline || 0) * 1000 - (Date.now() + S.clockOffset));
    const sec = Math.ceil(remain / 1000);
    timer.textContent = String(sec);
    timer.classList.toggle("warn", sec <= 5);
    if (bar) bar.style.width = Math.min(100, (remain / 20000) * 100) + "%";

    const nowMs = Date.now() + S.clockOffset;
    if (room.end_prompt) {
      const pSec = Math.max(0, Math.ceil((room.end_prompt.expires_at * 1000 - nowMs) / 1000));
      const pEl = $("#endPromptTimer");
      if (pEl) pEl.textContent = pSec + " 秒后默认不发起";
      if (pSec <= 0) setModal("endPromptModal", false);
    }
    if (room.end_vote) {
      const vSec = Math.max(0, Math.ceil((room.end_vote.expires_at * 1000 - nowMs) / 1000));
      const vEl = $("#endVoteTimer");
      if (vEl) vEl.textContent = "剩余 " + vSec + " 秒";
      if (vSec <= 0) setModal("endVoteModal", false);
    }
  }

  // ---------------------------------------------------------------- actions
  async function rollDice() {
    const tok = activeToken();
    if (!S.roomCode || !tok || S.actionBusy) return;
    S.actionBusy = true;
    $("#btnRoll").disabled = true;
    try {
      await API.roll(S.roomCode, tok);
      pollSoon(60);
    } catch (err) {
      toast(err.message || "掷骰失败", "error");
      Sound.play("error");
      pollSoon(180);
    } finally {
      S.actionBusy = false;
    }
  }

  function handlePlane(plane) {
    const room = S.room;
    if (!room || !room.game || room.game.phase !== "move") return;
    if (boardBusy()) return;
    const mySeat = S.devMode ? room.game.turn : (room.you ? room.you.seat : -1);
    if (room.game.turn !== mySeat) return;
    const moves = (room.game.moves || []).filter((m) => m.plane === plane);
    if (!moves.length) return;
    sendMove(plane);
  }

  async function sendMove(plane) {
    const tok = activeToken();
    if (!S.roomCode || !tok || S.actionBusy) return;
    S.actionBusy = true;
    try {
      await API.move(S.roomCode, tok, plane);
      pollSoon(60);
    } catch (err) {
      toast(err.message || "移动失败", "error");
      Sound.play("error");
      pollSoon(180);
    } finally {
      S.actionBusy = false;
    }
  }

  // ---------------------------------------------------------------- chat
  function spawnDanmaku(msg) {
    const layer = $("#danmakuLayer");
    if (!layer || !msg || msg.system || !msg.text) return;
    const width = layer.clientWidth || 360;
    const compact = window.innerWidth <= 680;
    const laneCount = compact ? 3 : 4;
    const laneHeight = compact ? 32 : 38;
    const now = performance.now();

    let bestLane = 0;
    for (let i = 0; i < laneCount; i++) {
      if ((S.danmakuLanes[i] || 0) <= now) { bestLane = i; break; }
      if ((S.danmakuLanes[i] || 0) < (S.danmakuLanes[bestLane] || 0)) bestLane = i;
    }

    // Look up sender's chosen color
    let color = "#9dc0ff";
    if (S.room && S.room.players && msg.seat != null) {
      const p = S.room.players.find((x) => x.seat === msg.seat);
      if (p && p.hex) color = p.hex;
    }

    const durSec = Math.max(5.5, Math.min(9.0, 5.2 + msg.text.length * 0.14));
    S.danmakuLanes[bestLane] = now + Math.max(1500, durSec * 280);

    const item = document.createElement("div");
    item.className = "danmaku-item";
    item.style.setProperty("--dc", color);
    item.style.setProperty("--dm-dur", durSec.toFixed(2) + "s");
    item.style.setProperty("--dm-dist", (width + 48) + "px");
    item.style.top = (6 + bestLane * laneHeight) + "px";
    item.innerHTML =
      svgIcon("ic-flight") +
      '<span class="danmaku-author">' + esc(msg.name || "") + "</span>" +
      "<span>" + esc(msg.text) + "</span>";

    const cleanup = () => item.remove();
    item.addEventListener("animationend", cleanup, { once: true });
    setTimeout(cleanup, durSec * 1000 + 600);
    layer.appendChild(item);
  }

  function renderChat(chat, container, isGame) {
    if (!container) return;
    const sig = (isGame ? "g" : "w") + chat.length + ":" + (chat.length ? chat[chat.length - 1].id : 0);
    if (S.lastChatSig === sig) return;
    S.lastChatSig = sig;
    const atBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 32;
    const prevTop = container.scrollTop;
    container.innerHTML = "";
    chat.forEach((m) => {
      if (m.prop) return;
      const line = document.createElement("div");
      line.className = "chat-line" + (m.system ? " system" : "");
      if (m.system) {
        line.textContent = m.text;
      } else {
        const name = document.createElement("strong");
        name.textContent = m.name;
        line.appendChild(name);
        line.appendChild(document.createTextNode(m.text));
      }
      container.appendChild(line);
    });
    container.scrollTop = atBottom ? container.scrollHeight : prevTop;
    if (isGame) {
      const maxId = chat.length ? chat[chat.length - 1].id : 0;
      if (!S.chatInitialized) {
        S.chatInitialized = true;
        S.lastChatId = maxId;
      } else if (maxId > S.lastChatId) {
        const fresh = chat.filter((m) => m.id > S.lastChatId && !m.system && !m.prop);
        fresh.forEach((m, i) => {
          setTimeout(() => spawnDanmaku(m), i * 180);
        });
        if (S.activeTab !== "chat" && fresh.length > 0) {
          const badge = $("#chatBadge");
          if (badge) {
            badge.hidden = false;
            badge.textContent = String(fresh.length);
          }
        }
        S.lastChatId = maxId;
      }
    }
  }

  async function sendChatText(text) {
    const tok = activeToken();
    const clean = (text || "").trim();
    if (!clean || !S.roomCode || !tok) return false;
    try {
      await API.chat(S.roomCode, tok, clean);
      Sound.play("click");
      pollSoon(80);
      return true;
    } catch (err) {
      toast(err.message || "发送失败", "error");
      return false;
    }
  }

  async function sendChat(e, inputId) {
    if (e) e.preventDefault();
    const input = document.getElementById(inputId);
    if (!input) return;
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    const ok = await sendChatText(text);
    if (!ok) input.value = text;
  }

  function initQuickDrawers() {
    const html = QUICK_PHRASES.map((phrase, idx) =>
      '<button type="button" class="quick-item" data-quick-idx="' + idx + '">' + esc(phrase) + "</button>"
    ).join("");
    ["waitingQuickDrawer", "gameQuickDrawer"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = html;
    });
  }

  function closeQuickDrawers() {
    $$(".quick-drawer").forEach((d) => (d.hidden = true));
    $$(".quick-toggle").forEach((b) => {
      b.classList.remove("open");
      b.setAttribute("aria-expanded", "false");
    });
  }

  function toggleQuickDrawer(drawerId, btn) {
    const drawer = document.getElementById(drawerId);
    if (!drawer) return;
    const willOpen = drawer.hidden;
    closeQuickDrawers();
    if (willOpen) {
      drawer.hidden = false;
      btn.classList.add("open");
      btn.setAttribute("aria-expanded", "true");
      Sound.play("click");
    }
  }

  function switchTab(tab) {
    S.activeTab = tab;
    $$(".seg-tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    $("#logPane").hidden = tab !== "log";
    $("#chatPane").hidden = tab !== "chat";
    if (tab === "chat") {
      const badge = $("#chatBadge");
      if (badge) badge.hidden = true;
      const list = $("#gameChat");
      if (list) list.scrollTop = list.scrollHeight;
    }
  }

  // ---------------------------------------------------------------- end vote modals
  function renderEndVoteModals(room) {
    const nowMs = Date.now() + S.clockOffset;
    const prompt = room.end_prompt;
    const showPrompt = Boolean(
      room.is_host &&
      prompt &&
      !room.end_vote &&
      prompt.expires_at * 1000 > nowMs
    );
    if (showPrompt) {
      $("#endPromptDesc").textContent = (prompt.name || "有玩家") + " 已走完全程，是否发起投票提前结束本局？";
      setModal("endPromptModal", true);
    } else {
      setModal("endPromptModal", false);
    }

    const vote = room.end_vote;
    const showVote = Boolean(vote && vote.expires_at * 1000 > nowMs);
    if (showVote) {
      $("#endVoteDesc").textContent = (vote.initiator_name || "房主") + " 发起了提前结束投票（需 " + vote.needed + "/" + vote.total + " 票通过）";
      $("#endVoteStats").textContent = "同意 " + vote.yes + " 票 · 反对 " + vote.no + " 票";
      const voted = vote.your_vote !== null && vote.your_vote !== undefined;
      $("#endVoteActions").hidden = voted;
      const st = $("#endVoteStatus");
      st.hidden = !voted;
      if (voted) st.textContent = vote.your_vote ? "你已投票：同意结束" : "你已投票：继续对局";
      setModal("endVoteModal", true);
    } else {
      setModal("endVoteModal", false);
    }
  }

  // ---------------------------------------------------------------- game over
  function showOverModal(room) {
    const game = room.game;
    if (!game || game.phase !== "over") return;
    const key = room.code + ":" + game.started + ":" + game.winner;
    if (S.overKey === key) return;
    S.overKey = key;
    const winner = game.players.find((p) => p.seat === game.winner);
    const iWon = !S.devMode && room.you && winner && winner.seat === room.you.seat;
    $("#overTitle").textContent = iWon ? "获胜" : (winner ? winner.name + " 获胜" : "对局结束");
    const ranking = game.ranking && game.ranking.length ? game.ranking : game.players.map((p) => p.seat);
    $("#overRanking").innerHTML = ranking.map((seat, i) => {
      const p = game.players.find((x) => x.seat === seat);
      if (!p) return "";
      return '<div class="ranking-row' + (i === 0 ? " first" : "") + '">' +
        '<span class="ranking-no">' + (i + 1) + "</span>" +
        '<span class="ranking-plane" style="color:' + p.hex + '">' + svgIcon("ic-flight") + "</span>" +
        '<span class="ranking-name">' + esc(p.name) + "</span>" +
        '<span class="ranking-planes">到达 ' + p.finished + "/" + p.planes.length + "  撞击 " + p.captures + "</span></div>";
    }).join("");
    $("#btnReset").hidden = !S.devMode && !room.is_host;
    $("#overHint").textContent = S.devMode ? "" : (room.is_host ? "房主可开启下一局" : "等待房主开启下一局");
    setModal("overModal", true);
    Sound.play("win");
  }

  // ---------------------------------------------------------------- bindings
  function bind() {
    window.addEventListener("hashchange", route);
    // Unlock Web Audio immediately on any user gesture so async fetches/animations always play sound
    document.addEventListener("pointerdown", () => Sound.unlock(), { passive: true });
    document.addEventListener("keydown", () => Sound.unlock(), { passive: true });

    // Hidden Developer Mode trigger: 5 rapid clicks on home "飞行棋" (zero hints!)
    const handleDevTap = () => {
      if (S.view !== "home" || S.devMode) return;
      const now = Date.now();
      S.devDblClicks = S.devDblClicks.filter((t) => now - t < 2500);
      S.devDblClicks.push(now);
      if (S.devDblClicks.length >= 5) {
        S.devDblClicks = [];
        enterDevMode(4);
      }
    };
    const heroTitle = $("#homeHeroTitle");
    if (heroTitle) heroTitle.addEventListener("click", handleDevTap);
    const brandEl = $(".brand");
    if (brandEl) {
      brandEl.addEventListener("click", (e) => {
        if (S.view === "home" && !S.devMode) {
          e.preventDefault();
          handleDevTap();
        }
      });
    }

    // Developer toolbar actions
    $("#devBar").addEventListener("click", (e) => {
      const nBtn = e.target.closest("[data-dev-n]");
      if (nBtn) { enterDevMode(Number(nBtn.dataset.devN)); return; }
      const dBtn = e.target.closest("[data-dev-dice]");
      if (dBtn) { devRollDice(Number(dBtn.dataset.devDice)); return; }
      const sBtn = e.target.closest("[data-dev-setup]");
      if (sBtn) { devSetupPreset(sBtn.dataset.devSetup); return; }
      const xBtn = e.target.closest("[data-dev-sfx]");
      if (xBtn) {
        const sfx = xBtn.dataset.devSfx;
        if (sfx === "victim_banner") {
          Sound.play("capture", 0, true);
          showMilestone("用户P1把您撞飞了", "victim");
        } else if (sfx === "roll") {
          const d3 = ensureDice3D();
          if (d3) d3.rollTo(Math.floor(Math.random() * 6) + 1);
          Sound.play("roll", 0, true);
        } else {
          Sound.play(sfx, 0, true);
        }
        return;
      }
      const pBtn = e.target.closest("[data-dev-prop]");
      if (pBtn) {
        const prop = pBtn.dataset.devProp;
        const fromSeat = S.room?.game ? S.room.game.turn : 0;
        const players = S.room?.players || [];
        const targetPlayer = players.find((p) => p.seat !== fromSeat && !p.left);
        const toSeat = targetPlayer ? targetPlayer.seat : (fromSeat === 0 ? 1 : 0);
        playProp({ seat: fromSeat, target: toSeat, prop });
      }
    });
    $("#devAchievement").addEventListener("change", (event) => {
      devSetupPreset(event.target.value);
      event.target.value = "";
    });
    $("#btnDevExit").addEventListener("click", exitDevMode);

    $("#btnCreateHero").addEventListener("click", () => openIdentity("create"));
    $("#btnJoinHero").addEventListener("click", () => setModal("codeModal", true));
    $("#btnRulesTop").addEventListener("click", () => setModal("rulesModal", true));
    $("#btnRules").addEventListener("click", () => setModal("rulesModal", true));

    $("#identityForm").addEventListener("submit", submitIdentity);
    $("#identityColors").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-pick-color]");
      if (!btn || btn.disabled) return;
      S.identityColor = btn.dataset.pickColor;
      renderIdentityColors();
      Sound.play("click");
    });
    $("#maxPlayersGroup").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-max]");
      if (!btn) return;
      $("#identityMax").value = btn.dataset.max;
      $$("#maxPlayersGroup button").forEach((b) => b.classList.toggle("active", b === btn));
      Sound.play("click");
    });
    $$("[data-close-identity]").forEach((el) => el.addEventListener("click", () => {
      setModal("identityModal", false);
      if (S.roomCode && !S.token) confirmLeave("#/");
    }));
    $$("[data-close-code]").forEach((el) => el.addEventListener("click", () => setModal("codeModal", false)));
    $$("[data-close-modal]").forEach((el) => el.addEventListener("click", closeAllModals));

    $("#codeForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const code = $("#codeInput").value.trim().toUpperCase();
      if (!code) return;
      setModal("codeModal", false);
      if (location.hash === "#/r/" + code) route();
      else location.hash = "#/r/" + code;
    });

    $("#colorSwatches").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-color]");
      if (btn && !btn.disabled) chooseColor(btn.dataset.color);
    });

    $("#roomCodeBtn").addEventListener("click", () => copyText($("#roomCode").textContent, "已复制房号"));
    $("#btnCopyLink").addEventListener("click", () => copyText(shareLink(S.roomCode || ""), "已复制链接"));
    $("#btnLeaveWaiting").addEventListener("click", () => confirmLeave("#/"));
    $("#btnLeaveOver").addEventListener("click", () => confirmLeave("#/"));

    $("#btnStart").addEventListener("click", async () => {
      if (!S.room || !S.room.can_start) return;
      try {
        await API.startGame(S.roomCode, S.token);
        Sound.play("launch");
        pollSoon(80);
      } catch (err) { toast(err.message, "error"); }
    });
    $("#btnRoll").addEventListener("click", rollDice);
    const autoBtnEl = $("#btnAuto");
    if (autoBtnEl) {
      autoBtnEl.addEventListener("click", async (e) => {
        e.stopPropagation();
        if (!S.roomCode || !activeToken() || S.devMode) return;
        const nextAuto = !autoBtnEl.classList.contains("active");
        autoBtnEl.disabled = true;
        try {
          const data = await API.setAuto(S.roomCode, activeToken(), nextAuto);
          if (data && data.room) renderRoom(data.room);
          pollSoon(60);
        } catch (err) {
          toast(err.message || "托管切换失败", "error");
        } finally {
          autoBtnEl.disabled = false;
        }
      });
    }
    $("#turnCard").addEventListener("click", (e) => {
      if (e.target.closest("#btnRoll, #btnAuto")) return;
      if (!$("#btnRoll").disabled) rollDice();
    });

    $("#waitingChatForm").addEventListener("submit", (e) => sendChat(e, "waitingChatInput"));
    $("#gameChatForm").addEventListener("submit", (e) => sendChat(e, "gameChatInput"));
    initQuickDrawers();
    $$("[data-quick-toggle]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleQuickDrawer(btn.dataset.quickToggle, btn);
      });
    });
    $$(".quick-drawer").forEach((drawer) => {
      drawer.addEventListener("click", async (e) => {
        const item = e.target.closest("[data-quick-idx]");
        if (!item) return;
        const phrase = QUICK_PHRASES[Number(item.dataset.quickIdx)];
        closeQuickDrawers();
        if (phrase) await sendChatText(phrase);
      });
    });
    document.addEventListener("click", (e) => {
      if (!e.target.closest(".quick-drawer") && !e.target.closest("[data-quick-toggle]")) {
        closeQuickDrawers();
      }
    });
    $$(".seg-tabs button").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));
    $("#btnGameChat").addEventListener("click", () => {
      switchTab("chat");
      const panel = $(".game-panel");
      if (panel && window.innerWidth < 980) panel.scrollIntoView({ behavior: "smooth", block: "start" });
    });

    $("#btnEndPromptVote").addEventListener("click", async () => {
      const tok = activeToken();
      if (!S.roomCode || !tok) return;
      try {
        const res = await API.respondEndPrompt(S.roomCode, tok, "start_vote");
        if (res.room) applyRoomState(res.room);
      } catch (err) { toast(err.message || "操作失败", "error"); }
    });
    $("#btnEndPromptDismiss").addEventListener("click", async () => {
      const tok = activeToken();
      if (!S.roomCode || !tok) return;
      setModal("endPromptModal", false);
      try {
        const res = await API.respondEndPrompt(S.roomCode, tok, "dismiss");
        if (res.room) applyRoomState(res.room);
      } catch (err) { toast(err.message || "操作失败", "error"); }
    });
    $("#btnEndVoteYes").addEventListener("click", async () => {
      const tok = activeToken();
      if (!S.roomCode || !tok) return;
      try {
        const res = await API.castEndVote(S.roomCode, tok, true);
        if (res.room) applyRoomState(res.room);
      } catch (err) { toast(err.message || "投票失败", "error"); }
    });
    $("#btnEndVoteNo").addEventListener("click", async () => {
      const tok = activeToken();
      if (!S.roomCode || !tok) return;
      try {
        const res = await API.castEndVote(S.roomCode, tok, false);
        if (res.room) applyRoomState(res.room);
      } catch (err) { toast(err.message || "投票失败", "error"); }
    });

    $("#btnReset").addEventListener("click", async () => {
      if (S.devMode) {
        setModal("overModal", false);
        S.overKey = "";
        S.pendingOverRoom = null;
        devSetupPreset("reset");
        return;
      }
      try {
        await API.reset(S.roomCode, S.token);
        setModal("overModal", false);
        S.overKey = "";
        S.pendingOverRoom = null;
        Sound.play("launch");
        pollSoon(80);
      } catch (err) { toast(err.message, "error"); }
    });

    $("#btnTheme").addEventListener("click", () => {
      S.theme = S.theme === "light" ? "dark" : "light";
      localStorage.setItem("skyracers.theme", S.theme);
      applyTheme();
      Sound.play("click");
    });
    $("#btnSound").addEventListener("click", () => {
      S.sound = !S.sound;
      localStorage.setItem("skyracers.sound", S.sound ? "on" : "off");
      updateSoundButton();
      if (S.sound) Sound.play("click");
    });

    document.addEventListener("click", (e) => {
      const a = e.target.closest('a[href="#/"]');
      if (!a) return;
      if (S.view === "room" && S.roomCode) {
        e.preventDefault();
        confirmLeave("#/");
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (!$("#identityModal").hidden) {
          setModal("identityModal", false);
          if (S.roomCode && !S.token) confirmLeave("#/");
        } else {
          closeAllModals();
        }
      }
    });

    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && S.view === "room" && S.roomCode && activeToken()) pollSoon(80);
    });

    setInterval(updateCountdown, 250);
  }

  function copyText(text, message) {
    if (!text) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => toast(message, "ok")).catch(() => toast(text));
    } else {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); toast(message, "ok"); } catch (err) { toast(text); }
      ta.remove();
    }
  }

  function boot() {
    applyTheme();
    updateSoundButton();
    bind();
    loadStats();
    const direct = location.pathname.match(/^\/r\/([A-Za-z0-9]{4,8})\/?$/);
    if (direct) {
      history.replaceState(null, "", "/#/r/" + direct[1].toUpperCase());
    }
    if (!location.hash) location.hash = "#/";
    else route();
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
