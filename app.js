/* Lionstone lifting tracker.
 *
 * Runs on an iPad stuck on iOS 12, so this file sticks to ES2017:
 * no optional chaining, no ?? , no object spread, no Array.flat.
 *
 * Data lives in a private GitHub repo (default adamcriley/training-logs):
 *   reads   app/routines.json and the newest lifting/*.json files
 *   writes  lifting/YYYY-MM-DD.json when a workout is finished
 *           checkins/YYYY-MM-DD.json for the daily body check (saving again the same day replaces it)
 * Everything is mirrored in localStorage so the app works with no signal.
 */
(function () {
  'use strict';

  var KEYS = {
    config: 'ls.config', routines: 'ls.routines', recent: 'ls.recent',
    current: 'ls.current', outbox: 'ls.outbox', lastSync: 'ls.lastSync', lastDone: 'ls.lastDone',
    summary: 'ls.summary', runs: 'ls.runs', paddles: 'ls.paddles', model: 'ls.model', modelFit: 'ls.modelFit', suggestions: 'ls.suggestions', forecast: 'ls.forecast', body: 'ls.body',
    wellness: 'ls.wellness', checks: 'ls.checks', checkOut: 'ls.checkOut'
  };
  var DEFAULT_CONFIG = { token: '', owner: 'adamcriley', repo: 'training-logs', branch: 'main', rest: 90 };
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var RECENT_FILES = 8;
  var APP_VERSION = 12; // keep in step with ?v= in index.html and CACHE in sw.js

  var app = document.getElementById('app');
  var restEl = document.getElementById('rest');
  var restTimeEl = document.getElementById('rest-time');

  var state = {
    screen: 'home',
    weekOffset: 0,
    selDay: null,
    config: load(KEYS.config, null),
    routines: load(KEYS.routines, null),
    recent: load(KEYS.recent, []),
    current: load(KEYS.current, null),
    outbox: load(KEYS.outbox, []),
    lastSync: load(KEYS.lastSync, null),
    lastDone: load(KEYS.lastDone, null),
    summary: load(KEYS.summary, null),
    runs: load(KEYS.runs, null),
    paddles: load(KEYS.paddles, null),
    model: load(KEYS.model, null),
    modelFit: load(KEYS.modelFit, null),
    suggestions: load(KEYS.suggestions, null),
    forecast: load(KEYS.forecast, null),
    body: load(KEYS.body, null),
    wellness: load(KEYS.wellness, null),
    checks: load(KEYS.checks, {}),      // date -> body check, last 60 days
    checkOut: load(KEYS.checkOut, []),  // body checks waiting to upload
    checkDraft: null,
    syncing: false,
    message: '',
    restEnd: null,
    beeped: false
  };

  /* ---------- storage ---------- */
  function load(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }
  function save(key, value) {
    try {
      if (value === null || value === undefined) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(value));
    } catch (e) { /* storage full or blocked: keep going in memory */ }
  }

  /* ---------- helpers ---------- */
  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function localIso(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function prettyDate(iso) {
    if (!iso) return '';
    var p = iso.slice(0, 10).split('-');
    var d = new Date(+p[0], +p[1] - 1, +p[2]);
    return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()] + ' ' + d.getDate();
  }
  function fmtNum(n) { return n === null || n === undefined || n === '' ? '' : String(Math.round(n * 10) / 10); }
  function fmtClock(sec) {
    sec = Math.max(0, Math.round(sec));
    var m = Math.floor(sec / 60), s = sec % 60;
    if (m >= 60) return Math.floor(m / 60) + ':' + pad(m % 60) + ':' + pad(s);
    return m + ':' + pad(s);
  }
  function setText(s) {
    return s.map(function (x) {
      return x.weight_lbs === null || x.weight_lbs === undefined ? String(x.reps) : fmtNum(x.weight_lbs) + '×' + x.reps;
    }).join(', ') + (s.length && s.every(function (x) { return x.weight_lbs === null || x.weight_lbs === undefined; }) ? ' reps' : '');
  }
  function weightStep(w) { return w !== null && w < 100 ? 2.5 : 5; }

  /* ---------- GitHub ---------- */
  function b64decode(str) { return decodeURIComponent(escape(atob(str.replace(/\s/g, '')))); }
  function b64encode(str) { return btoa(unescape(encodeURIComponent(str))); }

  function gh(method, path, body) {
    var c = state.config;
    var url = 'https://api.github.com/repos/' + c.owner + '/' + c.repo + '/contents/' + path;
    if (method === 'GET') url += '?ref=' + encodeURIComponent(c.branch) + '&t=' + Date.now();
    var opts = {
      method: method,
      headers: { 'Authorization': 'token ' + c.token, 'Accept': 'application/vnd.github.v3+json' }
    };
    if (body) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    return fetch(url, opts).then(function (res) {
      if (res.status === 404) return null;
      if (!res.ok) {
        return res.text().then(function (t) {
          var err = new Error('GitHub ' + res.status + ': ' + t.slice(0, 140));
          err.status = res.status;
          throw err;
        });
      }
      return res.json();
    });
  }
  function ghJson(path) {
    return gh('GET', path).then(function (f) { return f ? JSON.parse(b64decode(f.content)) : null; });
  }

  async function refreshData() {
    if (!state.config || !state.config.token) return;
    state.syncing = true; render();
    try {
      var routines = await ghJson('app/routines.json');
      if (!routines) throw new Error('app/routines.json not found in ' + state.config.repo);
      var listing = (await gh('GET', 'lifting')) || [];
      var names = listing.filter(function (f) { return /\.json$/.test(f.name); })
        .map(function (f) { return f.name; }).sort().slice(-RECENT_FILES);
      var recent = [];
      for (var i = 0; i < names.length; i++) {
        var w = await ghJson('lifting/' + names[i]);
        if (w) recent.push(w);
      }
      var summaryFile = await gh('GET', 'summary/lifts.csv');
      if (summaryFile) { state.summary = b64decode(summaryFile.content); save(KEYS.summary, state.summary); }
      var runsFile = await gh('GET', 'summary/runs.csv');
      if (runsFile) { state.runs = b64decode(runsFile.content); save(KEYS.runs, state.runs); }
      var paddleFile = await gh('GET', 'summary/paddling.csv');
      if (paddleFile) { state.paddles = b64decode(paddleFile.content); save(KEYS.paddles, state.paddles); }
      var modelFile = await gh('GET', 'summary/model_daily.csv');
      if (modelFile) { state.model = b64decode(modelFile.content); save(KEYS.model, state.model); }
      var fit = await ghJson('summary/model_fit.json');
      if (fit) { state.modelFit = fit; save(KEYS.modelFit, fit); }
      var sug = await ghJson('summary/suggestions.json');
      if (sug) { state.suggestions = sug; save(KEYS.suggestions, sug); }
      var fc = await gh('GET', 'summary/forecast.csv');
      if (fc) { state.forecast = b64decode(fc.content); save(KEYS.forecast, state.forecast); }
      var bd = await gh('GET', 'summary/body_daily.csv');
      if (bd) { state.body = b64decode(bd.content); save(KEYS.body, state.body); }
      var wl = await gh('GET', 'summary/wellness_daily.csv');
      if (wl) { state.wellness = b64decode(wl.content); save(KEYS.wellness, state.wellness); }
      var ck = await gh('GET', 'summary/checkins.csv');
      if (ck) mergeChecks(b64decode(ck.content));
      state.routines = routines; save(KEYS.routines, routines);
      state.recent = recent; save(KEYS.recent, recent);
      state.lastSync = new Date().toISOString(); save(KEYS.lastSync, state.lastSync);
      state.message = '';
    } catch (e) {
      state.message = navigator.onLine === false ? 'Offline — using saved routines.' : e.message;
    }
    state.syncing = false;
    await flushOutbox();
    render();
  }

  /* Upload queued workouts. A day with two workouts gets -2, -3 ... */
  var flushing = null;
  function flushOutbox() {
    // one upload run at a time; callers share the run in progress
    if (!flushing) flushing = doFlush().then(function () { flushing = null; }, function () { flushing = null; });
    return flushing;
  }
  async function doFlush() {
    if ((!state.outbox.length && !state.checkOut.length) || !state.config || !state.config.token) return;
    var remaining = [];
    for (var i = 0; i < state.outbox.length; i++) {
      var w = state.outbox[i];
      try {
        await uploadWorkout(w);
        state.recent.push(w);
        state.recent = state.recent.slice(-RECENT_FILES);
        save(KEYS.recent, state.recent);
      } catch (e) {
        remaining.push(w);
        state.message = 'Not uploaded yet: ' + e.message;
      }
    }
    state.outbox = remaining; save(KEYS.outbox, remaining);
    var keep = [];
    for (var j = 0; j < state.checkOut.length; j++) {
      try { await uploadCheck(state.checkOut[j]); } catch (e) { keep.push(state.checkOut[j]); state.message = 'Body check not uploaded yet: ' + e.message; }
    }
    state.checkOut = keep; save(KEYS.checkOut, keep);
  }

  async function uploadCheck(ck) {
    var path = 'checkins/' + ck.date + '.json';
    var existing = await gh('GET', path);
    var body = { message: 'Body check ' + ck.date + ' (iPad)', content: b64encode(JSON.stringify(ck, null, 2) + '\n'), branch: state.config.branch };
    if (existing) body.sha = existing.sha;
    return gh('PUT', path, body);
  }

  async function uploadWorkout(w) {
    var content = b64encode(JSON.stringify(w, null, 2) + '\n');
    for (var n = 1; n < 10; n++) {
      var path = 'lifting/' + w.date + (n === 1 ? '' : '-' + n) + '.json';
      var existing = await gh('GET', path);
      var body = { message: 'Log ' + w.title + ' workout ' + w.date + ' (iPad)', content: content, branch: state.config.branch };
      if (!existing) return gh('PUT', path, body);
      var prior = JSON.parse(b64decode(existing.content));
      if (prior.id && prior.id === w.id) { body.sha = existing.sha; return gh('PUT', path, body); }
    }
    throw new Error('too many workouts on ' + w.date);
  }

  /* ---------- body check ---------- */
  // Rules come from model/rules.json via suggestions.json; these defaults cover the first sync.
  var CHECK_DEFAULT = { areas: ['Hip', 'Back', 'Knee', 'Ankle / foot', 'Calf / shin', 'Hamstring', 'Shoulder', 'Neck', 'Other'],
    swap_level: 4, see_someone_level: 7 };
  function checkRules() {
    var r = state.suggestions && state.suggestions.body_check_rules;
    return r && r.areas ? r : CHECK_DEFAULT;
  }
  function checkText(ck) {
    return ck.areas.length ? ck.areas.map(function (a) { return a.area + ' ' + a.level + '/10'; }).join(' \u00b7 ') : 'All good';
  }
  function keepRecentChecks() {
    var cut = dayIso(addDays(new Date(), -60));
    Object.keys(state.checks).forEach(function (k) { if (k < cut) delete state.checks[k]; });
    save(KEYS.checks, state.checks);
  }
  // Checks from summary/checkins.csv (e.g. saved on another device); ones still waiting to upload win.
  function mergeChecks(text) {
    var pending = {}, byDay = {};
    state.checkOut.forEach(function (c) { pending[c.date] = true; });
    csvRows(text).forEach(function (r) {
      var c = byDay[r.date] = byDay[r.date] || { date: r.date, areas: [] };
      if (r.area) c.areas.push({ area: r.area, level: +r.level });
    });
    Object.keys(byDay).forEach(function (k) { if (!pending[k]) state.checks[k] = byDay[k]; });
    keepRecentChecks();
  }
  function saveCheck(areas) {
    var now = new Date(), today = dayIso(now);
    var ck = { date: today, time: localIso(now).slice(11), areas: areas, source: 'ipad' };
    state.checks[today] = ck; keepRecentChecks();
    state.checkOut = state.checkOut.filter(function (c) { return c.date !== today; }).concat([ck]);
    save(KEYS.checkOut, state.checkOut);
    state.checkDraft = null;
    render();
    flushOutbox().then(render);
  }
  // What today's check means for a day's plan. when = 'today' or 'tomorrow'. Never "push through".
  function checkAdvice(ck, p, when) {
    if (!ck || !ck.areas.length) return null;
    var r = checkRules();
    var top = ck.areas.reduce(function (a, x) { return x.level > a.level ? x : a; }, ck.areas[0]);
    var L = top.level, floor = L >= r.swap_level ? r.swap_level : 1;
    var what = ck.areas.filter(function (x) { return x.level >= floor; }).map(function (x) { return x.area + ' ' + x.level + '/10'; }).join(', ');
    var isRun = p && p.kind === 'run', isLift = p && p.kind === 'lift';
    if (when === 'tomorrow') {
      return L >= r.swap_level ? { cls: 'warn', text: 'Today: ' + what + '. Do a body check tomorrow morning before deciding on this ' + (isLift ? 'lift' : 'run') + '.' } : null;
    }
    var text;
    if (L >= r.see_someone_level) text = what + ': rest it today, and get it looked at by a doctor or physical therapist before running on it.';
    else if (L >= r.swap_level) text = what + (isRun ? ': walk or rest instead of this run. Run another day, once it feels fine.' :
      isLift ? ': skip or lighten anything that loads it today.' : ': take it easy today.');
    else text = what + ': go by feel, and stop if it gets worse.';
    return { cls: L >= r.swap_level ? 'warn' : 'mild', text: text };
  }
  function renderCheck(today) {
    var ck = state.checks[today], dr = state.checkDraft, r = checkRules();
    var out = '<div class="chk">';
    if (dr) {
      var names = r.areas.filter(function (a) { return a !== 'Other'; });
      dr.forEach(function (x) { if (names.indexOf(x.area) < 0) names.push(x.area); });
      out += '<div class="chk-head">What\'s bothering you?</div><div class="chk-areas">' + names.concat(['Other\u2026']).map(function (a) {
        var on = dr.some(function (x) { return x.area === a; });
        return '<button class="chip' + (on ? ' on' : '') + '" data-action="chk-area" data-a="' + esc(a) + '">' + esc(a) + '</button>';
      }).join('') + '</div>';
      dr.forEach(function (x) {
        out += '<div class="chk-row"><div class="chk-name">' + esc(x.area) + '</div><div class="chk-levels">';
        for (var i = 1; i <= 10; i++) {
          out += '<button class="lvl' + (x.level === i ? ' on' : '') + (i >= r.see_someone_level ? ' hi' : i >= r.swap_level ? ' mid' : '') +
            '" data-action="chk-level" data-a="' + esc(x.area) + '" data-l="' + i + '">' + i + '</button>';
        }
        out += '</div></div>';
      });
      out += (dr.length ? '<div class="chk-hint">1\u20133 noticeable \u00b7 4\u20136 changes how you move \u00b7 7+ hard to ignore</div>' : '') +
        '<div class="row-buttons"><button class="primary" data-action="chk-save">' + (dr.length ? 'Save' : 'Save as all good') + '</button>' +
        '<button class="ghost" data-action="chk-cancel">Cancel</button></div>';
    } else if (ck) {
      out += '<div class="chk-done"><div class="grow"><span class="muted">Body check</span> ' + esc(checkText(ck)) + '</div>' +
        '<button class="ghost small" data-action="chk-edit">Change</button></div>';
    } else {
      out += '<div class="chk-head">Body check</div><div class="chk-sub">Anything bothering you today?</div>' +
        '<div class="row-buttons"><button data-action="chk-good">All good</button><button data-action="chk-edit">Something\'s bothering me</button></div>';
    }
    return out + '</div>';
  }

  /* ---------- history ---------- */
  function lastPerformance(name) {
    var best = null;
    var all = state.recent.slice();
    for (var i = 0; i < all.length; i++) {
      var ex = all[i].exercises.filter(function (e) { return e.name === name; })[0];
      if (ex && (!best || all[i].start > best.start)) best = { start: all[i].start, date: all[i].date, sets: ex.sets };
    }
    if (!best && state.routines) {
      state.routines.routines.forEach(function (r) {
        r.exercises.forEach(function (e) {
          if (e.name === name && e.last && (!best || e.last.date > best.date)) best = { date: e.last.date, sets: e.last.sets };
        });
      });
    }
    return best;
  }
  function lastRoutineDate(title) {
    var d = null;
    state.recent.forEach(function (w) { if (w.title === title && (!d || w.date > d)) d = w.date; });
    return d;
  }

  /* ---------- workout ---------- */
  function startWorkout(name) {
    var routine = state.routines.routines.filter(function (r) { return r.name === name; })[0];
    var now = new Date();
    state.current = {
      id: now.getTime().toString(36) + Math.random().toString(36).slice(2, 6),
      title: routine.name,
      start: localIso(now),
      startMs: now.getTime(),
      exercises: routine.exercises.map(function (e) {
        var last = lastPerformance(e.name);
        var sets = [];
        for (var i = 0; i < e.sets; i++) {
          var lw = null;
          if (last && last.sets.length) lw = (last.sets[i] || last.sets[last.sets.length - 1]).weight_lbs;
          sets.push({ weight_lbs: e.bodyweight ? null : lw, reps: e.target_reps, done: false });
        }
        return { name: e.name, bodyweight: e.bodyweight, per_hand: !!e.per_hand, target_reps: e.target_reps, last: last, sets: sets };
      })
    };
    persistCurrent();
    state.screen = 'workout';
    render();
    window.scrollTo(0, 0);
  }
  function persistCurrent() { save(KEYS.current, state.current); }

  function finishWorkout() {
    var c = state.current;
    var end = new Date();
    var exercises = [];
    c.exercises.forEach(function (e) {
      var sets = e.sets.filter(function (s) { return s.done; })
        .map(function (s) { return { weight_lbs: e.bodyweight ? null : num(s.weight_lbs), reps: num(s.reps) }; });
      if (sets.length) exercises.push({ name: e.name, per_hand: e.per_hand, notes: null, sets: sets });
    });
    var workout = {
      id: c.id,
      date: c.start.slice(0, 10),
      title: c.title,
      start: c.start,
      end: localIso(end),
      duration_min: Math.round((end.getTime() - c.startMs) / 60000),
      source: 'ipad',
      exercises: exercises
    };
    state.outbox.push(workout); save(KEYS.outbox, state.outbox);
    state.lastDone = workout; save(KEYS.lastDone, workout);
    state.current = null; persistCurrent();
    stopRest();
    state.screen = 'done';
    render();
    flushOutbox().then(render);
  }
  function num(v) {
    if (v === null || v === undefined || v === '') return null;
    var n = parseFloat(v);
    return isNaN(n) ? null : n;
  }

  /* ---------- rest timer ---------- */
  var audioCtx = null;
  function unlockAudio() {
    if (audioCtx) return;
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    audioCtx = new Ctx();
    var buf = audioCtx.createBuffer(1, 1, 22050);
    var src = audioCtx.createBufferSource();
    src.buffer = buf; src.connect(audioCtx.destination);
    if (src.start) src.start(0); else src.noteOn(0);
  }
  function beep() {
    if (!audioCtx) return;
    [0, 0.25, 0.5].forEach(function (t) {
      var o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = 880; o.connect(g); g.connect(audioCtx.destination);
      var at = audioCtx.currentTime + t;
      g.gain.setValueAtTime(0.4, at); g.gain.exponentialRampToValueAtTime(0.001, at + 0.2);
      o.start(at); o.stop(at + 0.21);
    });
  }
  function startRest() {
    state.restEnd = Date.now() + (state.config.rest || 90) * 1000;
    state.beeped = false;
    restEl.classList.remove('hidden', 'over');
    tick();
  }
  function stopRest() { state.restEnd = null; restEl.classList.add('hidden'); }
  function tick() {
    if (state.restEnd) {
      var left = (state.restEnd - Date.now()) / 1000;
      if (left <= 0) {
        restTimeEl.textContent = '+' + fmtClock(-left);
        restEl.classList.add('over');
        if (!state.beeped) { state.beeped = true; beep(); }
        if (left < -60) stopRest();
      } else {
        restTimeEl.textContent = fmtClock(left);
        restEl.classList.remove('over');
      }
    }
    var clock = document.getElementById('clock');
    if (clock && state.current) clock.textContent = fmtClock((Date.now() - state.current.startMs) / 1000);
  }
  setInterval(tick, 250);

  /* ---------- screens ---------- */
  function header(sub) {
    var tab = state.screen === 'progress' ? 'progress' : 'train';
    return '<div class="brand"><img src="img/logo-240.png" alt="">' +
      '<div><h1>Lionstone</h1><div class="sub">' + esc(sub) + '</div></div><div class="spacer"></div>' +
      '<div class="tabs"><button data-action="tab-train" class="' + (tab === 'train' ? 'on' : '') + '">Train</button>' +
      '<button data-action="tab-progress" class="' + (tab === 'progress' ? 'on' : '') + '">Progress</button></div>' +
      '<button class="ghost small gear" data-action="settings" aria-label="Settings">\u2699\ufe0e</button></div>';
  }

  function renderProgress() {
    var out = '<div class="wrap">' + header('Progress');
    if (!window.LionProgress) out += '<p class="muted">Progress view failed to load.</p>';
    else if (!state.summary && !state.runs) out += '<p class="muted">' + (state.syncing ? 'Loading your history\u2026' : 'No history loaded yet. Tap Sync on the Train tab.') + '</p>';
    else out += '<div id="progress-root" class="progress"></div>';
    return out + '</div>';
  }

  function renderSetup() {
    var c = state.config || DEFAULT_CONFIG;
    return '<div class="wrap">' + header('Setup') +
      '<h2>Connect to your training log</h2>' +
      '<p class="note">Paste a GitHub fine-grained token that can read and write the contents of your training-logs repo. ' +
      'It is stored only on this iPad.</p>' +
      '<label>GitHub token</label><input class="field" id="f-token" type="password" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" value="' + esc(c.token) + '">' +
      '<label>Owner</label><input class="field" id="f-owner" autocapitalize="off" autocorrect="off" value="' + esc(c.owner) + '">' +
      '<label>Repository</label><input class="field" id="f-repo" autocapitalize="off" autocorrect="off" value="' + esc(c.repo) + '">' +
      '<label>Rest timer (seconds)</label><input class="field" id="f-rest" type="number" value="' + esc(c.rest || 90) + '">' +
      '<div class="row-buttons"><button class="primary" data-action="save-config">Save &amp; connect</button>' +
      (state.config && state.config.token ? '<button data-action="home">Cancel</button>' : '') + '</div>' +
      (state.message ? '<div class="msg ' + (state.messageGood ? 'good' : 'err') + '">' + esc(state.message) + '</div>' : '') +
      '<div class="note" style="margin-top:32px;border-top:1px solid #2c271c;padding-top:16px">App version ' + APP_VERSION +
      '. Reload to pick up the newest version (your settings and any workout in progress are kept).</div>' +
      '<div class="row-buttons"><button data-action="reload">Reload app</button></div>' +
      '</div>';
  }

  /* ---------- week preview (Train home) ---------- */
  // Plan from summary/suggestions.json (built nightly by scripts/suggest.py in training-logs);
  // done from summary/lifts.csv, summary/runs.csv, recent workouts and the upload queue.
  var SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var LIFT_ON = { 1: 'Monday', 3: 'Wednesday', 5: 'Friday' };
  var RUN_ON = { 0: true, 2: true, 4: true, 6: true };

  function dayIso(d) { return localIso(d).slice(0, 10); }
  function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
  function mondayOf(d) { return addDays(d, -((d.getDay() + 6) % 7)); }
  function fmtPace(p) {
    var m = Math.floor(p), s = Math.round((p - m) * 60);
    if (s === 60) { m++; s = 0; }
    return m + ':' + pad(s);
  }
  function csvRows(text) {
    return text && window.LionProgress && window.LionProgress.parseCsv ? window.LionProgress.parseCsv(text) : [];
  }

  function doneByDay() {
    var done = {};
    var add = function (iso, item) { (done[iso] = done[iso] || []).push(item); };
    var lifts = {};
    csvRows(state.summary).forEach(function (r) { lifts[r.date + '|' + r.workout] = (lifts[r.date + '|' + r.workout] || 0) + 1; });
    state.recent.concat(state.outbox).forEach(function (w) {
      var sets = w.exercises.reduce(function (a, e) { return a + e.sets.length; }, 0);
      lifts[w.date + '|' + w.title] = Math.max(lifts[w.date + '|' + w.title] || 0, sets);
    });
    Object.keys(lifts).forEach(function (k) { var p = k.split('|'); add(p[0], { kind: 'lift', title: p[1], sets: lifts[k] }); });
    csvRows(state.runs).forEach(function (r) {
      add(r.date, { kind: r.kind === 'walk' ? 'walk' : 'run', mi: parseFloat(r.distance_mi) || 0, pace: parseFloat(r.pace_min_per_mi) || 0,
        hr: r.avg_hr, treadmill: r.type === 'treadmill' });
    });
    return done;
  }

  function weekDays() {
    var plan = {};
    ((state.suggestions && state.suggestions.days) || []).forEach(function (d) { plan[d.date] = d; });
    var done = doneByDay(), start = addDays(mondayOf(new Date()), 7 * state.weekOffset), out = [];
    for (var i = 0; i < 7; i++) {
      var d = addDays(start, i), iso = dayIso(d), p = plan[iso];
      if (!p && LIFT_ON[d.getDay()]) p = { kind: 'lift', routine: LIFT_ON[d.getDay()] };
      if (!p && RUN_ON[d.getDay()]) p = { kind: 'run', title: 'Run day' };
      out.push({ date: d, iso: iso, plan: p, done: done[iso] || [] });
    }
    return out;
  }

  function isDone(day) {
    var want = day.plan && day.plan.kind;
    return day.done.some(function (x) { return want === 'lift' ? x.kind === 'lift' : x.kind === 'run'; });
  }

  function doneLine(x) {
    if (x.kind === 'lift') return x.title + ' lift \u00b7 ' + x.sets + ' sets';
    return (x.kind === 'walk' ? 'Walk ' : x.treadmill ? 'Treadmill run ' : 'Run ') + x.mi.toFixed(1) + ' mi' +
      (x.pace ? ' \u00b7 ' + fmtPace(x.pace) + ' /mi \u00b7 ' + (60 / x.pace).toFixed(1) + ' mph' : '') + (x.hr ? ' \u00b7 ' + x.hr + ' bpm' : '');
  }

  function renderWeek() {
    var days = weekDays(), today = dayIso(new Date());
    if (!state.selDay || !days.some(function (d) { return d.iso === state.selDay; })) {
      state.selDay = days.some(function (d) { return d.iso === today; }) ? today : days[0].iso;
    }
    var label = state.weekOffset === 0 ? 'This week' : state.weekOffset === 1 ? 'Next week' : state.weekOffset === -1 ? 'Last week' :
      'Week of ' + prettyDate(days[0].iso);
    var out = '<div class="wk-head"><button class="ghost wk-arrow" data-action="week" data-d="-1"' + (state.weekOffset <= -8 ? ' disabled' : '') + '>\u2039</button>' +
      '<div class="wk-label">' + label + '</div>' +
      '<button class="ghost wk-arrow" data-action="week" data-d="1"' + (state.weekOffset >= 1 ? ' disabled' : '') + '>\u203a</button></div><div class="wk">';
    days.forEach(function (d) {
      var p = d.plan, what = '';
      if (p && p.kind === 'lift') what = '<div class="wk-lift">' + esc(p.routine.slice(0, 3)) + '</div>';
      else if (p && p.distance_mi) what = '<div class="wk-run">' + p.distance_mi.toFixed(1) + '<span> mi</span></div>';
      else if (p) what = '<div class="wk-run muted">Run</div>';
      out += '<button class="wk-day' + (d.iso === today ? ' today' : '') + (d.iso === state.selDay ? ' sel' : '') + (p && p.optional ? ' opt' : '') +
        '" data-action="day" data-d="' + d.iso + '"><div class="wk-dow">' + SHORT_DAYS[d.date.getDay()] + '</div><div class="wk-n">' + d.date.getDate() + '</div>' +
        what + '<div class="wk-done">' + (isDone(d) ? '\u2713' : d.done.length ? '\u2022' : '') + '</div></button>';
    });
    out += '</div>' + (state.selDay === today ? renderCheck(today) : '') + renderDayDetail(days.filter(function (d) { return d.iso === state.selDay; })[0], today);
    var s = state.suggestions;
    if (s && s.generated && s.generated < dayIso(addDays(new Date(), -2))) {
      out += '<p class="note">Suggestions were built ' + prettyDate(s.generated) + '. Tap Sync now to refresh.</p>';
    } else if (!s) {
      out += '<p class="note">No run suggestions yet. Tap Sync now.</p>';
    }
    return out;
  }

  function renderDayDetail(d, today) {
    var p = d.plan, out = '<div class="day-card">';
    var when = DAYS[d.date.getDay()] + ', ' + prettyDate(d.iso) + (d.iso === today ? '<span class="tag">TODAY</span>' : '');
    out += '<div class="day-when">' + when + (p && p.optional ? '<span class="opt-tag">optional</span>' : '') + '</div>';
    var adv = d.iso === today ? checkAdvice(state.checks[today], p, 'today') :
      d.iso === dayIso(addDays(new Date(), 1)) ? checkAdvice(state.checks[today], p, 'tomorrow') : null;
    if (adv) out += '<div class="day-check ' + adv.cls + '">' + esc(adv.text) + '</div>';
    d.done.forEach(function (x) { out += '<div class="day-done">\u2713 Done: ' + esc(doneLine(x)) + '</div>'; });
    if (!p) {
      out += '<div class="day-title">Rest day</div>';
    } else if (p.kind === 'lift') {
      var r = state.routines && state.routines.routines.filter(function (x) { return x.name === p.routine; })[0];
      if (d.iso === today && !isDone(d) && r) {
        out += (p.fuel ? '<div class="day-fuel">' + esc(p.fuel) + '</div>' : '') + '</div><button class="routine today" data-action="start" data-name="' + esc(r.name) + '"><div class="grow"><div class="name">Start ' + esc(r.name) +
          '</div><div class="meta">' + r.exercises.length + ' exercises</div></div><div class="go">\u203a</div></button>';
        return out;
      }
      out += '<div class="day-title">' + esc(p.routine) + ' lift</div>' +
        (r ? '<div class="day-sub">' + esc(r.exercises.map(function (e) { return e.name.replace(/ \(.*\)/, ''); }).join(' \u00b7 ')) + '</div>' : '') +
        (p.fuel ? '<div class="day-fuel">' + esc(p.fuel) + '</div>' : '');
    } else if (!p.distance_mi) {
      out += d.done.length ? '' : '<div class="day-title">Run day</div><div class="day-sub">' + (d.iso < today ? 'Nothing logged.' : 'No suggestion for this day yet.') + '</div>';
    } else {
      out += '<div class="day-title">' + esc(p.title) + '</div><div class="day-dist">' + p.distance_mi.toFixed(1) + ' mi</div>' +
        '<div class="day-paces"><div class="day-pace"><div class="k">Outside</div><div class="v">' + esc(p.pace_text) + '</div><div class="u">min / mile</div></div>' +
        '<div class="day-pace"><div class="k">Treadmill</div><div class="v">' + esc(p.speed_text) + '</div><div class="u">mph at ' + p.incline_pct + '% incline</div></div></div>' +
        '<div class="day-sub">About ' + p.est_min + ' min' + (p.workout ? ' \u00b7 ' + esc(p.workout) : '') + '</div>';
      if (p.workout_pace) {
        out += '<div class="day-sub">Faster parts: ' + esc(p.workout_pace.pace_text) + ' /mi \u00b7 ' + esc(p.workout_pace.speed_text) + ' mph</div>';
      }
      if (p.why) out += '<div class="day-why">' + esc(p.why) + '</div>';
      if (p.fuel) out += '<div class="day-fuel">' + esc(p.fuel) + '</div>';
      if (state.suggestions && state.suggestions.safety_note) out += '<div class="day-why">' + esc(state.suggestions.safety_note) + '</div>';
    }
    return out + '</div>';
  }

  function renderHome() {
    var today = DAYS[new Date().getDay()];
    var out = '<div class="wrap">' + header(today + ', ' + prettyDate(localIso(new Date())));
    if (state.current) {
      out += '<button class="routine today" data-action="resume"><div class="grow"><div class="name">Resume ' + esc(state.current.title) +
        '</div><div class="meta">Started ' + esc(state.current.start.slice(11)) + '</div></div><div class="go">›</div></button>';
    }
    out += renderWeek();
    if (!state.routines) {
      out += '<p class="note">' + (state.syncing ? 'Loading your routines…' : 'No routines loaded yet.') + '</p>';
    } else {
      out += '<h3 class="all-head">All routines</h3>';
      state.routines.routines.forEach(function (r) {
        var last = lastRoutineDate(r.name);
        out += '<button class="routine' + (r.name === today && !state.current ? ' today' : '') + '" data-action="start" data-name="' + esc(r.name) + '">' +
          '<div class="grow"><div class="name">' + esc(r.name) + (r.name === today ? '<span class="tag">TODAY</span>' : '') + '</div>' +
          '<div class="meta">' + r.exercises.length + ' exercises · ' + esc(r.exercises.slice(0, 3).map(function (e) { return e.name.replace(/ \(.*\)/, ''); }).join(', ')) +
          '…' + (last ? ' · last ' + prettyDate(last) : '') + '</div></div><div class="go">›</div></button>';
      });
    }
    var pending = state.outbox.length, pendingChecks = state.checkOut.length;
    out += '<div class="status"><span class="dot' + (pending || pendingChecks || state.message ? ' warn' : '') + '"></span>' +
      (state.syncing ? 'Syncing with GitHub…' :
        pending ? pending + ' workout' + (pending > 1 ? 's' : '') + ' waiting to upload' :
          pendingChecks ? 'Body check waiting to upload' :
          state.lastSync ? 'Synced ' + prettyDate(localIso(new Date(state.lastSync))) + ' ' + localIso(new Date(state.lastSync)).slice(11) : 'Not synced yet') +
      (state.message ? '<div class="small muted" style="margin-top:6px">' + esc(state.message) + '</div>' : '') + '</div>' +
      '<div class="row-buttons"><button data-action="refresh">Sync now</button></div></div>';
    return out;
  }

  function renderWorkout() {
    var c = state.current;
    var out = '<div class="topbar"><h2>' + esc(c.title) + '</h2><span class="clock" id="clock">' +
      fmtClock((Date.now() - c.startMs) / 1000) + '</span><div class="grow"></div>' +
      '<button class="ghost danger" data-action="discard">Discard</button>' +
      '<button data-action="home">Home</button>' +
      '<button class="primary" data-action="finish">Finish</button></div><div class="wrap">';
    c.exercises.forEach(function (e, ei) {
      var doneCount = e.sets.filter(function (s) { return s.done; }).length;
      out += '<div class="ex' + (doneCount && doneCount === e.sets.length ? ' done' : '') + '">' +
        '<div class="ex-head"><h3>' + esc(e.name) + '</h3><span class="count">' + doneCount + '/' + e.sets.length + '</span></div>' +
        '<div class="last">' + (e.last ? 'Last (' + prettyDate(e.last.date) + '): ' + esc(setText(e.last.sets)) + (e.per_hand ? ' lbs each hand' : '') : 'No history yet') + '</div>';
      e.sets.forEach(function (s, si) {
        out += '<div class="set' + (s.done ? ' complete' : '') + '"><div class="num">' + (si + 1) + '</div>';
        if (e.bodyweight) {
          out += '<div class="bw">Bodyweight</div>';
        } else {
          out += '<div class="stepper"><button data-action="step" data-f="weight_lbs" data-d="-1" data-e="' + ei + '" data-s="' + si + '">−</button>' +
            '<input type="number" step="any" inputmode="decimal" data-f="weight_lbs" data-e="' + ei + '" data-s="' + si + '" value="' + esc(fmtNum(s.weight_lbs)) + '">' +
            '<button data-action="step" data-f="weight_lbs" data-d="1" data-e="' + ei + '" data-s="' + si + '">+</button>' +
            '<span class="unit">' + (e.per_hand ? 'lbs<br>each' : 'lbs') + '</span></div>';
        }
        out += '<div class="stepper"><button data-action="step" data-f="reps" data-d="-1" data-e="' + ei + '" data-s="' + si + '">−</button>' +
          '<input type="number" inputmode="numeric" pattern="[0-9]*" data-f="reps" data-e="' + ei + '" data-s="' + si + '" value="' + esc(s.reps) + '">' +
          '<button data-action="step" data-f="reps" data-d="1" data-e="' + ei + '" data-s="' + si + '">+</button>' +
          '<span class="unit">reps</span></div>' +
          '<button class="check" data-action="toggle" data-e="' + ei + '" data-s="' + si + '">✓</button></div>';
      });
      out += '<div class="ex-foot"><button data-action="add-set" data-e="' + ei + '">+ Set</button>' +
        (e.sets.length > 1 ? '<button class="ghost" data-action="remove-set" data-e="' + ei + '">− Set</button>' : '') + '</div></div>';
    });
    out += '<button class="primary" style="width:100%;padding:18px" data-action="finish">Finish workout</button></div>';
    return out;
  }

  function renderDone() {
    var w = state.lastDone;
    if (!w) { state.screen = 'home'; return renderHome(); }
    var sets = 0, volume = 0, prs = [];
    w.exercises.forEach(function (e) {
      sets += e.sets.length;
      e.sets.forEach(function (s) { volume += (s.weight_lbs || 0) * (s.reps || 0) * (e.per_hand ? 2 : 1); });
    });
    var queued = state.outbox.some(function (o) { return o.id === w.id; });
    return '<div class="wrap">' + header('Workout saved') +
      '<h2>' + esc(w.title) + ' · ' + prettyDate(w.date) + '</h2>' +
      '<div class="stats"><div class="stat"><div class="v">' + w.duration_min + '</div><div class="k">minutes</div></div>' +
      '<div class="stat"><div class="v">' + sets + '</div><div class="k">sets</div></div>' +
      '<div class="stat"><div class="v">' + Math.round(volume).toLocaleString() + '</div><div class="k">lbs moved</div></div></div>' +
      '<div class="status"><span class="dot' + (queued ? ' warn' : '') + '"></span>' +
      (queued ? 'Saved on this iPad. It will upload to GitHub next time you’re online.' : 'Uploaded to GitHub.') +
      (state.message && queued ? '<div class="small muted" style="margin-top:6px">' + esc(state.message) + '</div>' : '') + '</div>' +
      '<div class="row-buttons"><button class="primary" data-action="home">Done</button>' +
      '<button data-action="email">Email a copy</button>' +
      (queued ? '<button data-action="retry">Retry upload</button>' : '') + '</div></div>';
  }

  function render() {
    var html;
    if (!state.config || !state.config.token || state.screen === 'setup') html = renderSetup();
    else if (state.screen === 'workout' && state.current) html = renderWorkout();
    else if (state.screen === 'done') html = renderDone();
    else if (state.screen === 'progress') html = renderProgress();
    else html = renderHome();
    app.innerHTML = html;
    var pr = document.getElementById('progress-root');
    if (pr) window.LionProgress.render(pr, state.summary, state.runs, state.paddles, state.model, state.modelFit, state.suggestions, state.forecast, state.body, state.wellness, state.checks);
  }

  /* ---------- events ---------- */
  function setAt(el) { return state.current.exercises[+el.getAttribute('data-e')].sets[+el.getAttribute('data-s')]; }

  document.addEventListener('click', function (ev) {
    unlockAudio();
    var el = ev.target;
    while (el && el !== document && !el.getAttribute('data-action')) el = el.parentNode;
    if (!el || el === document) return;
    var action = el.getAttribute('data-action');
    var c = state.current;

    if (action === 'start') {
      var name = el.getAttribute('data-name');
      if (c && !window.confirm('You have a ' + c.title + ' workout in progress. Start ' + name + ' instead and discard it?')) return;
      startWorkout(name);
    } else if (action === 'day') {
      state.selDay = el.getAttribute('data-d'); render();
    } else if (action === 'week') {
      state.weekOffset = Math.max(-8, Math.min(1, state.weekOffset + (+el.getAttribute('data-d'))));
      state.selDay = null; render();
    } else if (action === 'chk-good') {
      saveCheck([]);
    } else if (action === 'chk-edit') {
      var cur = state.checks[dayIso(new Date())];
      state.checkDraft = cur ? cur.areas.map(function (x) { return { area: x.area, level: x.level }; }) : [];
      render();
    } else if (action === 'chk-cancel') {
      state.checkDraft = null; render();
    } else if (action === 'chk-area') {
      var a = el.getAttribute('data-a'), dr = state.checkDraft;
      if (a === 'Other\u2026') {
        a = (window.prompt('What\'s bothering you? (e.g. wrist, foot, stomach)') || '').trim().slice(0, 30);
        if (!a) return;
        a = a.charAt(0).toUpperCase() + a.slice(1);
      }
      var at = -1;
      dr.forEach(function (x, i) { if (x.area.toLowerCase() === a.toLowerCase()) at = i; });
      if (at >= 0 && el.getAttribute('data-a') !== 'Other\u2026') dr.splice(at, 1);
      else if (at < 0) dr.push({ area: a, level: null });
      render();
    } else if (action === 'chk-level') {
      var chkName = el.getAttribute('data-a');
      state.checkDraft.forEach(function (x) { if (x.area === chkName) x.level = +el.getAttribute('data-l'); });
      render();
    } else if (action === 'chk-save') {
      if (state.checkDraft.some(function (x) { return !x.level; })) { window.alert('Pick a number from 1 to 10 for each area.'); return; }
      saveCheck(state.checkDraft);
    } else if (action === 'resume') {
      state.screen = 'workout'; render();
    } else if (action === 'tab-progress') {
      state.screen = 'progress'; setHash('progress'); render(); window.scrollTo(0, 0);
    } else if (action === 'tab-train') {
      state.screen = state.current ? 'workout' : 'home'; setHash(''); render(); window.scrollTo(0, 0);
    } else if (action === 'home') {
      state.screen = 'home'; state.message = ''; render();
    } else if (action === 'settings') {
      state.screen = 'setup'; state.message = ''; render();
    } else if (action === 'refresh' || action === 'retry') {
      refreshData();
    } else if (action === 'save-config') {
      saveConfig();
    } else if (action === 'step') {
      var s = setAt(el), f = el.getAttribute('data-f'), d = +el.getAttribute('data-d');
      var cur = num(s[f]);
      if (f === 'reps') s.reps = Math.max(0, (cur || 0) + d);
      else s.weight_lbs = Math.max(0, (cur || 0) + d * weightStep(cur));
      persistCurrent(); render();
    } else if (action === 'toggle') {
      var st = setAt(el);
      st.done = !st.done;
      persistCurrent(); render();
      if (st.done) startRest(); else stopRest();
    } else if (action === 'add-set') {
      var ex = c.exercises[+el.getAttribute('data-e')];
      var prev = ex.sets[ex.sets.length - 1];
      ex.sets.push({ weight_lbs: prev ? prev.weight_lbs : null, reps: prev ? prev.reps : ex.target_reps, done: false });
      persistCurrent(); render();
    } else if (action === 'remove-set') {
      var ex2 = c.exercises[+el.getAttribute('data-e')];
      if (ex2.sets.length > 1) ex2.sets.pop();
      persistCurrent(); render();
    } else if (action === 'finish') {
      var any = c.exercises.some(function (e) { return e.sets.some(function (x) { return x.done; }); });
      if (!any) { window.alert('Tick off at least one set before finishing.'); return; }
      if (window.confirm('Finish and save this workout? Unchecked sets are not saved.')) finishWorkout();
    } else if (action === 'discard') {
      if (window.confirm('Discard this workout? Nothing will be saved.')) {
        state.current = null; persistCurrent(); stopRest(); state.screen = 'home'; render();
      }
    } else if (action === 'rest-add') {
      if (state.restEnd) { state.restEnd += (+el.getAttribute('data-sec')) * 1000; state.beeped = false; tick(); }
    } else if (action === 'rest-skip') {
      stopRest();
    } else if (action === 'reload') {
      reloadApp();
    } else if (action === 'email') {
      emailCopy();
    }
  });

  document.addEventListener('change', function (ev) {
    var t = ev.target;
    if (!state.current || !t.getAttribute || t.getAttribute('data-f') === null) return;
    setAt(t)[t.getAttribute('data-f')] = num(t.value);
    persistCurrent();
  });

  window.addEventListener('online', function () { flushOutbox().then(render); });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && state.outbox.length) flushOutbox().then(render);
  });

  async function saveConfig() {
    var cfg = {
      token: document.getElementById('f-token').value.trim(),
      owner: document.getElementById('f-owner').value.trim(),
      repo: document.getElementById('f-repo').value.trim(),
      branch: 'main',
      rest: parseInt(document.getElementById('f-rest').value, 10) || 90
    };
    if (!cfg.token) { state.message = 'Paste your token first.'; state.messageGood = false; render(); return; }
    var prev = state.config;
    state.config = cfg;
    try {
      var r = await ghJson('app/routines.json');
      if (!r) throw new Error('Connected, but app/routines.json was not found in ' + cfg.owner + '/' + cfg.repo + '.');
      save(KEYS.config, cfg);
      state.messageGood = true; state.message = '';
      state.screen = 'home';
      refreshData();
    } catch (e) {
      state.config = prev;
      state.messageGood = false;
      state.message = e.status === 401 ? 'GitHub rejected that token.' : e.message;
      state.screen = 'setup';
      render();
    }
  }

  // Drop the offline copy of the app files and load fresh ones. localStorage (token, workouts) is untouched.
  function reloadApp() {
    var go = function () { window.location.reload(true); };
    if (window.caches && caches.keys) {
      caches.keys().then(function (keys) { return Promise.all(keys.map(function (k) { return caches.delete(k); })); }).then(go, go);
    } else go();
  }

  function emailCopy() {
    var w = state.lastDone;
    if (!w) return;
    var lines = [w.title + ' workout, ' + w.date + ' (' + w.duration_min + ' min)', ''];
    w.exercises.forEach(function (e) { lines.push(e.name + ': ' + setText(e.sets) + (e.per_hand ? ' (lbs each hand)' : '')); });
    lines.push('', '--- data ---', JSON.stringify(w));
    window.location.href = 'mailto:?subject=' + encodeURIComponent('Lionstone ' + w.title + ' ' + w.date) +
      '&body=' + encodeURIComponent(lines.join('\n'));
  }

  function setHash(h) {
    try { history.replaceState(null, '', h ? '#' + h : location.pathname + location.search); } catch (e) { location.hash = h; }
  }

  /* ---------- boot ---------- */
  // #progress (or a phone-sized screen) opens the Progress view; a workout in progress wins on the iPad
  var wantsProgress = location.hash === '#progress' || (window.innerWidth < 700 && location.hash !== '#train');
  if (state.current && !wantsProgress) state.screen = 'workout';
  else if (wantsProgress) state.screen = 'progress';
  render();
  if (state.config && state.config.token) refreshData();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(function () { /* offline cache is a bonus */ });
  }

  window.__lionstone = state; // handy for debugging
})();
