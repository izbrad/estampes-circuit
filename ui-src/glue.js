// Glue between CircuitJS1 and Estampes (estampes.ui/1, window.estampes, provided by the host).
// Runs inside the sandboxed frame before CircuitJS1 starts. It only uses the documented channel:
//   init / changed  -> load the stored circuit into the simulator
//   report          -> keep the circuit (when the person edited it) and a small simulator report
// Nothing here reaches the network or the widget; the frame's CSP would block it anyway.
(function () {
  "use strict";
  var MAX_TEXT = 20000;        // the model's limit for `text`
  var MAX_NODES = 16;          // the model's limit for `report.nodes`
  var CHECK_MS = 3000;         // how often the frame looks for an edit
  var RUNNING_REPORT_MS = 30000; // while running and unedited, refresh the report at most this often

  var sim = null;              // the CircuitJS1 API, once it has started
  var hasInit = false;
  var revision = null;         // revision of the stored instance the frame last heard about
  var record = null;           // the stored value the frame last heard about
  var lastKey = null;          // export + running at the last load or report
  var lastRunning = null;      // whether it ran at the last load or report
  var lastReportAt = 0;
  var loading = false;
  var reported = [];           // texts of the last few reports, newest last (see the `own` check in "changed")
  var REPORTED_KEEP = 4;
  // Node voltages are only those of the circuit the simulator last calculated. After an edit while it is stopped it still holds
  // the old ones (#220), so they are left out of the report until it has calculated the new circuit.
  var stepped = false;         // a time step has finished since the circuit was last analyzed
  var solvedText = null;       // while stopped: the export the held voltages belong to; null while running
  var voltagesLeftOut = false; // the last report had no voltages for that reason
  // The export also holds simulation state (a capacitor's voltage, a gate's output), so while running its text changes without an
  // edit. CircuitJS1 analyzes the circuit again after an edit and not for such a change, which tells the two apart.
  var analyzed = false;        // analyzed since the last load or report
  // What CircuitJS1 says is wrong: why it stopped by itself ("max current exceeded"), or "2 bad connections". Its JavaScript interface
  // has no call for this; it only draws the text on its canvas, so it is read there. If the text is not found, a stop on an error is
  // still reported, without the reason.
  var MAX_PROBLEM = 120;       // the model's limit for `report.problem`
  var drawnStop = "", drawnBad = ""; // seen since the last display update
  var errorStop = false;       // stopped on an error, and not run since
  var problem = "";            // as of the last display update
  var lastProblem = "";        // in the last report

  function atBottom(context, y) {
    try { return Math.abs(context.canvas.height - (y + 10) * context.getTransform().d) < 2; } catch (e) { return false; }
  }

  function watchText() {
    var proto = window.CanvasRenderingContext2D && window.CanvasRenderingContext2D.prototype;
    if (!proto || !proto.fillText) return;
    var fillText = proto.fillText;
    proto.fillText = function (text, x, y) {
      if (/^\d+ bad connections?$/.test(text)) drawnBad = text;
      // CircuitJS1 draws the reason for a stop at the bottom left (UIManager.drawBottomArea) and nothing else there.
      else if (x === 10 && sim && !sim.isRunning() && atBottom(this, y)) drawnStop = String(text);
      return fillText.apply(this, arguments);
    };
  }

  function note(text, kind) {
    var el = document.getElementById("est-note");
    if (!el) return;
    el.textContent = text || "";
    el.setAttribute("data-kind", kind || "");
    el.style.display = text ? "block" : "none";
  }

  function keyOf() {
    return sim.exportCircuit() + "|" + (sim.isRunning() ? "1" : "0");
  }

  function load(data) {
    if (!sim) return; // loaded once the simulator starts
    if (!data || typeof data.text !== "string") {
      note("No circuit is bound to this view yet. Ask the assistant to create one (create_circuit), then reload the view.", "error");
      return;
    }
    loading = true;
    errorStop = false;
    problem = lastProblem = (data.report && data.report.problem) || ""; // a problem already stored is not reported again
    try {
      sim.importCircuit(data.text, false);
    } catch (e) {
      loading = false;
      note("Could not load the stored circuit: " + (e && e.message ? e.message : e), "error");
      return;
    }
    note("");
    // What the simulator holds right after loading is the baseline, so loading alone is not reported as an edit
    // (an old-format circuit comes back from exportCircuit as XML).
    setTimeout(function () {
      loading = false;
      try { lastKey = keyOf(); } catch (e) { lastKey = null; }
      lastRunning = !!sim.isRunning();
      analyzed = false;
      lastReportAt = Date.now();
    }, 500);
  }

  function round(v) { return Math.round(v * 10000) / 10000; }

  function nodes() {
    var out = [], seen = {};
    var els = [];
    try { els = sim.getElements() || []; } catch (e) { return out; }
    for (var i = 0; i < els.length && out.length < MAX_NODES; i++) {
      var el = els[i];
      try {
        if (el.getType() !== "LabeledNodeElm") continue;
        var name = String(el.getLabelName() || "").slice(0, 24);
        var v = el.getVoltage(0);
        if (!name || seen[name] || typeof v !== "number" || !isFinite(v)) continue;
        seen[name] = true;
        out.push({ name: name, volts: Math.max(-1000000, Math.min(1000000, round(v))) });
      } catch (e) { /* an element without those methods is skipped */ }
    }
    return out;
  }

  // CircuitJS1 stops by itself on an error, for example a circuit it cannot solve, and then refuses to run. The voltages it
  // holds then may be those of the circuit before the edit. Called while stopped; leaves the simulator stopped.
  function stoppedOnError() {
    sim.setSimRunning(true);
    if (!sim.isRunning()) return true;
    sim.setSimRunning(false);
    return false;
  }

  // CircuitJS1 hooks (documented in its js-interface.html). It analyzes a circuit only while running, so an edit made
  // while stopped calls none of these except onupdate.
  function watchSteps() {
    sim.onanalyze = function () { stepped = false; analyzed = true; errorStop = false; };
    sim.ontimestep = function () { stepped = true; solvedText = null; };
    sim.onupdate = function () { // after the drawing
      holdSolved();
      problem = (drawnStop || (errorStop ? "the simulator stopped on an error" : drawnBad)).slice(0, MAX_PROBLEM);
      drawnStop = drawnBad = "";
    };
    function holdSolved() {
      if (!stepped || solvedText !== null || sim.isRunning()) return;
      if (stoppedOnError()) { stepped = false; errorStop = true; return; }
      try { solvedText = sim.exportCircuit(); } catch (e) { /* tried again at the next update */ }
    }
  }

  function voltagesCurrent(text, running) {
    return running ? stepped : solvedText !== null && solvedText === text;
  }

  function check() {
    if (!sim || !hasInit || !record || loading || revision === null) return;
    var text, running, key;
    try { text = sim.exportCircuit(); running = !!sim.isRunning(); } catch (e) { return; }
    key = text + "|" + (running ? "1" : "0");
    var now = Date.now();
    // A change that needs no analysis (a display option) made while running is stored with the next 30 s report, or at Stop.
    var edited = key !== lastKey && (!running || analyzed || running !== lastRunning);
    var current = voltagesCurrent(text, running);
    var refresh = (running && now - lastReportAt >= RUNNING_REPORT_MS) || (voltagesLeftOut && current) || problem !== lastProblem;
    if (!edited && !refresh) return;
    if (text.length > MAX_TEXT) {
      note("This circuit is " + text.length + " characters; Estampes keeps at most " + MAX_TEXT + ", so this change is not saved.", "error");
      lastKey = key;
      lastRunning = running;
      analyzed = false;
      return;
    }
    var time = 0;
    try { time = Math.max(0, Math.min(1000000, Number(sim.getTime()) || 0)); } catch (e) { time = 0; }
    var report = { basedOnRevision: revision, running: running, time: time, nodes: current ? nodes() : [] };
    if (problem) report.problem = problem;
    estampes.report({ title: record.title, format: "circuitjs-xml", text: text, report: report });
    lastProblem = problem;
    voltagesLeftOut = !current;
    if (reported[reported.length - 1] !== text) {
      reported.push(text);
      if (reported.length > REPORTED_KEEP) reported.shift();
    }
    lastKey = key;
    lastRunning = running;
    analyzed = false;
    lastReportAt = now;
  }

  estampes.on("init", function (m) {
    hasInit = true;
    revision = m.revision;
    record = m.data;
    load(record);
  });

  estampes.on("changed", function (m) {
    revision = m.revision;
    record = m.data;
    // This frame's own report: the simulator already holds it. A second line of defence besides the host's own
    // check (#220, fixed in Estampes #303): `own` is trusted only when the stored text is one this frame reported
    // recently; any other text is handled as an outside change, so the frame never keeps an old circuit while
    // believing it is current (its next report would overwrite the outside change).
    if (m.own && record && reported.indexOf(record.text) !== -1) return;
    // Changed elsewhere (the assistant saved a new circuit): load it unless the simulator already shows the same text.
    if (!sim) return;
    var current = null;
    try { current = sim.exportCircuit(); } catch (e) { current = null; }
    if (!record || record.text !== current) load(record);
    else { try { lastKey = keyOf(); } catch (e) { lastKey = null; } }
  });

  window.oncircuitjsloaded = function (api) {
    sim = api;
    watchSteps();
    if (hasInit) load(record);
  };

  watchText();
  setInterval(check, CHECK_MS);
  estampes.ready();
})();
