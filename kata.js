/* Find the boost: the first MixKata kata, in the browser. No network calls beyond loading the loop. */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var canvas = $("k-glass");
  if (!canvas || !canvas.getContext) return;

  var FMIN = 60, FMAX = 12000, GAIN = 9, Q = 1.2, SWEEP = 270, TRAVEL = 230;
  var START = Math.log(1400 / FMIN) / Math.log(FMAX / FMIN);
  var LOOP = 349091 / 48000;
  var SECRETS = [
    { f: 120, cue: "Often called boomy. Listen to the weight of the kick and bass." },
    { f: 350, cue: "Often called boxy. Listen to the body of the chords." },
    { f: 800, cue: "Often called honky. Listen for a nasal, hollow middle." },
    { f: 2500, cue: "Often called harsh. Listen to the crack of the snare." },
    { f: 6000, cue: "Often called brittle. Listen to the edge on the hats." }
  ];
  var NOTES = {
    yours: "The hidden boost, plus yours on top.",
    target: "The hidden boost alone.",
    dry: "The loop, untouched."
  };
  // K-weighted share of the loop's energy per eighth octave from 20 Hz, in dB. Used to level-match every setting.
  var BANDS = [-52, -50, -55, -49, -43, -42, -39, -31, -17, -16, -15, -14, -10, -12, -12, -19, -18, -19, -20, -19, -20, -18, -18, -19, -19, -18, -16, -15, -17, -17, -20, -17, -17, -20, -17, -19, -21, -16, -21, -16, -19, -22, -23, -27, -29, -23, -27, -21, -23, -25, -25, -23, -21, -23, -24, -23, -22, -22, -20, -20, -22, -21, -20, -20, -21, -21, -22, -18, -18, -21, -23, -24, -25, -25, -26, -26, -27, -29, -30, -32];
  var calm = window.matchMedia("(prefers-reduced-motion: reduce)");

  var grid = document.querySelector(".try-grid"), knob = $("k-knob"), pill = $("k-pill"), turn = $("k-turn"), ghost = $("k-ghost"),
      play = $("k-play"), lock = $("k-lock"), hint = $("k-hint"), note = $("k-note"), result = $("k-result");

  var pos = START, mode = "yours", secret = null, touched = false, heard = false, locked = false, reveal = 0;

  /* ---------- maths ---------- */
  function freq() { return FMIN * Math.pow(FMAX / FMIN, pos); }
  function hz(f) {
    if (f >= 9950) return Math.round(f / 1000) + " kHz";
    if (f >= 995) return (f / 1000).toFixed(1) + " kHz";
    return Math.round(f / (f < 100 ? 1 : 10)) * (f < 100 ? 1 : 10) + " Hz";
  }
  /** Peaking filter response in dB, the same formula BiquadFilterNode uses. */
  function bell(f, f0) {
    var A = Math.pow(10, GAIN / 40), w0 = 2 * Math.PI * f0 / 48000, al = Math.sin(w0) / (2 * Q), c0 = Math.cos(w0);
    var w = 2 * Math.PI * f / 48000, c = Math.cos(w), s = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
    function mag(a, b, d) { var re = a + b * c + d * c2, im = b * s + d * s2; return re * re + im * im; }
    return 10 * Math.log10(mag(1 + al * A, -2 * c0, 1 - al * A) / mag(1 + al / A, -2 * c0, 1 - al / A));
  }
  /** Gain that brings the loop back to its dry loudness. */
  function match() {
    if (mode === "dry") return 1;
    var sum = 0, dry = 0, mine = freq();
    for (var i = 0; i < BANDS.length; i++) {
      var f = 20 * Math.pow(2, (i + 0.5) / 8), p = Math.pow(10, BANDS[i] / 10), db = bell(f, secret.f);
      if (mode === "yours") db += bell(f, mine);
      dry += p;
      sum += p * Math.pow(10, db / 10);
    }
    return Math.sqrt(dry / sum);
  }

  /* ---------- sound ---------- */
  var AC = window.AudioContext || window.webkitAudioContext;
  var ctx = null, nodes = null, buffer = null, lead = 0, loading = null, bytes = null, source = null, startedAt = 0, offset = 0, playing = false, wanted = false;

  function files() {
    var a = document.createElement("audio"), list = [
      ["audio/midnight-velvet-loop.ogg", 'audio/ogg; codecs="opus"'],
      ["audio/midnight-velvet-loop.m4a", 'audio/mp4; codecs="mp4a.40.2"'],
      ["audio/midnight-velvet-loop.mp3", "audio/mpeg"]
    ];
    var yes = list.filter(function (x) { return a.canPlayType && a.canPlayType(x[1]); });
    return (yes.length ? yes : list.slice().reverse()).map(function (x) { return x[0]; });
  }
  function fetchBytes(url) {
    return fetch(url).then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.arrayBuffer(); });
  }
  /** Download ahead of time, so the first press of play is quick. Decoding waits for the press. */
  function prefetch() {
    if (bytes || !AC) return;
    var url = files()[0];
    bytes = { url: url, data: fetchBytes(url).catch(function () { return null; }) };
  }
  function decode(data) {
    return new Promise(function (ok, no) {
      var p = ctx.decodeAudioData(data, ok, no); // callbacks for older Safari
      if (p && p.catch) p.catch(no);
    });
  }
  function load() {
    if (buffer) return Promise.resolve();
    if (loading) return loading;
    var list = files(), i = 0;
    function next() {
      if (i >= list.length) return Promise.reject(new Error("no playable loop"));
      var url = list[i++], got = bytes && bytes.url === url ? bytes.data : fetchBytes(url);
      bytes = bytes || { url: "" };
      return got.then(function (d) { return d || fetchBytes(url); }).then(decode).then(function (b) {
        buffer = b;
        lead = padding(b);
      }).catch(next);
    }
    loading = next().catch(function (e) { loading = null; bytes = null; throw e; });
    return loading;
  }
  /** Some decoders leave encoder silence in front of AAC and MP3. Skip it, so the loop stays on the grid. */
  function padding(b) {
    if (b.duration < LOOP + 0.015) return 0;
    var d = b.getChannelData(0), n = Math.floor((b.duration - LOOP) * b.sampleRate);
    for (var i = 0; i < n; i++) if (Math.abs(d[i]) > 0.004) return i / b.sampleRate;
    return n / b.sampleRate;
  }
  function build() {
    if (navigator.audioSession) try { navigator.audioSession.type = "playback"; } catch (e) {} // iOS: play with the silent switch on
    ctx = new AC();
    function eq() { var n = ctx.createBiquadFilter(); n.type = "peaking"; n.Q.value = Q; n.gain.value = 0; return n; }
    nodes = { tap: ctx.createAnalyser(), hidden: eq(), mine: eq(), level: ctx.createGain(), fade: ctx.createGain(), limit: ctx.createDynamicsCompressor() };
    nodes.tap.fftSize = 4096;
    nodes.tap.smoothingTimeConstant = 0.82;
    nodes.fade.gain.value = 0;
    var l = nodes.limit;
    l.threshold.value = -5; l.knee.value = 4; l.ratio.value = 20; l.attack.value = 0.002; l.release.value = 0.12;
    nodes.tap.connect(nodes.hidden);
    nodes.hidden.connect(nodes.mine);
    nodes.mine.connect(nodes.level);
    nodes.level.connect(nodes.fade);
    nodes.fade.connect(l);
    l.connect(ctx.destination);
    apply(true);
  }
  function apply(now) {
    if (!nodes) return;
    var t = ctx.currentTime;
    function to(param, v) { if (now) { param.cancelScheduledValues(t); param.setValueAtTime(v, t); } else param.setTargetAtTime(v, t, 0.018); }
    to(nodes.hidden.frequency, secret.f);
    to(nodes.hidden.gain, mode === "dry" ? 0 : GAIN);
    to(nodes.mine.frequency, freq());
    to(nodes.mine.gain, mode === "yours" ? GAIN : 0);
    to(nodes.level.gain, match());
  }
  function fadeTo(v, tau) { var g = nodes.fade.gain, t = ctx.currentTime; g.cancelScheduledValues(t); g.setTargetAtTime(v, t, tau); }

  function begin() {
    var s = ctx.createBufferSource(), end = Math.min(lead + LOOP, buffer.duration);
    s.buffer = buffer;
    s.loop = true;
    s.loopStart = lead;
    s.loopEnd = end;
    s.connect(nodes.tap);
    s.start(0, lead + offset);
    startedAt = ctx.currentTime;
    source = s;
    playing = heard = true;
    fadeTo(1, 0.012);
    say("");
    paintPlay();
    wake();
  }
  function pause() {
    wanted = false;
    if (playing) {
      offset = (offset + ctx.currentTime - startedAt) % LOOP;
      fadeTo(0, 0.012);
      try { source.stop(ctx.currentTime + 0.09); } catch (e) {}
      source = null;
      playing = false;
    }
    paintPlay();
    wake();
  }
  function start() {
    if (!AC) return say("This browser cannot play the kata. Try a recent Safari, Chrome or Firefox.");
    wanted = true;
    try {
      if (!ctx) build();
      if (ctx.state !== "running") { var r = ctx.resume(); if (r && r.catch) r.catch(function () {}); } // inside the gesture, for iOS
    } catch (e) { wanted = false; ctx = nodes = null; return say("Sound could not start. Please try again."); }
    paintPlay();
    load().then(function () { return running(); }).then(function () {
      if (wanted && !playing) begin();
    }).catch(function (e) {
      wanted = false;
      paintPlay();
      say(e && e.message === "suspended" ? "Your browser is holding the sound. Press play again." : "The loop did not load. Check your connection and press play again.");
    });
  }
  function running() {
    return new Promise(function (ok, no) {
      var tries = 0;
      (function check() {
        if (ctx.state === "running") return ok();
        if (++tries > 40) return no(new Error("suspended"));
        setTimeout(check, 50);
      })();
    });
  }
  function paintPlay() {
    play.dataset.on = wanted ? "1" : "0";
    play.setAttribute("aria-label", wanted ? "Pause loop" : "Play loop");
    play.classList.toggle("busy", wanted && !playing);
  }
  function say(t) { hint.textContent = t; }

  /* ---------- glass ---------- */
  var g = canvas.getContext("2d"), W = 0, H = 0, raf = 0, last = 0, LO = Math.log(40), HI = Math.log(16000), N = 72;
  var spec = [], live = null, focus = 1;
  function xf(f) { return (Math.log(f) - LO) / (HI - LO) * W; }
  function yd(db) { return H / 2 - db / 15 * (H / 2); }
  function fAt(t) { return Math.exp(LO + (HI - LO) * t); }
  function rest(f) { // the loop's own average shape, for when nothing plays
    var i = Math.log2(f / 20) * 8 - 0.5, a = Math.max(0, Math.min(79, Math.floor(i))), b = Math.min(79, a + 1), t = i - Math.floor(i);
    return (BANDS[a] * (1 - t) + BANDS[b] * t + 36) / 40;
  }
  function measure(dt) {
    var i, target, moving = false;
    if (playing && !calm.matches) {
      live = live || new Float32Array(nodes.tap.frequencyBinCount);
      nodes.tap.getFloatFrequencyData(live);
    }
    for (i = 0; i <= N; i++) {
      var f = fAt(i / N);
      if (playing && !calm.matches) {
        var step = ctx.sampleRate / 4096, a = Math.max(1, Math.floor(f * 0.96 / step)), b = Math.max(a + 1, Math.ceil(f * 1.04 / step)), m = -160;
        for (var k = a; k <= b && k < live.length; k++) m = Math.max(m, live[k]);
        target = (m + 92 + 3.4 * Math.log2(f / 1000)) / 66;
      } else target = rest(f) * 0.8;
      target = Math.max(0, Math.min(1, target));
      if (spec[i] === undefined || calm.matches) spec[i] = target;
      if (Math.abs(target - spec[i]) > 0.002) moving = true;
      spec[i] += (target - spec[i]) * Math.min(1, dt / (target > spec[i] ? 45 : 170));
    }
    return moving;
  }
  function eqLine(fn) {
    g.beginPath();
    for (var i = 0; i <= 160; i++) { var y = yd(fn(fAt(i / 160))); if (i) g.lineTo(i / 160 * W, y); else g.moveTo(0, y); }
  }
  function draw() {
    var mine = freq(), i, bg = g.createLinearGradient(0, 0, 0, H);
    g.clearRect(0, 0, W, H);
    bg.addColorStop(0, "#0B100E"); bg.addColorStop(0.5, "#121A17"); bg.addColorStop(1, "#0D1311");
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    g.lineWidth = 1;
    g.strokeStyle = "rgba(234,241,234,0.09)";
    [60, 250, 1000, 4000, 10000].forEach(function (f) { var x = Math.round(xf(f)) + 0.5; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); });
    [-10, -5, 0, 5, 10].forEach(function (d) {
      var y = Math.round(yd(d)) + 0.5;
      g.strokeStyle = d ? "rgba(234,241,234,0.065)" : "rgba(234,241,234,0.2)";
      g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke();
    });

    // The dry loop with the visitor's own curve on it. The hidden boost is never drawn before the reveal.
    var pts = [];
    for (i = 0; i <= N; i++) pts.push([i / N * W, H - H * (0.04 + Math.max(0, spec[i] + (spec[i] > 0.02 ? focus * bell(fAt(i / N), mine) / 60 : 0)) * 0.66)]);
    function spectrum() {
      g.beginPath(); g.moveTo(pts[0][0], pts[0][1]);
      for (var j = 1; j < pts.length - 1; j++) g.quadraticCurveTo(pts[j][0], pts[j][1], (pts[j][0] + pts[j + 1][0]) / 2, (pts[j][1] + pts[j + 1][1]) / 2);
      g.lineTo(pts[N][0], pts[N][1]);
    }
    var fill = g.createLinearGradient(0, H * 0.3, 0, H);
    fill.addColorStop(0, "rgba(150,200,175,0.34)"); fill.addColorStop(1, "rgba(150,200,175,0.05)");
    spectrum(); g.lineTo(W, H); g.lineTo(0, H); g.closePath(); g.fillStyle = fill; g.fill();
    spectrum(); g.strokeStyle = "rgba(191,227,207,0.55)"; g.lineWidth = 1.3; g.stroke();

    // Yours
    var dim = 0.35 + 0.65 * focus, area = g.createLinearGradient(0, 0, 0, H / 2);
    g.globalAlpha = dim;
    area.addColorStop(0, "rgba(191,227,207,0.42)"); area.addColorStop(1, "rgba(191,227,207,0.03)");
    eqLine(function (f) { return bell(f, mine); }); g.lineTo(W, H / 2); g.lineTo(0, H / 2); g.closePath(); g.fillStyle = area; g.fill();
    g.save();
    g.shadowColor = "rgba(191,227,207,0.85)"; g.shadowBlur = 12; g.lineJoin = "round";
    g.strokeStyle = "#EAF1EA"; g.lineWidth = 2.4;
    eqLine(function (f) { return bell(f, mine); }); g.stroke();
    g.fillStyle = "#EAF1EA"; g.beginPath(); g.arc(xf(mine), yd(GAIN), 5.5, 0, 7); g.fill();
    g.restore();
    g.globalAlpha = 1;

    // Theirs, only once locked in
    if (reveal > 0) {
      g.save();
      g.globalAlpha = Math.min(1, reveal * 1.6);
      g.shadowColor = "#FF6A4D"; g.shadowBlur = 12; g.strokeStyle = "#FF6A4D"; g.lineWidth = 2.2; g.setLineDash([6, 4]);
      var t = 1 - Math.pow(1 - reveal, 3), at = Math.exp(Math.log(mine) + (Math.log(secret.f) - Math.log(mine)) * t);
      eqLine(function (f) { return bell(f, at); }); g.stroke();
      g.setLineDash([]); g.lineWidth = 2; g.beginPath(); g.arc(xf(at), yd(GAIN), 10, 0, 7); g.stroke();
      g.restore();
      ghost.style.transform = "rotate(" + (-SWEEP / 2 + SWEEP * Math.log(at / FMIN) / Math.log(FMAX / FMIN)) + "deg)";
    }
    ghost.style.opacity = reveal > 0 ? Math.min(1, reveal * 2) : 0;

    var shine = g.createRadialGradient(W * 0.12, -H * 0.5, 0, W * 0.12, -H * 0.5, W * 0.85);
    shine.addColorStop(0, "rgba(255,255,255,0.16)"); shine.addColorStop(0.62, "rgba(255,255,255,0.03)"); shine.addColorStop(0.63, "rgba(255,255,255,0)");
    g.fillStyle = shine; g.fillRect(0, 0, W, H);
  }
  function frame(now) {
    raf = 0;
    var dt = Math.min(64, now - last || 16), more = measure(dt), want = mode === "yours" ? 1 : 0;
    last = now;
    if (focus !== want) { focus = calm.matches || Math.abs(want - focus) < 0.02 ? want : focus + (want - focus) * Math.min(1, dt / 70); more = true; }
    if (locked && reveal < 1) { reveal = calm.matches ? 1 : Math.min(1, reveal + dt / 800); more = true; }
    draw();
    if (more || (playing && !calm.matches)) wake();
  }
  function wake() { if (!raf) raf = requestAnimationFrame(frame); }
  function size() {
    var r = canvas.getBoundingClientRect(), d = Math.min(3, window.devicePixelRatio || 1);
    if (!r.width) return;
    W = r.width; H = r.height;
    canvas.width = Math.round(W * d); canvas.height = Math.round(H * d);
    g.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    if (!spec.length) measure(1000);
    draw();
  }

  /* ---------- knob ---------- */
  function setPos(p) {
    pos = Math.max(0, Math.min(1, p));
    var f = freq(), text = hz(f);
    turn.style.transform = "rotate(" + (-SWEEP / 2 + pos * SWEEP) + "deg)";
    pill.textContent = text;
    knob.setAttribute("aria-valuenow", Math.round(f));
    knob.setAttribute("aria-valuetext", text);
    apply(false);
    wake();
  }
  function touch() {
    if (!touched) { touched = true; grid.classList.add("touched"); }
    if (!playing && !wanted && !heard) say("Press play to hear it move.");
  }
  var dragId = null, dragY = 0;
  knob.addEventListener("pointerdown", function (e) {
    if (locked || dragId !== null || (e.pointerType === "mouse" && e.button !== 0)) return;
    e.preventDefault();
    knob.focus({ preventScroll: true });
    dragId = e.pointerId;
    dragY = e.clientY;
    try { knob.setPointerCapture(dragId); } catch (x) {}
    grid.classList.add("held");
  });
  knob.addEventListener("pointermove", function (e) {
    if (e.pointerId !== dragId || locked) return;
    var dy = dragY - e.clientY;
    if (!dy) return;
    dragY = e.clientY;
    touch();
    setPos(pos + dy / TRAVEL * (e.shiftKey ? 0.2 : 1));
  });
  ["pointerup", "pointercancel", "lostpointercapture"].forEach(function (n) {
    knob.addEventListener(n, function (e) { if (e.pointerId === dragId) { dragId = null; grid.classList.remove("held"); } });
  });
  knob.addEventListener("keydown", function (e) {
    var oct = 1 / Math.log2(FMAX / FMIN), by = { ArrowUp: oct / 12, ArrowRight: oct / 12, ArrowDown: -oct / 12, ArrowLeft: -oct / 12, PageUp: oct / 2, PageDown: -oct / 2, Home: -1, End: 1 }[e.key];
    if (by === undefined || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    if (locked) return;
    touch();
    setPos(pos + by);
  });

  /* ---------- the round ---------- */
  function pick() {
    var pool = SECRETS.filter(function (s) { return s !== secret; });
    secret = pool[Math.floor(Math.random() * pool.length)];
  }
  function setMode(m) {
    mode = m;
    note.textContent = NOTES[m];
    document.querySelectorAll('input[name="k-mode"]').forEach(function (r) { r.checked = r.value === m; });
    apply(false);
    wake();
  }
  function lockIn() {
    if (!heard) return say("Press play first. This one is answered by ear.");
    if (!touched) return say("Turn the knob first, then lock it in.");
    locked = true;
    if (dragId !== null) { dragId = null; grid.classList.remove("held"); }
    var off = Math.log2(freq() / secret.f), d = Math.abs(off), shown = d.toFixed(1);
    // The app's white belt score: a tolerance of one octave, 60 to pass.
    var pts = Math.round(100 * Math.pow(2, -Math.pow(Math.max(0, d - 0.25), 1.5)));
    $("k-word").textContent = pts >= 95 ? "Exact" : pts >= 80 ? "Clean" : pts >= 60 ? "Close" : "Not yet";
    $("k-score").textContent = pts + " / 100";
    $("k-truth").textContent = "+9 dB at " + hz(secret.f) + ". " + (shown === "0.0" ? "You landed right on it." : "You were " + shown + " octaves " + (off > 0 ? "too high." : "too low."));
    $("k-cue").textContent = secret.cue + " Flip between Target and Dry to hear it.";
    result.hidden = false;
    grid.dataset.state = "result";
    knob.setAttribute("aria-disabled", "true");
    lock.textContent = "Try another";
    say("");
    reveal = 0;
    wake();
    // Keep the glass and the verdict on screen together, as far as the screen allows.
    var plate = document.querySelector(".plate").getBoundingClientRect(), need = $("k-truth").getBoundingClientRect().bottom + 20 - window.innerHeight, by = 0;
    if (need > 0) by = Math.max(need, plate.top - 76); else if (plate.top < 68 && result.getBoundingClientRect().top > plate.bottom) by = Math.max(plate.top - 76, need);
    if (by) window.scrollBy({ top: by, behavior: calm.matches ? "auto" : "smooth" });
  }
  function again() {
    pick();
    locked = touched = false;
    reveal = 0;
    result.hidden = true;
    grid.dataset.state = "play";
    grid.classList.remove("touched");
    knob.removeAttribute("aria-disabled");
    lock.textContent = "Lock it in";
    say("");
    if (playing) { // duck, swap, return, so the new spot never slides past
      fadeTo(0, 0.012);
      setTimeout(function () { restart(); apply(true); if (playing) fadeTo(1, 0.02); }, 90);
    } else { restart(); apply(true); }
    var plate = document.querySelector(".plate"), top = plate.getBoundingClientRect().top;
    if (top < 60) plate.scrollIntoView({ block: "start", behavior: calm.matches ? "auto" : "smooth" });
  }
  function restart() { setMode("yours"); setPos(START); }

  lock.addEventListener("click", function () { if (locked) again(); else lockIn(); });
  play.addEventListener("click", function () { if (wanted) pause(); else start(); });
  document.querySelectorAll('input[name="k-mode"]').forEach(function (r) { r.addEventListener("change", function () { if (r.checked) setMode(r.value); }); });
  document.addEventListener("visibilitychange", function () { if (document.hidden && wanted) pause(); });

  /* ---------- set up ---------- */
  var ticks = "";
  for (var i = 0; i <= 30; i++) {
    var a = (-SWEEP / 2 + i * 9 - 90) * Math.PI / 180, major = i % 5 === 0, r1 = 55.25 + (major ? 6.5 : 3.8);
    ticks += '<path class="' + (major ? "major" : "") + '" d="M' + (65 + 55.25 * Math.cos(a)).toFixed(2) + " " + (65 + 55.25 * Math.sin(a)).toFixed(2) + "L" + (65 + r1 * Math.cos(a)).toFixed(2) + " " + (65 + r1 * Math.sin(a)).toFixed(2) + '"/>';
  }
  $("k-ticks").innerHTML = ticks;
  pick();
  restart();
  size();
  if (window.ResizeObserver) new ResizeObserver(size).observe(canvas); else window.addEventListener("resize", size);
  if (window.IntersectionObserver) {
    var near = new IntersectionObserver(function (es) { if (es.some(function (e) { return e.isIntersecting; })) { near.disconnect(); prefetch(); } }, { rootMargin: "300px" });
    near.observe(canvas);
  }
})();
