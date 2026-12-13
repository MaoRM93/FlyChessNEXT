/* Sky Racers API client (anonymous, share-link rooms) */
(function () {
  "use strict";

  class ApiError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  }

  const API = {
    async request(path, options) {
      options = options || {};
      const headers = { Accept: "application/json" };
      if (options.body !== undefined) headers["Content-Type"] = "application/json";
      if (options.token) headers["X-Player-Token"] = options.token;
      let res;
      try {
        res = await fetch(path, {
          method: options.method || "GET",
          headers,
          body: options.body === undefined ? undefined : JSON.stringify(options.body),
          cache: "no-store",
        });
      } catch (err) {
        throw new ApiError(0, "网络连接失败，请检查网络后重试");
      }
      let data = null;
      try {
        data = await res.json();
      } catch (err) {
        throw new ApiError(res.status, "服务器返回了无法解析的数据");
      }
      if (!res.ok || !data || data.ok === false) {
        throw new ApiError(res.status, (data && data.error) || "请求失败 (" + res.status + ")");
      }
      return data;
    },

    stats() { return this.request("/api/stats"); },
    preview(code) { return this.request("/api/rooms/" + encodeURIComponent(code) + "/preview"); },
    createRoom(payload) { return this.request("/api/rooms", { method: "POST", body: payload }); },
    joinRoom(code, payload, token) {
      return this.request("/api/rooms/" + encodeURIComponent(code) + "/join", {
        method: "POST", body: payload, token: token,
      });
    },
    state(code, token) { return this.request("/api/rooms/" + encodeURIComponent(code), { token: token }); },
    leave(code, token) {
      return this.request("/api/rooms/" + encodeURIComponent(code) + "/leave", {
        method: "POST", body: {}, token: token,
      });
    },
    setColor(code, token, color) {
      return this.request("/api/rooms/" + encodeURIComponent(code) + "/color", {
        method: "POST", body: { color: color }, token: token,
      });
    },
    startGame(code, token) {
      return this.request("/api/rooms/" + encodeURIComponent(code) + "/start", {
        method: "POST", body: {}, token: token,
      });
    },
    roll(code, token) {
      return this.request("/api/rooms/" + encodeURIComponent(code) + "/roll", {
        method: "POST", body: {}, token: token,
      });
    },
    move(code, token, plane) {
      return this.request("/api/rooms/" + encodeURIComponent(code) + "/move", {
        method: "POST", body: { plane: plane }, token: token,
      });
    },
    setAuto(code, token, auto) {
      return this.request("/api/rooms/" + encodeURIComponent(code) + "/auto", {
        method: "POST", body: { auto: !!auto }, token: token,
      });
    },
    chat(code, token, text, prop, target) {
      return this.request("/api/rooms/" + encodeURIComponent(code) + "/chat", {
        method: "POST", body: { text, prop, target }, token: token,
      });
    },
    reset(code, token) {
      return this.request("/api/rooms/" + encodeURIComponent(code) + "/reset", {
        method: "POST", body: {}, token: token,
      });
    },
    respondEndPrompt(code, token, action) {
      return this.request("/api/rooms/" + encodeURIComponent(code) + "/endprompt", {
        method: "POST", body: { action: action }, token: token,
      });
    },
    castEndVote(code, token, agree) {
      return this.request("/api/rooms/" + encodeURIComponent(code) + "/endvote", {
        method: "POST", body: { agree: Boolean(agree) }, token: token,
      });
    },
    createDevRoom(maxPlayers) {
      return this.request("/api/dev/rooms", { method: "POST", body: { max_players: maxPlayers } });
    },
    devRoll(code, token, dice) {
      return this.request("/api/dev/rooms/" + encodeURIComponent(code) + "/roll", {
        method: "POST", body: dice == null ? {} : { dice: dice }, token: token,
      });
    },
    devSetup(code, token, preset) {
      return this.request("/api/dev/rooms/" + encodeURIComponent(code) + "/setup", {
        method: "POST", body: { preset: preset }, token: token,
      });
    },
  };

  window.API = API;
  window.ApiError = ApiError;
})();
