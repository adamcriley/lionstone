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

  var ui = { exercise: null, metric: 'top', open: {}, showTable: {}, runMetric: 'pace', runFilter: 'outdoor', hist: 'all', histLimit: 25 };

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
  function todayIso() { var n = new Date(); return n.getFullYear() + '-' + (n.getMonth() < 9 ? '0' : '') + (n.getMonth() + 1) + '-' + (n.getDate() < 10 ? '0' : '') + n.getDate(); }
  function numOr(v) { return v === '' || v === undefined ? null : parseFloat(v); }
  function parseRuns(rows) {
    return rows.map(function (x) {
      return { date: x.date, start: x.start, type: x.type, name: x.name, mi: numOr(x.distance_mi) || 0, moving: numOr(x.moving_min) || 0,
        pace: numOr(x.pace_min_per_mi), hr: numOr(x.avg_hr), maxHr: numOr(x.max_hr), cad: numOr(x.cadence_spm),
        elev: numOr(x.elev_gain_ft), load: numOr(x.training_load), te: numOr(x.aerobic_te), label: x.te_label,
        zones: [x.z1_min, x.z2_min, x.z3_min, x.z4_min, x.z5_min].map(function (z) { return numOr(z) || 0; }) };
    }).sort(function (a, b) { return a.start < b.start ? -1 : 1; });
  }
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
    var vmin = Math.min.apply(null, vals), vmax = Math.max.apply(null, vals);
    var ticks = tickRange(o.zero ? 0 : vmin * 0.92, vmax, 4);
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
    s += '<path d="' + path + '" fill="none" stroke="' + C.mark + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>';
    points.forEach(function (p, i) {
      s += '<circle cx="' + x(xs[i]) + '" cy="' + y(p.value) + '" r="' + (points.length > 40 ? 4 : 5) + '" fill="' + C.mark + '" stroke="' + C.surface + '" stroke-width="2"/>' +
        '<circle cx="' + x(xs[i]) + '" cy="' + y(p.value) + '" r="' + (points.length > 40 ? 9 : 16) + '" fill="transparent" class="hit" data-tip="' + esc(p.tip) + '"/>';
    });
    var last = points[points.length - 1];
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
    var r30 = win(m.runs, 0, 30), rp = win(m.runs, 30, 60);
    var vol = function (l) { return l.reduce(function (a, s) { return a + s.volume; }, 0); };
    var mi = function (l) { return l.reduce(function (a, x) { return a + x.mi; }, 0); };
    var t = [
      ['Lifts, last 30 days', l30.length, lp.length + ' the 30 days before'],
      ['Lifting volume, last 30 days', compact(vol(l30)) + ' lbs', pct(vol(l30), vol(lp))],
      ['Runs, last 30 days', r30.length, rp.length + ' the 30 days before'],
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
    m.runs.forEach(function (r) { add(r.date, 'run', r.mi.toFixed(1), (r.name || 'Run') + '\n' + runLine(r)); });
    var today = todayIso(), start = addDays(mondayOf(today), -7 * 7), weeks = [];
    for (var w = 0; w < 8; w++) {
      var days = [], wkMi = 0, wkLifts = 0;
      for (var d = 0; d < 7; d++) {
        var t = new Date(addDays(start, w * 7 + d));
        var iso = t.getFullYear() + '-' + (t.getMonth() < 9 ? '0' : '') + (t.getMonth() + 1) + '-' + (t.getDate() < 10 ? '0' : '') + t.getDate();
        var items = byDay[iso] || [];
        items.forEach(function (it) { if (it.kind === 'run') wkMi += parseFloat(it.text); else wkLifts++; });
        days.push({ iso: iso, d: t.getDate(), items: items, future: iso > today, today: iso === today });
      }
      weeks.push({ days: days, mi: wkMi, lifts: wkLifts });
    }
    var head = ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(function (x) { return '<div class="cal-h">' + x + '</div>'; }).join('') + '<div class="cal-h">Week</div>';
    var body = weeks.map(function (wk) {
      return wk.days.map(function (dd) {
        var tip = dd.items.map(function (it) { return it.tip; }).join('\n\n');
        return '<div class="cal-d' + (dd.today ? ' today' : '') + (dd.future ? ' future' : '') + '"' + (tip ? ' data-tip="' + esc(prettyDate(dd.iso) + '\n' + tip) + '"' : '') + '>' +
          '<div class="cal-n">' + dd.d + '</div>' + dd.items.map(function (it) {
            return '<div class="cal-' + it.kind + '">' + (it.kind === 'run' ? esc(it.text) + '<span> mi</span>' : esc(it.text)) + '</div>';
          }).join('') + '</div>';
      }).join('') + '<div class="cal-w"><div>' + wk.mi.toFixed(1) + ' mi</div><div class="muted">' + wk.lifts + ' lift' + (wk.lifts === 1 ? '' : 's') + '</div></div>';
    }).join('');
    return '<section class="psec"><h3>Training calendar</h3><div class="psub">Last 8 weeks. Gold squares are lifts, numbers are miles run.</div>' +
      '<div class="cal">' + head + body + '</div></section>';
  }

  function weekly(m) {
    if (!m.sessions.length && !m.runs.length) return '';
    var firsts = [];
    if (m.sessions.length) firsts.push(m.sessions[0].date);
    if (m.runs.length) firsts.push(m.runs[0].date);
    var start = mondayOf(firsts.sort()[0]), end = mondayOf(todayIso());
    var weeks = [];
    for (var w = start; w <= end + DAY; w = addDays(w, 7)) weeks.push({ t: w, volume: 0, n: 0, mi: 0, runs: 0 });
    weeks = weeks.slice(chartW() < 600 ? -16 : -30);
    var find = function (iso) { var t = mondayOf(iso); return weeks.filter(function (wk) { return Math.abs(wk.t - t) < DAY; })[0]; };
    m.sessions.forEach(function (s) { var wk = find(s.date); if (wk) { wk.volume += s.volume; wk.n++; } });
    m.runs.forEach(function (r) { var wk = find(r.date); if (wk) { wk.mi += r.mi; wk.runs++; } });
    var label = function (wk) { var d = new Date(wk.t); return MONTHS[d.getMonth()] + ' ' + d.getDate(); };
    var miles = weeks.map(function (wk) { return { label: label(wk), value: wk.mi, tip: 'Week of ' + label(wk) + '\n' + wk.runs + ' run' + (wk.runs === 1 ? '' : 's') + '\n' + wk.mi.toFixed(1) + ' miles' }; });
    var vol = weeks.map(function (wk) { return { label: label(wk), value: wk.volume, tip: 'Week of ' + label(wk) + '\n' + wk.n + ' lift' + (wk.n === 1 ? '' : 's') + '\n' + fmt(wk.volume) + ' lbs' }; });
    var table = '<table class="ptable"><tr><th>Week of</th><th>Runs</th><th>Miles</th><th>Lifts</th><th>Volume (lbs)</th></tr>' +
      weeks.slice().reverse().map(function (wk) {
        return '<tr><td>' + label(wk) + '</td><td>' + wk.runs + '</td><td>' + wk.mi.toFixed(1) + '</td><td>' + wk.n + '</td><td>' + fmt(wk.volume) + '</td></tr>';
      }).join('') + '</table>';
    return section('weekly', 'Weekly training', 'Last ' + weeks.length + ' weeks, same weeks in both charts',
      '<div class="pchart-label">Miles run</div>' + columnChart(miles, { aria: 'Weekly miles run', dec: true }) +
      '<div class="pchart-label">Lifting volume (lbs)</div>' + columnChart(vol, { aria: 'Weekly lifting volume' }), table);
  }

  function runTrend(m) {
    if (!m.runs.length) return '';
    var filters = [['outdoor', 'Outdoor'], ['treadmill', 'Treadmill'], ['all', 'All runs']];
    var metrics = [['pace', 'Pace'], ['hr', 'Heart rate'], ['mi', 'Distance'], ['cad', 'Cadence']];
    var list = m.runs.filter(function (r) {
      return ui.runFilter === 'all' || (ui.runFilter === 'treadmill' ? r.type === 'treadmill' : r.type !== 'treadmill');
    }).filter(function (r) { return r[ui.runMetric] !== null && r[ui.runMetric] !== undefined; });
    var M = ui.runMetric;
    var subs = { pace: 'Average pace per run, moving time (higher on the chart = faster)', hr: 'Average heart rate per run (bpm)',
      mi: 'Distance per run (miles)', cad: 'Average cadence per run (steps per minute)' };
    var fmtV = M === 'pace' ? fmtPace : M === 'mi' ? function (v) { return v.toFixed(1); } : function (v) { return fmt(v); };
    var pts = list.map(function (r) {
      return { date: r.date, value: r[M], tip: prettyDate(r.date, true) + ' · ' + (r.name || 'Run') + '\n' + runLine(r) + (r.cad ? '\n' + r.cad + ' spm' : '') };
    });
    var controls = '<div class="pcontrols"><div class="seg">' + metrics.map(function (o) {
      return '<button data-pa="runMetric" data-v="' + o[0] + '" class="' + (M === o[0] ? 'on' : '') + '">' + o[1] + '</button>';
    }).join('') + '</div><div class="seg">' + filters.map(function (o) {
      return '<button data-pa="runFilter" data-v="' + o[0] + '" class="' + (ui.runFilter === o[0] ? 'on' : '') + '">' + o[1] + '</button>';
    }).join('') + '</div></div>';
    var chart = pts.length < 2 ? '<p class="muted small">Not enough runs for this view yet.</p>' :
      lineChart(pts, { aria: 'Running ' + subs[M], invert: M === 'pace', zero: M === 'mi', fmt: M === 'pace' ? fmtPace : null,
        endLabel: fmtV });
    var table = '<table class="ptable"><tr><th>Date</th><th>Run</th><th>Miles</th><th>Pace</th><th>HR</th><th>Cadence</th></tr>' +
      list.slice().reverse().map(function (r) {
        return '<tr><td>' + prettyDate(r.date, true) + '</td><td>' + esc(r.name || '') + '</td><td>' + r.mi.toFixed(2) + '</td><td>' + fmtPace(r.pace) +
          '</td><td>' + (r.hr || '') + '</td><td>' + (r.cad || '') + '</td></tr>';
      }).join('') + '</table>';
    return section('runs', 'Running trend', subs[M] + ' · ' + list.length + ' runs', controls + chart, table);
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
      .concat(m.runs.map(function (r) { return { kind: 'run', key: 'R' + r.start, date: r.date, sortKey: r.start, r: r }; }))
      .filter(function (it) { return ui.hist === 'all' || ui.hist === it.kind; })
      .sort(function (a, b) { return a.sortKey < b.sortKey ? 1 : -1; });
    var shown = items.slice(0, ui.histLimit);
    var seg = '<div class="seg" style="margin-bottom:10px">' + [['all', 'All'], ['lift', 'Lifts'], ['run', 'Runs']].map(function (o) {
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
      } else {
        var r = it.r;
        head = '<span class="htitle"><span class="kind run"></span>' + esc(r.name || 'Run') + '</span><span class="hmeta">' + esc(runLine(r)) + '</span>';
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
    return '<section class="psec"><h3>Activity history</h3><div class="psub">' + items.length + ' ' + (ui.hist === 'run' ? 'runs' : ui.hist === 'lift' ? 'lifts' : 'activities') +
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
    root.innerHTML = tiles(model) + calendar(model) + weekly(model) + runTrend(model) + keyLifts(model) + trend(model) + history(model) +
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
      else if (a === 'runFilter') ui.runFilter = v;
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
    render: function (container, liftsCsv, runsCsv) {
      model = buildModel(liftsCsv ? parseCsv(liftsCsv) : []);
      model.runs = runsCsv ? parseRuns(parseCsv(runsCsv)) : [];
      if (root !== container) { root = container; bind(container); }
      draw();
    },
    _model: function () { return model; }
  };
})();
