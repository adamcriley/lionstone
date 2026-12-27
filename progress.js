/* Lionstone progress view: history, trends and charts from summary/lifts.csv.
 * Plain SVG, no chart library, ES2017 so it also runs on the gym iPad.
 * One series per chart (gold on dark), so no categorical palette is needed.
 */
(function () {
  'use strict';

  var KEY_LIFTS = ['Squat (Barbell)', 'Front Squat', 'Bench Press (Barbell)', 'Romanian Deadlift (Barbell)', 'Overhead Press (Barbell)'];
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var DAY = 86400000;
  var C = { mark: '#c19a5b', grid: '#2c271c', axis: '#9b917e', surface: '#17150f', text: '#efe6d4' };

  var ui = { exercise: null, metric: 'top', open: {}, showTable: {}, runMetric: 'pace', runKind: 'run', runWhere: 'all',
    hist: 'all', histLimit: 25, paddleOpen: false, ready: 'form', race: 'half', rec: 'rhr' };
  var WALK_PACE = 15; // min/mi, same threshold as scripts/build_summary.py

  /* ---------- data ---------- */
  function parseCsv(text) {
    var rows = [], row = [], cell = '', q = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (q) {
        if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (ch === '"') q = false;
        else cell += ch;
      } else if (ch === '"') q = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else cell += ch;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    var head = rows.shift();
    return rows.filter(function (r) { return r.length === head.length; }).map(function (r) {
      var o = {};
      head.forEach(function (h, j) { o[h] = r[j]; });
      return o;
    });
  }

  function toDate(iso) { var p = iso.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function prettyDate(iso, withYear) {
    var d = toDate(iso);
    return MONTHS[d.getMonth()] + ' ' + d.getDate() + (withYear ? ', ' + d.getFullYear() : '');
  }
  function shortName(n) { return n.replace(/ \((Barbell|Dumbbell|Hyperextension)\)/, ''); }
  function fmt(n) { return Math.round(n).toLocaleString(); }
  function fmtW(n) { return String(Math.round(n * 10) / 10); }
  function compact(n) { return n >= 10000 ? Math.round(n / 1000) + 'K' : fmt(n); }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function e1rm(w, r) { return r > 0 ? w * (1 + r / 30) : 0; }
  function fmtPace(p) {
    if (!p) return '\u2014';
    var m = Math.floor(p), sec = Math.round((p - m) * 60);
    if (sec === 60) { m++; sec = 0; }
    return m + ':' + (sec < 10 ? '0' : '') + sec;
  }
  function fmtMin(m) { m = Math.round(m); return m >= 60 ? Math.floor(m / 60) + 'h ' + (m % 60) + 'm' : m + ' min'; }
  function mondayOf(iso) { var d = toDate(iso); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - (d.getDay() + 6) % 7).getTime(); }
  function isoOf(t) { var d = new Date(t); return d.getFullYear() + '-' + (d.getMonth() < 9 ? '0' : '') + (d.getMonth() + 1) + '-' + (d.getDate() < 10 ? '0' : '') + d.getDate(); }
  function todayIso() { var n = new Date(); return n.getFullYear() + '-' + (n.getMonth() < 9 ? '0' : '') + (n.getMonth() + 1) + '-' + (n.getDate() < 10 ? '0' : '') + n.getDate(); }
  function numOr(v) { return v === '' || v === undefined ? null : parseFloat(v); }
  function parseRuns(rows) {
    return rows.map(function (x) {
      var pace = numOr(x.pace_min_per_mi);
      return { kind: x.kind || (pace !== null && pace >= WALK_PACE ? 'walk' : 'run'), date: x.date, start: x.start, type: x.type, name: x.name, mi: numOr(x.distance_mi) || 0, moving: numOr(x.moving_min) || 0,
        pace: numOr(x.pace_min_per_mi), hr: numOr(x.avg_hr), maxHr: numOr(x.max_hr), cad: numOr(x.cadence_spm),
        elev: numOr(x.elev_gain_ft), load: numOr(x.training_load), te: numOr(x.aerobic_te), label: x.te_label,
        zones: [x.z1_min, x.z2_min, x.z3_min, x.z4_min, x.z5_min].map(function (z) { return numOr(z) || 0; }) };
    }).sort(function (a, b) { return a.start < b.start ? -1 : 1; });
  }
  function parsePaddles(rows) {
    return rows.map(function (x) {
      return { date: x.date, start: x.start, type: x.type, name: x.name, mi: numOr(x.distance_mi) || 0, minutes: numOr(x.duration_min) || 0,
        mph: numOr(x.speed_mph), hr: numOr(x.avg_hr), maxHr: numOr(x.max_hr), load: numOr(x.training_load), te: numOr(x.aerobic_te),
        cal: numOr(x.calories) };
    }).sort(function (a, b) { return a.start < b.start ? -1 : 1; });
  }
  function parseModel(rows) {
    var n = function (v) { return parseFloat(v) || 0; };
    return rows.map(function (x) {
      return { date: x.date, run: n(x.run_load), walk: n(x.walk_load), paddle: n(x.paddle_load), lift: n(x.lift_load),
        leg: n(x.leg_load), total: n(x.total_load), fitness: numOr(x.fitness), fatigue: numOr(x.fatigue), form: numOr(x.form) };
    });
  }
  function paddleLine(k) { return k.mi.toFixed(1) + ' mi \u00b7 ' + fmtMin(k.minutes) + (k.mph ? ' \u00b7 ' + k.mph.toFixed(1) + ' mph' : ''); }
  function onlyRuns(list) { return list.filter(function (r) { return r.kind === 'run'; }); }
  function runLine(r) {
    return r.mi.toFixed(1) + ' mi \u00b7 ' + fmtPace(r.pace) + '/mi' + (r.hr ? ' \u00b7 ' + r.hr + ' bpm' : '');
  }

  function buildModel(rows) {
    var sessions = {}, order = [];
    rows.forEach(function (r) {
      var key = r.date + '|' + r.workout;
      var s = sessions[key];
      if (!s) {
        s = sessions[key] = { key: key, date: r.date, title: r.workout, source: r.source, sets: 0, volume: 0, exercises: {}, exOrder: [] };
        order.push(key);
      }
      var w = r.weight_lbs === '' ? null : parseFloat(r.weight_lbs);
      var reps = r.reps === '' ? 0 : parseInt(r.reps, 10);
      var perHand = r.per_hand === 'True' || r.per_hand === 'true';
      s.sets++;
      s.volume += parseFloat(r.volume_lbs) || 0;
      if (!s.exercises[r.exercise]) { s.exercises[r.exercise] = { name: r.exercise, perHand: perHand, sets: [] }; s.exOrder.push(r.exercise); }
      s.exercises[r.exercise].sets.push({ w: w, reps: reps });
    });
    var list = order.map(function (k) { return sessions[k]; }).sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });

    var byExercise = {};
    list.forEach(function (s) {
      s.exOrder.forEach(function (name) {
        var ex = s.exercises[name];
        var bw = ex.sets.every(function (x) { return x.w === null; });
        var top = 0, best1rm = 0, reps = 0;
        ex.sets.forEach(function (x) {
          reps += x.reps;
          if (x.w !== null) { top = Math.max(top, x.w); best1rm = Math.max(best1rm, e1rm(x.w, x.reps)); }
        });
        (byExercise[name] = byExercise[name] || { name: name, bodyweight: bw, perHand: ex.perHand, points: [] }).points.push({
          date: s.date, top: top, e1rm: best1rm, reps: reps, sets: ex.sets
        });
      });
    });
    return { sessions: list, byExercise: byExercise };
  }

  /* ---------- chart helpers ---------- */
  // Narrow screens get a narrower viewBox so charts stay tall enough to read.
  function chartW() { return root && root.clientWidth && root.clientWidth < 560 ? 420 : 800; }
  function addDays(t, n) { var d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime(); }
  function niceTicks(max, count) {
    if (max <= 0) return [0, 1];
    var raw = max / count, mag = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10));
    var step = [1, 2, 2.5, 5, 10].map(function (m) { return m * mag; }).filter(function (s) { return s >= raw; })[0];
    var ticks = [];
    for (var v = 0; v <= max + step * 0.001; v += step) ticks.push(v);
    if (ticks[ticks.length - 1] < max) ticks.push(ticks[ticks.length - 1] + step);
    return ticks;
  }
  function tickRange(min, max, count) {
    var span = Math.max(max - min, 1);
    var t = niceTicks(span, count), step = t[1] - t[0];
    var lo = Math.floor(min / step) * step, out = [];
    for (var v = lo; v <= max + step * 0.999; v += step) out.push(v);
    return out;
  }

  // Column chart. points: [{label, value, tip}]
  function columnChart(points, o) {
    var W = chartW(), H = W < 600 ? 260 : (o.height || 220), L = 52, R = 12, T = 12, B = 30;
    var max = Math.max.apply(null, points.map(function (p) { return p.value; }).concat([1]));
    var ticks = niceTicks(max, 4), top = ticks[ticks.length - 1];
    var band = (W - L - R) / points.length, bw = Math.min(24, band - 2);
    var y = function (v) { return T + (H - T - B) * (1 - v / top); };
    var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="chart" role="img" aria-label="' + esc(o.aria) + '">';
    ticks.forEach(function (t) {
      s += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(t) + '" y2="' + y(t) + '" stroke="' + C.grid + '" stroke-width="1"/>' +
        '<text x="' + (L - 8) + '" y="' + (y(t) + 4) + '" text-anchor="end" class="tick">' + (o.dec && t < 10 && t % 1 ? t.toFixed(1) : compact(t)) + '</text>';
    });
    var labelEvery = Math.ceil(points.length / (W < 600 ? 4 : 8));
    points.forEach(function (p, i) {
      var cx = L + band * i + band / 2, x0 = cx - bw / 2, y0 = y(p.value), base = y(0);
      if (p.value > 0) {
        var r = Math.min(4, (base - y0) / 2, bw / 2);
        s += '<path d="M' + x0 + ' ' + base + 'V' + (y0 + r) + 'Q' + x0 + ' ' + y0 + ' ' + (x0 + r) + ' ' + y0 + 'H' + (x0 + bw - r) +
          'Q' + (x0 + bw) + ' ' + y0 + ' ' + (x0 + bw) + ' ' + (y0 + r) + 'V' + base + 'Z" fill="' + C.mark + '"/>';
      }
      if (i % labelEvery === 0) s += '<text x="' + cx + '" y="' + (H - 8) + '" text-anchor="middle" class="tick">' + esc(p.label) + '</text>';
      s += '<rect x="' + (L + band * i) + '" y="' + T + '" width="' + band + '" height="' + (H - T - B) + '" fill="transparent" class="hit" data-tip="' + esc(p.tip) + '"/>';
    });
    return s + '</svg>';
  }

  // Line chart over time. points: [{date, value, tip}]; breaks the line across long gaps.
  function lineChart(points, o) {
    var W = chartW(), H = W < 600 ? 280 : (o.height || 240), L = 52, R = 56, T = 16, B = 30;
    var xs = points.map(function (p) { return toDate(p.date).getTime(); });
    var vals = points.map(function (p) { return p.value; });
    var x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs);
    if (x1 - x0 < 14 * DAY) { x0 -= 7 * DAY; x1 += 7 * DAY; }
    var allv = vals.concat((o.raw || []).map(function (p) { return p.value; }));
    var vmin = Math.min.apply(null, allv), vmax = Math.max.apply(null, allv);
    var ticks = o.tight ? tickRange(vmin - 1, vmax + 1, 4) : tickRange(o.zero ? 0 : vmin < 0 ? vmin * 1.08 : vmin * 0.92, vmax, 4);
    var lo = ticks[0], hi = ticks[ticks.length - 1];
    var x = function (t) { return L + (W - L - R) * (t - x0) / (x1 - x0); };
    var y = function (v) {
      var f = (v - lo) / ((hi - lo) || 1);
      return T + (H - T - B) * (o.invert ? f : 1 - f);
    };
    var tf = o.fmt || compact;
    var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="chart" role="img" aria-label="' + esc(o.aria) + '">';
    ticks.forEach(function (t) {
      s += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(t) + '" y2="' + y(t) + '" stroke="' + C.grid + '" stroke-width="1"/>' +
        '<text x="' + (L - 8) + '" y="' + (y(t) + 4) + '" text-anchor="end" class="tick">' + tf(t) + '</text>';
    });
    // x labels: Monday dates for spans under ~3 months, month names otherwise
    var marks = [], maxLabels = W < 600 ? 4 : 7;
    if (x1 - x0 < 95 * DAY) {
      var d0 = new Date(x0), m0 = addDays(d0.getTime(), (8 - d0.getDay()) % 7);
      for (var t = m0; t <= x1; t = addDays(t, 7)) marks.push({ t: t, label: MONTHS[new Date(t).getMonth()] + ' ' + new Date(t).getDate() });
    } else {
      var d = new Date(x0); d = new Date(d.getFullYear(), d.getMonth() + 1, 1);
      while (d.getTime() <= x1) { marks.push({ t: d.getTime(), label: MONTHS[d.getMonth()] }); d = new Date(d.getFullYear(), d.getMonth() + 1, 1); }
    }
    var every = Math.ceil(marks.length / maxLabels);
    marks.forEach(function (mk, i) {
      if (i % every) return;
      s += '<text x="' + x(mk.t) + '" y="' + (H - 8) + '" text-anchor="middle" class="tick">' + mk.label + '</text>';
    });
    // line segments, broken where sessions are more than 35 days apart
    var path = '';
    points.forEach(function (p, i) {
      var gap = i > 0 && xs[i] - xs[i - 1] > 35 * DAY;
      path += (i === 0 || gap ? 'M' : 'L') + x(xs[i]).toFixed(1) + ' ' + y(p.value).toFixed(1);
    });
    (o.raw || []).forEach(function (p) {
      var t = toDate(p.date).getTime();
      if (t >= x0 && t <= x1 && p.value >= lo && p.value <= hi) s += '<circle cx="' + x(t).toFixed(1) + '" cy="' + y(p.value).toFixed(1) + '" r="3" fill="' + C.axis + '" opacity="0.45"/>';
    });
    s += '<path d="' + path + '" fill="none" stroke="' + C.mark + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>';
    points.forEach(function (p, i) {
      s += (o.dots === false ? '' : '<circle cx="' + x(xs[i]) + '" cy="' + y(p.value) + '" r="' + (points.length > 40 ? 4 : 5) + '" fill="' + C.mark + '" stroke="' + C.surface + '" stroke-width="2"/>') +
        '<circle cx="' + x(xs[i]) + '" cy="' + y(p.value) + '" r="' + (points.length > 40 ? 9 : 16) + '" fill="transparent" class="hit" data-tip="' + esc(p.tip) + '"/>';
    });
    var last = points[points.length - 1];
    if (o.dots === false) s += '<circle cx="' + x(xs[xs.length - 1]) + '" cy="' + y(last.value) + '" r="4" fill="' + C.mark + '" stroke="' + C.surface + '" stroke-width="2"/>';
    s += '<text x="' + (x(xs[xs.length - 1]) + 10) + '" y="' + (y(last.value) + 5) + '" class="endlabel">' + esc(o.endLabel(last.value)) + '</text>';
    return s + '</svg>';
  }

  function sparkline(vals) {
    if (vals.length < 2) return '';
    var W = 120, H = 32, min = Math.min.apply(null, vals), max = Math.max.apply(null, vals), span = (max - min) || 1;
    var pts = vals.map(function (v, i) { return [4 + (W - 8) * i / (vals.length - 1), 4 + (H - 8) * (1 - (v - min) / span)]; });
    var last = pts[pts.length - 1];
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" class="spark" aria-hidden="true"><path d="M' + pts.map(function (p) { return p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join('L') +
      '" fill="none" stroke="' + C.axis + '" stroke-width="1.5"/><circle cx="' + last[0] + '" cy="' + last[1] + '" r="3.5" fill="' + C.mark + '"/></svg>';
  }

  function setsText(sets) {
    return sets.map(function (x) { return x.w === null ? String(x.reps) : fmtW(x.w) + '×' + x.reps; }).join(', ');
  }

  /* ---------- sections ---------- */
  function tiles(m) {
    var today = toDate(todayIso()).getTime();
    var age = function (iso) { return today - toDate(iso).getTime(); };
    var win = function (list, from, to) { return list.filter(function (x) { var a = age(x.date); return a >= from * DAY && a < to * DAY; }); };
    var pct = function (now, before) { if (!before) return ''; var d = Math.round((now - before) / before * 100); return (d >= 0 ? '+' : '−') + Math.abs(d) + '% vs prior 30 days'; };
    var l30 = win(m.sessions, 0, 30), lp = win(m.sessions, 30, 60);
    var r30 = win(onlyRuns(m.runs), 0, 30), rp = win(onlyRuns(m.runs), 30, 60);
    var w30 = win(m.runs, 0, 30).filter(function (r) { return r.kind === 'walk'; });
    var vol = function (l) { return l.reduce(function (a, s) { return a + s.volume; }, 0); };
    var mi = function (l) { return l.reduce(function (a, x) { return a + x.mi; }, 0); };
    var t = [
      ['Lifts, last 30 days', l30.length, lp.length + ' the 30 days before'],
      ['Lifting volume, last 30 days', compact(vol(l30)) + ' lbs', pct(vol(l30), vol(lp))],
      ['Runs, last 30 days', r30.length, rp.length + ' the 30 days before' + (w30.length ? ' \u00b7 plus ' + w30.length + ' walk' + (w30.length === 1 ? '' : 's') : '')],
      ['Miles, last 30 days', mi(r30).toFixed(1), pct(mi(r30), mi(rp))]
    ];
    return '<div class="ptiles">' + t.map(function (x) {
      return '<div class="ptile"><div class="k">' + esc(x[0]) + '</div><div class="v">' + esc(x[1]) + '</div><div class="d">' + esc(x[2]) + '</div></div>';
    }).join('') + '</div>';
  }

  // Last 8 weeks, Monday to Sunday: what was done each day.
  function calendar(m) {
    var byDay = {};
    var add = function (iso, kind, text, tip) { (byDay[iso] = byDay[iso] || []).push({ kind: kind, text: text, tip: tip }); };
    m.sessions.forEach(function (s) { add(s.date, 'lift', s.title.slice(0, 3), s.title + ' lift · ' + s.sets + ' sets · ' + fmt(s.volume) + ' lbs'); });
    m.runs.forEach(function (r) { add(r.date, r.kind, r.mi.toFixed(1), (r.name || 'Run') + (r.kind === 'walk' ? ' (walk)' : '') + '\n' + runLine(r)); });
    (m.paddles || []).forEach(function (k) { add(k.date, 'paddle', 'Kayak', (k.name || 'Kayaking') + '\n' + paddleLine(k)); });
    var today = todayIso(), start = addDays(mondayOf(today), -7 * 7), weeks = [];
    for (var w = 0; w < 8; w++) {
      var days = [], wkMi = 0, wkLifts = 0, wkWalk = 0, wkPaddle = 0;
      for (var d = 0; d < 7; d++) {
        var t = new Date(addDays(start, w * 7 + d));
        var iso = t.getFullYear() + '-' + (t.getMonth() < 9 ? '0' : '') + (t.getMonth() + 1) + '-' + (t.getDate() < 10 ? '0' : '') + t.getDate();
        var items = byDay[iso] || [];
        items.forEach(function (it) {
          if (it.kind === 'run') wkMi += parseFloat(it.text);
          else if (it.kind === 'walk') wkWalk += parseFloat(it.text);
          else if (it.kind === 'paddle') wkPaddle++;
          else wkLifts++;
        });
        days.push({ iso: iso, d: t.getDate(), items: items, future: iso > today, today: iso === today });
      }
      weeks.push({ days: days, mi: wkMi, lifts: wkLifts, walk: wkWalk, paddle: wkPaddle });
    }
    var head = ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(function (x) { return '<div class="cal-h">' + x + '</div>'; }).join('') + '<div class="cal-h">Week</div>';
    var body = weeks.map(function (wk) {
      return wk.days.map(function (dd) {
        var tip = dd.items.map(function (it) { return it.tip; }).join('\n\n');
        return '<div class="cal-d' + (dd.today ? ' today' : '') + (dd.future ? ' future' : '') + '"' + (tip ? ' data-tip="' + esc(prettyDate(dd.iso) + '\n' + tip) + '"' : '') + '>' +
          '<div class="cal-n">' + dd.d + '</div>' + dd.items.map(function (it) {
            return '<div class="cal-' + it.kind + '">' + (it.kind === 'run' ? esc(it.text) + '<span> mi</span>' :
              it.kind === 'walk' ? esc(it.text) + '<span> walk</span>' : esc(it.text)) + '</div>';
          }).join('') + '</div>';
      }).join('') + '<div class="cal-w"><div>' + wk.mi.toFixed(1) + ' mi</div><div class="muted">' + wk.lifts + ' lift' + (wk.lifts === 1 ? '' : 's') + '</div>' +
        (wk.walk ? '<div class="muted">' + wk.walk.toFixed(1) + ' walked</div>' : '') +
        (wk.paddle ? '<div class="muted">' + wk.paddle + ' kayak</div>' : '') + '</div>';
    }).join('');
    return '<section class="psec"><h3>Training calendar</h3><div class="psub">Last 8 weeks. Gold labels are lifts; bold numbers are miles run; gray numbers are walks.</div>' +
      '<div class="cal">' + head + body + '</div></section>';
  }

  function weekly(m) {
    if (!m.sessions.length && !m.runs.length) return '';
    var firsts = [];
    if (m.sessions.length) firsts.push(m.sessions[0].date);
    if (m.runs.length) firsts.push(m.runs[0].date);
    var start = mondayOf(firsts.sort()[0]), end = mondayOf(todayIso());
    var weeks = [];
    for (var w = start; w <= end + DAY; w = addDays(w, 7)) weeks.push({ t: w, volume: 0, n: 0, mi: 0, runs: 0, walkMi: 0, walks: 0 });
    weeks = weeks.slice(chartW() < 600 ? -16 : -30);
    var find = function (iso) { var t = mondayOf(iso); return weeks.filter(function (wk) { return Math.abs(wk.t - t) < DAY; })[0]; };
    m.sessions.forEach(function (s) { var wk = find(s.date); if (wk) { wk.volume += s.volume; wk.n++; } });
    m.runs.forEach(function (r) {
      var wk = find(r.date);
      if (!wk) return;
      if (r.kind === 'walk') { wk.walkMi += r.mi; wk.walks++; } else { wk.mi += r.mi; wk.runs++; }
    });
    var label = function (wk) { var d = new Date(wk.t); return MONTHS[d.getMonth()] + ' ' + d.getDate(); };
    var miles = weeks.map(function (wk) { return { label: label(wk), value: wk.mi, tip: 'Week of ' + label(wk) + '\n' + wk.runs + ' run' + (wk.runs === 1 ? '' : 's') + '\n' + wk.mi.toFixed(1) + ' miles' +
      (wk.walks ? '\nplus ' + wk.walkMi.toFixed(1) + ' mi walked' : '') }; });
    var vol = weeks.map(function (wk) { return { label: label(wk), value: wk.volume, tip: 'Week of ' + label(wk) + '\n' + wk.n + ' lift' + (wk.n === 1 ? '' : 's') + '\n' + fmt(wk.volume) + ' lbs' }; });
    var table = '<table class="ptable"><tr><th>Week of</th><th>Runs</th><th>Miles run</th><th>Miles walked</th><th>Lifts</th><th>Volume (lbs)</th></tr>' +
      weeks.slice().reverse().map(function (wk) {
        return '<tr><td>' + label(wk) + '</td><td>' + wk.runs + '</td><td>' + wk.mi.toFixed(1) + '</td><td>' + wk.walkMi.toFixed(1) + '</td><td>' + wk.n + '</td><td>' + fmt(wk.volume) + '</td></tr>';
      }).join('') + '</table>';
    return section('weekly', 'Weekly training', 'Last ' + weeks.length + ' weeks, same weeks in both charts',
      '<div class="pchart-label">Miles run (walks not included)</div>' + columnChart(miles, { aria: 'Weekly miles run', dec: true }) +
      '<div class="pchart-label">Lifting volume (lbs)</div>' + columnChart(vol, { aria: 'Weekly lifting volume' }), table);
  }

  // Training load & readiness, from summary/model_daily.csv (built by scripts/build_model.py).
  function readiness(m) {
    var days = m.daily || [];
    if (days.length < 14) return '';
    var fit = m.fit || {}, tau = fit.adopted || { tau1: 42, tau2: 7 };
    var byWeek = {}, order = [];
    days.forEach(function (d) {
      var k = mondayOf(d.date), w = byWeek[k];
      if (!w) { w = byWeek[k] = { t: k, run: 0, walk: 0, paddle: 0, lift: 0, leg: 0, total: 0, end: d }; order.push(k); }
      w.run += d.run; w.walk += d.walk; w.paddle += d.paddle; w.lift += d.lift; w.leg += d.leg; w.total += d.total; w.end = d;
    });
    var weeks = order.map(function (k) { return byWeek[k]; }).slice(chartW() < 600 ? -16 : -30);
    var label = function (w) { var d = new Date(w.t); return MONTHS[d.getMonth()] + ' ' + d.getDate(); };
    var parts = function (w) {
      return [['Runs', w.run], ['Walks', w.walk], ['Kayak', w.paddle], ['Lifts', w.lift]].filter(function (p) { return p[1] > 0; })
        .map(function (p) { return p[0] + ' ' + fmt(p[1]); }).join('\n');
    };
    var cols = weeks.map(function (w) {
      return { label: label(w), value: w.total, tip: 'Week of ' + label(w) + '\nTotal load ' + fmt(w.total) + (w.total ? '\n' + parts(w) : '') };
    });
    var M = ui.ready;
    var subs = {
      fitness: 'Fitness: your average daily load over about ' + tau.tau1 + ' days. Builds slowly, fades slowly.',
      fatigue: 'Fatigue: your average daily load over about ' + tau.tau2 + ' days. Jumps after hard days, clears in about a week.',
      form: 'Form = fitness \u2212 fatigue. Above 0: fresher than usual. Well below 0: carrying fatigue.'
    };
    var seg = '<div class="pcontrols"><div class="seg">' + [['form', 'Form'], ['fitness', 'Fitness'], ['fatigue', 'Fatigue']].map(function (o) {
      return '<button data-pa="ready" data-v="' + o[0] + '" class="' + (M === o[0] ? 'on' : '') + '">' + o[1] + '</button>';
    }).join('') + '</div></div>';
    var pts = days.filter(function (d) { return d.fitness !== null; }).map(function (d) {
      return { date: d.date, value: d[M], tip: prettyDate(d.date, true) + '\nFitness ' + fmt(d.fitness) + ' \u00b7 Fatigue ' + fmt(d.fatigue) +
        ' \u00b7 Form ' + fmt(d.form) + (d.total ? '\nLoad that day ' + fmt(d.total) : '\nRest day') };
    });
    var note = fit.verdict || fit.note || '';
    var legNote = fit.interference && fit.interference.verdict ? 'Leg days and next-day runs: ' + fit.interference.verdict : '';
    var table = '<table class="ptable"><tr><th>Week of</th><th>Runs</th><th>Walks</th><th>Kayak</th><th>Lifts</th><th>Legs (lifts)</th><th>Total</th><th>Fitness</th><th>Fatigue</th><th>Form</th></tr>' +
      weeks.slice().reverse().map(function (w) {
        return '<tr><td>' + label(w) + '</td><td>' + fmt(w.run) + '</td><td>' + fmt(w.walk) + '</td><td>' + fmt(w.paddle) + '</td><td>' + fmt(w.lift) +
          '</td><td>' + fmt(w.leg) + '</td><td>' + fmt(w.total) + '</td><td>' + [w.end.fitness, w.end.fatigue, w.end.form].map(function (v) { return v === null ? '\u2014' : fmt(v); }).join('</td><td>') + '</td></tr>';
      }).join('') + '</table>';
    return section('ready', 'Training load & readiness', 'Runs, walks, kayaking and lifts on one scale (Garmin training load). A typical lift counts like an easy 30-minute run.',
      '<div class="pchart-label">Weekly total load</div>' + columnChart(cols, { aria: 'Weekly total training load' }) +
      '<div class="pchart-label">' + esc(subs[M]) + '</div>' + seg +
      (pts.length < 2 ? '<p class="muted small">Fitness needs about six weeks of history before it means anything.</p>' :
        lineChart(pts, { aria: subs[M], dots: false, zero: M !== 'form', endLabel: function (v) { return fmt(v); } })) +
      (note ? '<p class="muted small">' + esc(note) + '</p>' : '') +
      (legNote ? '<p class="muted small">' + esc(legNote) + '</p>' : ''), table);
  }

  // Coming up: the next 7 days of suggestions from summary/suggestions.json (built by scripts/suggest.py).
  function runSpec(d) {
    return d.distance_mi.toFixed(1) + ' mi \u00b7 ' + d.pace_text + ' /mi \u00b7 ' + d.speed_text + ' mph at ' + d.incline_pct + '%';
  }
  function comingUp(m) {
    var s = m.sug;
    if (!s || !s.days) return '';
    var today = todayIso(), end = isoOf(addDays(toDate(today).getTime(), 6));
    var days = s.days.filter(function (d) { return d.date >= today && d.date <= end; });
    if (!days.length) return '';
    var lastWhy = '';
    var rows = days.map(function (d) {
      var when = '<span class="sug-date">' + (d.date === today ? 'Today' : d.weekday + ' ' + prettyDate(d.date)) + '</span>';
      var tag = d.optional ? '<span class="sug-tag">optional</span>' : '';
      if (d.kind === 'lift') {
        return '<div class="sug sug-lift">' + when + '<div><span class="kind lift"></span>' + esc(d.routine) + ' lift' + tag +
          (d.fuel ? '<div class="sug-fuel">' + esc(d.fuel) + '</div>' : '') + '</div></div>';
      }
      var wp = d.workout_pace ? ' (' + d.workout_pace.pace_text + ' /mi \u00b7 ' + d.workout_pace.speed_text + ' mph)' : '';
      return '<div class="sug">' + when + '<div><div class="sug-title"><span class="kind run"></span>' + esc(d.title) + tag + '</div>' +
        '<div class="sug-main">' + esc(runSpec(d)) + '</div>' +
        '<div class="sug-sub">~' + fmtMin(d.est_min) + (d.workout ? ' \u00b7 ' + esc(d.workout + wp) : '') + '</div>' +
        (d.why && d.why !== lastWhy ? '<div class="sug-why">' + esc(lastWhy = d.why) + '</div>' : '') +
        (d.fuel ? '<div class="sug-fuel">' + esc(d.fuel) + '</div>' : '') + '</div></div>';
    }).join('');
    var stale = s.generated < isoOf(addDays(toDate(today).getTime(), -2)) ? ' Built ' + prettyDate(s.generated) + '; sync to refresh.' : '';
    var ep = s.easy_pace ? 'Easy pace ' + s.easy_pace.pace_text + ' /mi (' + s.easy_pace.speed_text + ' mph), from the ' + s.easy_pace.source + '.' : '';
    return '<section class="psec"><h3>Coming up</h3><div class="psub">' + esc(ep + stale) + '</div>' + rows +
      (s.safety_note ? '<p class="muted small" style="margin-top:10px">' + esc(s.safety_note) + '</p>' : '') + '</section>';
  }

  // Race forecasts from summary/forecast.csv (built by scripts/forecast.py), one row per day.
  function hmmss(min) {
    var s = Math.round(min * 60), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, sec = s % 60;
    return h + ':' + (m < 10 ? '0' : '') + m + ':' + (sec < 10 ? '0' : '') + sec;
  }
  function hmm(min) { var m = Math.round(min); return Math.floor(m / 60) + ':' + (m % 60 < 10 ? '0' : '') + (m % 60); }
  function forecasts(m) {
    var rows = m.forecast || [];
    if (!rows.length) return '';
    var last = rows[rows.length - 1], today = toDate(todayIso()).getTime();
    var races = [['half', 'Half marathon', '2027-06-26'], ['full', 'Marathon', '2027-10-17']];
    var cards = races.map(function (r) {
      var k = r[0], weeks = Math.max(0, Math.round((toDate(r[2]).getTime() - today) / (7 * DAY)));
      var actual = numOr(last[k + '_actual_min']);
      return '<div class="ptile"><div class="k">' + r[1] + ' \u00b7 ' + prettyDate(r[2], true) + (actual ? '' : ' \u00b7 ' + weeks + ' weeks') + '</div>' +
        '<div class="v">' + hmm(+last[k + '_min']) + '</div>' +
        '<div class="d">Range ' + hmm(+last[k + '_low_min']) + '\u2013' + hmm(+last[k + '_high_min']) +
        ' \u00b7 plain Riegel ' + hmm(+last[k + '_baseline_min']) + '</div>' +
        (actual ? '<div class="d">Actual ' + hmm(actual) + ' (' + (actual > +last[k + '_min'] ? '+' : '\u2212') + hmm(Math.abs(actual - last[k + '_min'])) + ' vs forecast)</div>' : '') +
        '</div>';
    }).join('');
    var ef = +last.ef_change_pct;
    var basis = 'Based on ' + last.anchor_name + ' (' + prettyDate(last.anchor_date, true) + ', ' + hmmss(+last.anchor_min) + '). Running efficiency ' + (ef >= 0 ? '+' : '\u2212') + Math.abs(ef).toFixed(1) +
      '% since then. Longest run in the last 16 weeks: ' + (+last.longest_mi).toFixed(1) + ' mi' +
      (+last.full_exponent > 1.07 ? ', so the marathon forecast is slowed down for missing long runs; that shrinks as your long runs get longer.' : '.') +
      ' The middle number is what today\'s fitness says; the fast end assumes training goes to plan.';
    var R = ui.race;
    var seg = '<div class="pcontrols"><div class="seg">' + races.map(function (r) {
      return '<button data-pa="race" data-v="' + r[0] + '" class="' + (R === r[0] ? 'on' : '') + '">' + r[1] + '</button>';
    }).join('') + '</div></div>';
    var pts = rows.map(function (x) {
      return { date: x.date, value: +x[R + '_min'], tip: prettyDate(x.date, true) + '\nForecast ' + hmm(+x[R + '_min']) + ' (' + hmm(+x[R + '_low_min']) + '\u2013' + hmm(+x[R + '_high_min']) + ')' };
    });
    var chart = pts.length < 2 ? '<p class="muted small">The forecast history starts today and adds a point each day.</p>' :
      lineChart(pts, { aria: 'Forecast history', fmt: hmm, dots: pts.length <= 40, endLabel: hmm });
    var table = '<table class="ptable"><tr><th>Date</th><th>Half</th><th>Half range</th><th>Marathon</th><th>Marathon range</th><th>Efficiency</th><th>Longest run</th></tr>' +
      rows.slice().reverse().map(function (x) {
        return '<tr><td>' + prettyDate(x.date, true) + '</td><td>' + hmm(+x.half_min) + '</td><td>' + hmm(+x.half_low_min) + '\u2013' + hmm(+x.half_high_min) +
          '</td><td>' + hmm(+x.full_min) + '</td><td>' + hmm(+x.full_low_min) + '\u2013' + hmm(+x.full_high_min) + '</td><td>' + (+x.ef_change_pct).toFixed(1) +
          '%</td><td>' + (+x.longest_mi).toFixed(1) + ' mi</td></tr>';
      }).join('') + '</table>';
    return section('forecast', 'Race forecasts', 'Finish-time forecasts with honest ranges. They tighten as race day nears and as you log long runs.',
      '<div class="ptiles">' + cards + '</div><p class="muted small">' + esc(basis) + '</p>' +
      '<div class="pchart-label">How the forecast has moved</div>' + seg + chart, table);
  }

  // Body & fuel from summary/body_daily.csv (built by scripts/body.py from the Lose It! Shortcut).
  function bodyFuel(m) {
    var rows = (m.body || []).map(function (x) {
      return { date: x.date, w: numOr(x.weight_lbs), trend: numOr(x.trend_weight_lbs), kcal: numOr(x.kcal_in), protein: numOr(x.protein_g),
        carbs: numOr(x.carbs_g), garmin: numOr(x.garmin_kcal), maint: numOr(x.est_maintenance_kcal), lo: numOr(x.maintenance_low_kcal),
        hi: numOr(x.maintenance_high_kcal), days: numOr(x.maintenance_days), target: numOr(x.protein_target_g), waist: numOr(x.waist_in) };
    });
    if (!rows.length) {
      return '<section class="psec pcollapsed"><h3>Body &amp; fuel</h3><div class="psub" style="margin-bottom:0">No Lose It! data yet. ' +
        'Once the iPhone Shortcut is set up, trend weight, calories and estimated maintenance show here.</div></section>';
    }
    var lastOf = function (k) { for (var i = rows.length - 1; i >= 0; i--) if (rows[i][k] !== null) return rows[i]; return null; };
    var avg7 = function (k) {
      var v = rows.slice(-7).map(function (r) { return r[k]; }).filter(function (x) { return x !== null; });
      return v.length ? v.reduce(function (a, x) { return a + x; }, 0) / v.length : null;
    };
    var lt = lastOf('trend'), lm = lastOf('maint'), lp = lastOf('target');
    var wkAgo = rows.length > 7 ? rows[rows.length - 8].trend : null;
    var chg = lt && wkAgo !== null ? lt.trend - wkAgo : null;
    var kc = avg7('kcal'), pr = avg7('protein'), gm = avg7('garmin');
    var waists = rows.filter(function (r) { return r.waist !== null; }), lw = waists.length ? waists[waists.length - 1] : null;
    var firstW = waists.length > 1 ? waists[0] : null;
    var t = [
      ['Trend weight', lt ? lt.trend.toFixed(1) + ' lb' : '\u2014', chg !== null ? (chg >= 0 ? '+' : '\u2212') + Math.abs(chg).toFixed(1) + ' lb over 7 days' : ''],
      ['Est. maintenance', lm ? fmt(lm.maint) + ' kcal' : '\u2014', lm ? fmt(lm.lo) + '\u2013' + fmt(lm.hi) + ', from ' + lm.days + ' logged days' : 'Needs ~3 weeks of logging'],
      ['Calories, 7-day average', kc !== null ? fmt(kc) : '\u2014', gm !== null ? 'Garmin estimate ' + fmt(gm) + ' burned' : (lm && kc !== null ? (kc >= lm.maint ? '+' : '\u2212') + fmt(Math.abs(kc - lm.maint)) + ' kcal vs maintenance' : '')],
      ['Protein, 7-day average', pr !== null ? fmt(pr) + ' g' : '\u2014', lp ? 'target about ' + fmt(lp.target) + ' g' : ''],
      ['Waist', lw ? lw.waist.toFixed(1) + ' in' : '\u2014', lw ? (firstW ? (lw.waist >= firstW.waist ? '+' : '\u2212') + Math.abs(lw.waist - firstW.waist).toFixed(1) + ' in since ' + prettyDate(firstW.date) : 'measured ' + prettyDate(lw.date)) : 'Measure every week or two']
    ];
    var tilesHtml = '<div class="ptiles">' + t.map(function (x) {
      return '<div class="ptile"><div class="k">' + esc(x[0]) + '</div><div class="v">' + esc(x[1]) + '</div><div class="d">' + esc(x[2]) + '</div></div>';
    }).join('') + '</div>';
    var trendPts = rows.filter(function (r) { return r.trend !== null; }).map(function (r) {
      return { date: r.date, value: r.trend, tip: prettyDate(r.date, true) + '\nTrend ' + r.trend.toFixed(1) + ' lb' + (r.w !== null ? '\nWeigh-in ' + r.w.toFixed(1) + ' lb' : '') };
    });
    var raw = rows.filter(function (r) { return r.w !== null; }).map(function (r) { return { date: r.date, value: r.w }; });
    var weightChart = trendPts.length < 2 ? '<p class="muted small">The trend line starts after a couple of weigh-ins.</p>' :
      lineChart(trendPts, { aria: 'Trend weight', dots: false, raw: raw, tight: true, fmt: function (v) { return v.toFixed(0); }, endLabel: function (v) { return v.toFixed(1); } });
    var byWeek = {}, order = [];
    rows.forEach(function (r) {
      var k = mondayOf(r.date), w = byWeek[k];
      if (!w) { w = byWeek[k] = { t: k, kcal: [], protein: [], maint: null }; order.push(k); }
      if (r.kcal !== null) w.kcal.push(r.kcal);
      if (r.protein !== null) w.protein.push(r.protein);
      if (r.maint !== null) w.maint = r.maint;
    });
    var mean = function (a) { return a.length ? a.reduce(function (s, x) { return s + x; }, 0) / a.length : 0; };
    var weeks = order.map(function (k) { return byWeek[k]; }).slice(-16);
    var label = function (w) { var d = new Date(w.t); return MONTHS[d.getMonth()] + ' ' + d.getDate(); };
    var cols = weeks.map(function (w) {
      return { label: label(w), value: mean(w.kcal), tip: 'Week of ' + label(w) + '\nAverage ' + fmt(mean(w.kcal)) + ' kcal (' + w.kcal.length + ' days logged)' +
        (w.maint ? '\nEst. maintenance ' + fmt(w.maint) : '') };
    });
    var notes = ((m.sug && m.sug.body_notes) || []).map(function (n) { return '<p class="muted small">' + esc(n) + '</p>'; }).join('');
    var table = '<table class="ptable"><tr><th>Week of</th><th>Days logged</th><th>Avg kcal</th><th>Est. maintenance</th><th>Avg protein</th></tr>' +
      weeks.slice().reverse().map(function (w) {
        return '<tr><td>' + label(w) + '</td><td>' + w.kcal.length + '</td><td>' + (w.kcal.length ? fmt(mean(w.kcal)) : '\u2014') + '</td><td>' +
          (w.maint ? fmt(w.maint) : '\u2014') + '</td><td>' + (w.protein.length ? fmt(mean(w.protein)) + ' g' : '\u2014') + '</td></tr>';
      }).join('') + '</table>';
    return section('body', 'Body & fuel', 'From Lose It! via Apple Health. Trend weight smooths out day-to-day water swings; gray dots are the daily weigh-ins.',
      tilesHtml + notes + '<div class="pchart-label">Trend weight (lb)</div>' + weightChart +
      '<div class="pchart-label">Average daily calories by week</div>' + columnChart(cols, { aria: 'Average daily calories by week' }) +
      '<p class="muted small">Maintenance is worked out from what you logged and how your trend weight moved (about 3,500 kcal per lb). Days you didn\'t log, or logged low, pull it down, so read it as a range.</p>', table);
  }

  function rollMean(vals, n, minN) {
    return vals.map(function (_, i) {
      var w = vals.slice(Math.max(0, i - n + 1), i + 1).filter(function (v) { return v !== null; });
      return w.length >= minN ? w.reduce(function (a, v) { return a + v; }, 0) / w.length : null;
    });
  }
  function recovery(m) {
    var rows = (m.wellness || []).map(function (x) {
      return { date: x.date, rhr: numOr(x.resting_hr), base: numOr(x.resting_hr_baseline), hrv: numOr(x.hrv_ms), lo: numOr(x.hrv_baseline_low),
        hi: numOr(x.hrv_baseline_high), own: numOr(x.hrv_own_baseline), sleep: numOr(x.sleep_h), sleep7: numOr(x.sleep_7d_h) };
    });
    var checks = Object.keys(m.checks || {}).sort().map(function (k) { return m.checks[k]; });
    var notes = ((m.sug && m.sug.recovery_notes) || []).concat((m.sug && m.sug.checkin_notes) || []);
    if (!rows.length && !checks.length) {
      return '<section class="psec pcollapsed"><h3>Recovery</h3><div class="psub" style="margin-bottom:0">No watch data yet. Wear the watch overnight: ' +
        'resting heart rate, HRV and sleep show here after the next sync. Garmin needs about 3 weeks of nights to learn your usual HRV range.</div></section>';
    }
    var lastN = function (k, n) {
      var v = rows.slice(-n).map(function (r) { return r[k]; }).filter(function (x) { return x !== null; });
      return v.length ? v.reduce(function (a, x) { return a + x; }, 0) / v.length : null;
    };
    var lastOf = function (k) { for (var i = rows.length - 1; i >= 0; i--) if (rows[i][k] !== null) return rows[i]; return null; };
    var rhr3 = lastN('rhr', 3), hrv3 = lastN('hrv', 3), lb = lastOf('base'), lr = lastOf('lo'), lo = lastOf('own'), ls = lastOf('sleep7'), ln = lastOf('sleep');
    var lc = checks.length ? checks[checks.length - 1] : null;
    var ckText = function (c) { return c.areas.length ? c.areas.map(function (a) { return a.area + ' ' + a.level + '/10'; }).join(', ') : 'All good'; };
    var t = [
      ['Resting HR, last 3 days', rhr3 !== null ? fmt(rhr3) + ' bpm' : '\u2014',
        lb && rhr3 !== null ? (rhr3 >= lb.base ? '+' : '\u2212') + fmt(Math.abs(rhr3 - lb.base)) + ' vs your usual ' + fmt(lb.base) : 'Your usual builds after 2 weeks'],
      ['Overnight HRV, last 3', hrv3 !== null ? fmt(hrv3) + ' ms' : '\u2014',
        lr ? 'usual range ' + fmt(lr.lo) + '\u2013' + fmt(lr.hi) + ' ms' : lo ? 'usual about ' + fmt(lo.own) + ' ms' : 'Usual range builds over ~3 weeks'],
      ['Sleep, 7-day average', ls ? ls.sleep7.toFixed(1) + ' h' : '\u2014', ln ? 'last night ' + ln.sleep.toFixed(1) + ' h' : ''],
      ['Body check', lc ? ckText(lc) : '\u2014', lc ? prettyDate(lc.date) : 'Tap Body check on the Train screen']
    ];
    var tilesHtml = '<div class="ptiles">' + t.map(function (x) {
      return '<div class="ptile"><div class="k">' + esc(x[0]) + '</div><div class="v' + (x[1].length > 12 ? ' small-v' : '') + '">' + esc(x[1]) + '</div><div class="d">' + esc(x[2]) + '</div></div>';
    }).join('') + '</div>';
    var opts = { rhr: ['Resting HR', 'bpm', 'rhr', 0], hrv: ['HRV', 'ms', 'hrv', 0], sleep: ['Sleep', 'hours', 'sleep', 1] };
    var M = ui.rec, o = opts[M];
    var avg = rollMean(rows.map(function (r) { return r[o[2]]; }), 7, 3);
    var pts = [];
    rows.forEach(function (r, i) {
      if (avg[i] === null) return;
      pts.push({ date: r.date, value: avg[i], tip: prettyDate(r.date, true) + '\n7-day average ' + avg[i].toFixed(o[3]) + ' ' + o[1] +
        (r[o[2]] !== null ? '\nThat day ' + r[o[2]].toFixed(o[3]) + ' ' + o[1] : '') + (M === 'rhr' && r.base !== null ? '\nUsual ' + fmt(r.base) : '') +
        (M === 'hrv' && r.lo !== null ? '\nUsual range ' + fmt(r.lo) + '\u2013' + fmt(r.hi) : '') });
    });
    var raw = rows.filter(function (r) { return r[o[2]] !== null; }).map(function (r) { return { date: r.date, value: r[o[2]] }; });
    var seg = '<div class="pcontrols"><div class="seg">' + Object.keys(opts).map(function (k) {
      return '<button class="' + (M === k ? 'on' : '') + '" data-pa="rec" data-v="' + k + '">' + opts[k][0] + '</button>';
    }).join('') + '</div></div>';
    var chart = pts.length < 2 ? '<p class="muted small">The line starts after a few nights of wearing the watch.</p>' :
      lineChart(pts, { aria: o[0] + ', 7-day average', dots: false, raw: raw, tight: true, fmt: function (v) { return v.toFixed(o[3]); },
        endLabel: function (v) { return v.toFixed(o[3]); } });
    var recent = checks.slice(-14).reverse();
    var checkList = recent.length ? '<div class="pchart-label">Body checks</div><div class="chk-list">' + recent.map(function (c) {
      var top = c.areas.reduce(function (a, x) { return Math.max(a, x.level); }, 0);
      return '<div class="chk-li"><span class="muted">' + prettyDate(c.date) + '</span><span class="' + (top >= 4 ? 'warn' : '') + '">' + esc(ckText(c)) + '</span></div>';
    }).join('') + '</div>' : '';
    var byDate = {};
    checks.forEach(function (c) { byDate[c.date] = c; });
    var table = '<table class="ptable"><tr><th>Date</th><th>Resting HR</th><th>HRV</th><th>Sleep</th><th>Body check</th></tr>' +
      rows.slice(-60).reverse().map(function (r) {
        var c = byDate[r.date];
        return '<tr><td>' + prettyDate(r.date) + '</td><td>' + (r.rhr !== null ? fmt(r.rhr) : '\u2014') + '</td><td>' + (r.hrv !== null ? fmt(r.hrv) + ' ms' : '\u2014') +
          '</td><td>' + (r.sleep !== null ? r.sleep.toFixed(1) + ' h' : '\u2014') + '</td><td>' + (c ? esc(ckText(c)) : '') + '</td></tr>';
      }).join('') + '</table>';
    return section('recovery', 'Recovery', 'From the watch worn overnight, plus your body checks. Resting HR up or HRV down for a few days in a row usually means recovery is behind, so the run suggestions ease off.',
      tilesHtml + notes.map(function (n) { return '<p class="muted small">' + esc(n) + '</p>'; }).join('') + seg +
      '<div class="pchart-label">' + o[0] + ' (' + o[1] + '), 7-day average; gray dots are single days</div>' + chart + checkList, table);
  }

  function runTrend(m) {
    if (!m.runs.length) return '';
    var kinds = [['run', 'Runs'], ['walk', 'Walks'], ['all', 'Both']];
    var wheres = [['all', 'Anywhere'], ['outdoor', 'Outdoor'], ['treadmill', 'Treadmill']];
    var metrics = [['pace', 'Pace'], ['hr', 'Heart rate'], ['mi', 'Distance'], ['cad', 'Cadence']];
    var list = m.runs.filter(function (r) {
      return (ui.runKind === 'all' || r.kind === ui.runKind) &&
        (ui.runWhere === 'all' || (ui.runWhere === 'treadmill' ? r.type === 'treadmill' : r.type !== 'treadmill'));
    }).filter(function (r) { return r[ui.runMetric] !== null && r[ui.runMetric] !== undefined; });
    var M = ui.runMetric;
    var subs = { pace: 'Average pace per run, moving time (higher on the chart = faster)', hr: 'Average heart rate per run (bpm)',
      mi: 'Distance per run (miles)', cad: 'Average cadence per run (steps per minute)' };
    var fmtV = M === 'pace' ? fmtPace : M === 'mi' ? function (v) { return v.toFixed(1); } : function (v) { return fmt(v); };
    var pts = list.map(function (r) {
      return { date: r.date, value: r[M], tip: prettyDate(r.date, true) + ' \u00b7 ' + (r.name || 'Run') + (r.kind === 'walk' ? ' (walk)' : '') + '\n' + runLine(r) + (r.cad ? '\n' + r.cad + ' spm' : '') };
    });
    var controls = '<div class="pcontrols"><div class="seg">' + metrics.map(function (o) {
      return '<button data-pa="runMetric" data-v="' + o[0] + '" class="' + (M === o[0] ? 'on' : '') + '">' + o[1] + '</button>';
    }).join('') + '</div><div class="seg">' + kinds.map(function (o) {
      return '<button data-pa="runKind" data-v="' + o[0] + '" class="' + (ui.runKind === o[0] ? 'on' : '') + '">' + o[1] + '</button>';
    }).join('') + '</div><div class="seg">' + wheres.map(function (o) {
      return '<button data-pa="runWhere" data-v="' + o[0] + '" class="' + (ui.runWhere === o[0] ? 'on' : '') + '">' + o[1] + '</button>';
    }).join('') + '</div></div>';
    var chart = pts.length < 2 ? '<p class="muted small">Not enough ' + (ui.runKind === 'walk' ? 'walks' : 'runs') + ' for this view yet.</p>' :
      lineChart(pts, { aria: 'Running ' + subs[M], invert: M === 'pace', zero: M === 'mi', fmt: M === 'pace' ? fmtPace : null,
        endLabel: fmtV });
    var table = '<table class="ptable"><tr><th>Date</th><th>Activity</th><th>Miles</th><th>Pace</th><th>HR</th><th>Cadence</th></tr>' +
      list.slice().reverse().map(function (r) {
        return '<tr><td>' + prettyDate(r.date, true) + '</td><td>' + esc(r.name || '') + (r.kind === 'walk' ? ' (walk)' : '') + '</td><td>' + r.mi.toFixed(2) + '</td><td>' + fmtPace(r.pace) +
          '</td><td>' + (r.hr || '') + '</td><td>' + (r.cad || '') + '</td></tr>';
      }).join('') + '</table>';
    var noun = ui.runKind === 'walk' ? 'walks' : ui.runKind === 'all' ? 'runs and walks' : 'runs';
    return section('runs', 'Running trend', subs[M] + ' \u00b7 ' + list.length + ' ' + noun, controls + chart, table);
  }

  // Kayaking: full section while in season (a session in the last 45 days), otherwise a one-line summary.
  function paddling(m) {
    var list = m.paddles || [];
    if (!list.length) return '';
    var last = list[list.length - 1];
    var year = todayIso().slice(0, 4);
    var inYear = list.filter(function (k) { return k.date.slice(0, 4) === year; });
    var yrMi = inYear.reduce(function (a, k) { return a + k.mi; }, 0);
    var yrMin = inYear.reduce(function (a, k) { return a + k.minutes; }, 0);
    var inSeason = toDate(todayIso()).getTime() - toDate(last.date).getTime() < 45 * DAY;
    var summary = inYear.length + ' session' + (inYear.length === 1 ? '' : 's') + ' in ' + year + ' \u00b7 ' + yrMi.toFixed(1) + ' mi \u00b7 ' +
      fmtMin(yrMin) + ' on the water \u00b7 last ' + prettyDate(last.date);
    if (!inSeason && !ui.paddleOpen) {
      return '<section class="psec pcollapsed"><div class="phead"><div><h3>Kayaking</h3><div class="psub" style="margin-bottom:0">' + esc(summary) +
        '</div></div><button class="ghost small" data-pa="paddle">Show</button></div></section>';
    }
    var pts = list.map(function (k) { return { date: k.date, value: k.mi, tip: prettyDate(k.date, true) + ' \u00b7 ' + (k.name || 'Kayaking') + '\n' + paddleLine(k) + (k.hr ? '\n' + k.hr + ' bpm avg' : '') }; });
    var chart = (pts.length < 2 ? '' : lineChart(pts, { aria: 'Kayak distance per session', zero: true, endLabel: function (v) { return v.toFixed(1); } }));
    var table = '<table class="ptable"><tr><th>Date</th><th>Where</th><th>Miles</th><th>Time</th><th>Avg speed</th><th>HR</th></tr>' +
      list.slice().reverse().map(function (k) {
        return '<tr><td>' + prettyDate(k.date, true) + '</td><td>' + esc(k.name || '') + '</td><td>' + k.mi.toFixed(2) + '</td><td>' + fmtMin(k.minutes) +
          '</td><td>' + (k.mph ? k.mph.toFixed(1) + ' mph' : '') + '</td><td>' + (k.hr || '') + '</td></tr>';
      }).join('') + '</table>';
    var hide = inSeason ? '' : '<button class="ghost small" data-pa="paddle" style="margin-bottom:10px">Hide until kayak season</button>';
    return section('paddle', 'Kayaking', summary + '. Chart: distance per session (miles).', hide + chart, table);
  }

  function trend(m) {
    var names = Object.keys(m.byExercise).sort(function (a, b) {
      return m.byExercise[b].points.length - m.byExercise[a].points.length || (a < b ? -1 : 1);
    });
    if (!names.length) return '';
    if (!ui.exercise || !m.byExercise[ui.exercise]) ui.exercise = names.indexOf('Squat (Barbell)') >= 0 ? 'Squat (Barbell)' : names[0];
    var ex = m.byExercise[ui.exercise];
    var metric = ex.bodyweight ? 'reps' : ui.metric;
    var unit = ex.perHand ? ' lbs each' : ' lbs';
    var pts = ex.points.map(function (p) {
      var v = metric === 'reps' ? p.reps : metric === 'e1rm' ? p.e1rm : p.top;
      return { date: p.date, value: v, tip: prettyDate(p.date, true) + '\n' + setsText(p.sets) + (ex.bodyweight ? ' reps' : '') +
        (metric === 'e1rm' ? '\nEst. 1RM ' + fmt(v) + ' lbs' : '') };
    });
    var subtitle = metric === 'reps' ? 'Total reps per session' : metric === 'e1rm' ? 'Estimated one-rep max per session (Epley formula, best set)' : 'Heaviest set per session' + (ex.perHand ? ', per dumbbell' : '');
    var controls = '<div class="pcontrols"><select data-pa="exercise">' + names.map(function (n) {
      return '<option value="' + esc(n) + '"' + (n === ui.exercise ? ' selected' : '') + '>' + esc(n) + ' (' + m.byExercise[n].points.length + ')</option>';
    }).join('') + '</select>' + (ex.bodyweight ? '' : '<div class="seg">' +
      [['top', 'Top set'], ['e1rm', 'Est. 1RM']].map(function (o) {
        return '<button data-pa="metric" data-v="' + o[0] + '" class="' + (metric === o[0] ? 'on' : '') + '">' + o[1] + '</button>';
      }).join('') + '</div>') + '</div>';
    var chart = pts.length < 2 ? '<p class="muted small">Only one session so far: ' + esc(pts[0].tip.replace(/\n/g, ' · ')) + '</p>' :
      lineChart(pts, { aria: ex.name + ' ' + subtitle, zero: metric === 'reps',
        endLabel: function (v) { return metric === 'reps' ? fmt(v) : fmtW(v) + (metric === 'e1rm' ? '' : ''); } });
    var table = '<table class="ptable"><tr><th>Date</th><th>Sets</th><th>' + (metric === 'reps' ? 'Reps' : metric === 'e1rm' ? 'Est. 1RM' : 'Top set') + '</th></tr>' +
      pts.slice().reverse().map(function (p, i) {
        var src = ex.points[ex.points.length - 1 - i];
        return '<tr><td>' + prettyDate(p.date, true) + '</td><td>' + esc(setsText(src.sets)) + '</td><td>' + fmtW(p.value) + (metric === 'reps' ? '' : unit) + '</td></tr>';
      }).join('') + '</table>';
    return section('trend', 'Exercise trend', subtitle, controls + chart, table);
  }

  function keyLifts(m) {
    var rows = KEY_LIFTS.filter(function (n) { return m.byExercise[n]; }).map(function (n) {
      var p = m.byExercise[n].points, first = p[0], last = p[p.length - 1];
      var best = p.reduce(function (a, x) { return x.e1rm > a.e1rm ? x : a; }, p[0]);
      var change = last.top - first.top;
      return '<tr data-pa="pick" data-v="' + esc(n) + '"><td><div class="lname">' + esc(shortName(n)) + '</div><div class="muted small">' + p.length + ' session' + (p.length === 1 ? '' : 's') + '</div></td>' +
        '<td>' + sparkline(p.map(function (x) { return x.top; })) + '</td>' +
        '<td><div class="lval">' + fmtW(last.top) + '</div><div class="muted small">' + prettyDate(last.date) + '</div></td>' +
        '<td><div class="lval">' + (change > 0 ? '+' : change < 0 ? '−' : '') + fmtW(Math.abs(change)) + '</div><div class="muted small">since ' + prettyDate(first.date) + '</div></td>' +
        '<td class="wide"><div class="lval">' + fmt(best.e1rm) + '</div><div class="muted small">best est. 1RM</div></td></tr>';
    });
    if (!rows.length) return '';
    return '<section class="psec"><h3>Main lifts</h3><div class="psub">Latest top set (lbs). Tap a lift to chart it.</div>' +
      '<table class="lifts">' + rows.join('') + '</table></section>';
  }

  function history(m) {
    var items = m.sessions.map(function (s) { return { kind: 'lift', key: 'L' + s.key, date: s.date, sortKey: s.date + 'L', s: s }; })
      .concat(m.runs.map(function (r) { return { kind: r.kind, key: 'R' + r.start, date: r.date, sortKey: r.start, r: r }; }))
      .concat((m.paddles || []).map(function (k) { return { kind: 'paddle', key: 'P' + k.start, date: k.date, sortKey: k.start, k: k }; }))
      .filter(function (it) { return ui.hist === 'all' || ui.hist === it.kind; })
      .sort(function (a, b) { return a.sortKey < b.sortKey ? 1 : -1; });
    var shown = items.slice(0, ui.histLimit);
    var seg = '<div class="seg" style="margin-bottom:10px">' + [['all', 'All'], ['lift', 'Lifts'], ['run', 'Runs'], ['walk', 'Walks']].concat((m.paddles || []).length ? [['paddle', 'Kayak']] : []).map(function (o) {
      return '<button data-pa="hist" data-v="' + o[0] + '" class="' + (ui.hist === o[0] ? 'on' : '') + '">' + o[1] + '</button>';
    }).join('') + '</div>';
    var rows = shown.map(function (it) {
      var open = ui.open[it.key], head, body = '';
      if (it.kind === 'lift') {
        var s = it.s;
        head = '<span class="htitle"><span class="kind lift"></span>' + esc(s.title) + ' lift</span><span class="hmeta">' + s.sets + ' sets · ' + compact(s.volume) + ' lbs</span>';
        if (open) body = s.exOrder.map(function (n) {
          var e = s.exercises[n];
          return '<div class="hex"><span>' + esc(n) + '</span><span class="muted">' + esc(setsText(e.sets)) +
            (e.sets.every(function (x) { return x.w === null; }) ? ' reps' : e.perHand ? ' (each hand)' : '') + '</span></div>';
        }).join('');
      } else if (it.kind === 'paddle') {
        var k = it.k;
        head = '<span class="htitle"><span class="kind paddle"></span>' + esc(k.name || 'Kayaking') + '</span><span class="hmeta">' + esc(paddleLine(k)) + '</span>';
        if (open) body = [
          ['Distance', k.mi.toFixed(2) + ' mi'], ['Time on the water', fmtMin(k.minutes)], ['Average speed', k.mph ? k.mph.toFixed(1) + ' mph' : '\u2014'],
          ['Heart rate', k.hr ? k.hr + ' avg \u00b7 ' + k.maxHr + ' max' : '\u2014'], ['Training effect', k.te !== null ? k.te.toFixed(1) : '\u2014'],
          ['Calories', k.cal ? fmt(k.cal) : '\u2014']
        ].map(function (kv) { return '<div class="hex"><span>' + kv[0] + '</span><span class="muted">' + esc(kv[1]) + '</span></div>'; }).join('');
      } else {
        var r = it.r;
        head = '<span class="htitle"><span class="kind ' + it.kind + '"></span>' + esc(r.name || 'Run') + (it.kind === 'walk' ? ' <span class="muted">(walk)</span>' : '') + '</span><span class="hmeta">' + esc(runLine(r)) + '</span>';
        if (open) body = [
          ['Distance', r.mi.toFixed(2) + ' mi'], ['Moving time', fmtMin(r.moving)], ['Pace', fmtPace(r.pace) + ' /mi'],
          ['Heart rate', r.hr ? r.hr + ' avg · ' + r.maxHr + ' max' : '—'], ['Cadence', r.cad ? r.cad + ' spm' : '—'],
          ['Elevation gain', r.elev !== null ? fmt(r.elev) + ' ft' : '—'],
          ['Training effect', (r.te !== null ? r.te.toFixed(1) : '—') + (r.label ? ' · ' + r.label.replace(/_/g, ' ').toLowerCase() : '')],
          ['Time in HR zones 1–5', r.zones.map(function (z) { return Math.round(z); }).join(' / ') + ' min']
        ].map(function (kv) { return '<div class="hex"><span>' + kv[0] + '</span><span class="muted">' + esc(kv[1]) + '</span></div>'; }).join('');
      }
      return '<div class="hrow' + (open ? ' open' : '') + '"><button class="hhead" data-pa="toggle" data-v="' + esc(it.key) + '">' +
        '<span class="hdate">' + prettyDate(it.date, true) + '</span>' + head + '<span class="hcaret">' + (open ? '−' : '+') + '</span></button>' +
        (open ? '<div class="hbody">' + body + '</div>' : '') + '</div>';
    }).join('');
    var more = items.length > shown.length ? '<button class="ghost small" style="margin-top:10px" data-pa="more">Show ' + Math.min(25, items.length - shown.length) + ' more</button>' : '';
    return '<section class="psec"><h3>Activity history</h3><div class="psub">' + items.length + ' ' + ({ run: 'runs', walk: 'walks', lift: 'lifts', paddle: 'kayak sessions' }[ui.hist] || 'activities') +
      '. Tap one for details.</div>' + seg + rows + more + '</section>';
  }

  function section(id, title, sub, body, table) {
    var show = ui.showTable[id];
    return '<section class="psec"><div class="phead"><div><h3>' + esc(title) + '</h3><div class="psub">' + esc(sub) + '</div></div>' +
      '<button class="ghost small" data-pa="table" data-v="' + id + '">' + (show ? 'Show chart' : 'Show table') + '</button></div>' +
      (show ? '<div class="ptablewrap">' + table + '</div>' : '<div class="pchart">' + body + '</div>') + '</section>';
  }

  /* ---------- render + events ---------- */
  var model = null, root = null;

  function draw() {
    if (!root) return;
    if (!model.sessions.length && !model.runs.length) { root.innerHTML = '<p class="muted">No workouts yet.</p>'; return; }
    root.innerHTML = tiles(model) + comingUp(model) + calendar(model) + weekly(model) + readiness(model) + recovery(model) + forecasts(model) + bodyFuel(model) + runTrend(model) + paddling(model) + keyLifts(model) + trend(model) + history(model) +
      '<div id="ptip" class="ptip hidden"></div>';
  }

  function bind(el) {
    el.addEventListener('click', function (ev) {
      var t = ev.target;
      while (t && t !== el && !t.getAttribute('data-pa')) t = t.parentNode;
      if (!t || t === el) return;
      var a = t.getAttribute('data-pa'), v = t.getAttribute('data-v');
      if (a === 'metric') ui.metric = v;
      else if (a === 'runMetric') ui.runMetric = v;
      else if (a === 'runKind') ui.runKind = v;
      else if (a === 'runWhere') ui.runWhere = v;
      else if (a === 'ready') ui.ready = v;
      else if (a === 'race') ui.race = v;
      else if (a === 'rec') ui.rec = v;
      else if (a === 'paddle') ui.paddleOpen = !ui.paddleOpen;
      else if (a === 'hist') { ui.hist = v; ui.histLimit = 25; }
      else if (a === 'more') ui.histLimit += 25;
      else if (a === 'pick') { ui.exercise = v; ui.metric = 'top'; draw(); var tr = root.querySelector('[data-pa=exercise]'); if (tr) tr.scrollIntoView(); return; }
      else if (a === 'toggle') ui.open[v] = !ui.open[v];
      else if (a === 'table') ui.showTable[v] = !ui.showTable[v];
      else return;
      draw();
    });
    el.addEventListener('change', function (ev) {
      if (ev.target.getAttribute('data-pa') === 'exercise') { ui.exercise = ev.target.value; draw(); }
    });
    var showTip = function (ev) {
      var tip = document.getElementById('ptip');
      if (!tip) return;
      var src = ev.touches ? ev.touches[0] : ev;
      var t = ev.target;
      for (var up = 0; up < 3 && t && t.getAttribute && !t.getAttribute('data-tip') && t !== el; up++) t = t.parentNode;
      if (!t || !t.getAttribute || !t.getAttribute('data-tip')) {
        var under = ev.touches ? document.elementFromPoint(src.clientX, src.clientY) : null;
        if (under && under.getAttribute && under.getAttribute('data-tip')) t = under;
        else { tip.className = 'ptip hidden'; return; }
      }
      tip.innerHTML = esc(t.getAttribute('data-tip')).replace(/\n/g, '<br>');
      tip.className = 'ptip';
      var box = el.getBoundingClientRect();
      var left = src.clientX - box.left + 14, top = src.clientY - box.top - 10 - tip.offsetHeight;
      if (left + tip.offsetWidth > box.width) left = src.clientX - box.left - tip.offsetWidth - 14;
      if (top < 0) top = src.clientY - box.top + 20;
      tip.style.left = Math.max(0, left) + 'px';
      tip.style.top = top + 'px';
    };
    el.addEventListener('mousemove', showTip);
    el.addEventListener('touchstart', showTip, { passive: true });
    el.addEventListener('touchmove', showTip, { passive: true });
    el.addEventListener('mouseleave', function () { var tip = document.getElementById('ptip'); if (tip) tip.className = 'ptip hidden'; });
  }

  window.LionProgress = {
    render: function (container, liftsCsv, runsCsv, paddlesCsv, modelCsv, modelFit, suggestions, forecastCsv, bodyCsv, wellnessCsv, checks) {
      model = buildModel(liftsCsv ? parseCsv(liftsCsv) : []);
      model.runs = runsCsv ? parseRuns(parseCsv(runsCsv)) : [];
      model.paddles = paddlesCsv ? parsePaddles(parseCsv(paddlesCsv)) : [];
      model.daily = modelCsv ? parseModel(parseCsv(modelCsv)) : [];
      model.fit = modelFit || null;
      model.sug = suggestions || null;
      model.forecast = forecastCsv ? parseCsv(forecastCsv) : [];
      model.body = bodyCsv ? parseCsv(bodyCsv) : [];
      model.wellness = wellnessCsv ? parseCsv(wellnessCsv) : [];
      model.checks = checks || {};
      if (root !== container) { root = container; bind(container); }
      draw();
    },
    parseCsv: parseCsv,
    _model: function () { return model; }
  };
})();
