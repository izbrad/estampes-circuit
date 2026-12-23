// Checks glue.js's `own` guard, its stale-voltage rule and its report rate without a host: a fake estampes channel and a fake CircuitJS1 API (test only).
// Usage: node glue-guard-test.mjs [path to glue.js, default ui-src/glue.js]
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const src = readFileSync(process.argv[2] ?? new URL("./ui-src/glue.js", import.meta.url), "utf8");

function setup() {
  let now = 1_000_000, tick = null;
  const timers = [];
  const handlers = {}, reports = [], imports = [];
  const sim = { text: "", running: true,
    exportCircuit() { return this.text; }, isRunning() { return this.running; }, getTime() { return 0.1; }, getElements() { return [{ getType: () => "LabeledNodeElm", getLabelName: () => "OUT", getVoltage: () => this.volts }]; }, volts: 5, error: false,
    setSimRunning(on) { if (on && this.error) return; this.running = on; },
    importCircuit(t) { imports.push(t); this.text = t; } };
  const estampes = { on(n, f) { handlers[n] = f; }, ready() {}, report(d) { reports.push(d); } };
  // A canvas that CircuitJS1 draws its messages on: 400 px high at a scale of 2.
  function CanvasRenderingContext2D() { this.canvas = { height: 800 }; }
  Object.assign(CanvasRenderingContext2D.prototype, { fillText() {}, getTransform: () => ({ d: 2 }) });
  const window = { CanvasRenderingContext2D }, canvas = new CanvasRenderingContext2D();
  const draw = (text, x = 10, y = 390) => canvas.fillText(text, x, y);
  const ctx = { window, estampes, document: { getElementById: () => null }, Date: { now: () => now },
    setInterval: (f) => { tick = f; }, setTimeout: (f, ms) => timers.push(f), Math, Number, String, isFinite };
  vm.runInNewContext(src, ctx);
  window.oncircuitjsloaded(sim);
  const flush = () => { while (timers.length) timers.shift()(); };
  const check = (advanceMs = 3000) => { now += advanceMs; tick(); };
  // What the simulator does in one display update (UIManager.updateCircuit): while running it analyzes an edited circuit and steps; stopped, it only draws.
  const frame = (edited = false, volts = sim.volts) => { if (sim.running) { if (edited) sim.onanalyze?.(sim); sim.volts = volts; sim.ontimestep?.(sim); } sim.onupdate?.(sim); };
  return { handlers, reports, imports, sim, flush, check, frame, draw };
}
const rec = (text) => ({ title: "T", format: "circuitjs-xml", text, report: { basedOnRevision: 1, running: true, time: 0, nodes: [] } });

const results = [];
const test = (name, fn) => { try { fn(); results.push(["ok  ", name]); } catch (e) { results.push(["FAIL", name + ": " + e.message]); } };

test("own change carrying the frame's own report: not reloaded", () => {
  const h = setup();
  h.handlers.init({ revision: 1, data: rec("A") }); h.flush();
  h.sim.text = "B"; h.frame(true); h.check();                     // the person edits -> report B
  assert.equal(h.reports.at(-1).text, "B");
  h.handlers.changed({ revision: 2, own: true, data: rec("B") });
  assert.deepEqual(h.imports, ["A"]);              // only the initial load
});

test("own change carrying someone else's text (the #220 race): reloaded", () => {
  const h = setup();
  h.handlers.init({ revision: 1, data: rec("A") }); h.flush();
  h.sim.text = "B"; h.frame(true); h.check();                     // report B (refused as stale on the server)
  h.handlers.changed({ revision: 2, own: true, data: rec("ASSISTANT") }); h.flush();
  assert.deepEqual(h.imports, ["A", "ASSISTANT"]);
  h.check(31000);                                  // next report must carry the assistant's text and the new revision
  const last = h.reports.at(-1);
  assert.equal(last.text, "ASSISTANT"); assert.equal(last.report.basedOnRevision, 2);
});

test("two reports before the first is confirmed: the older own text is not reloaded", () => {
  const h = setup();
  h.handlers.init({ revision: 1, data: rec("A") }); h.flush();
  h.sim.text = "B"; h.frame(true); h.check();
  h.sim.text = "C"; h.frame(true); h.check();
  h.handlers.changed({ revision: 2, own: true, data: rec("B") });
  assert.deepEqual(h.imports, ["A"]);
  assert.equal(h.sim.text, "C");                   // the newer edit stays in the simulator
});

test("outside change (own false): reloaded, as before", () => {
  const h = setup();
  h.handlers.init({ revision: 1, data: rec("A") }); h.flush();
  h.handlers.changed({ revision: 2, own: false, data: rec("X") });
  assert.deepEqual(h.imports, ["A", "X"]);
});

test("own change before the frame ever reported: handled as outside", () => {
  const h = setup();
  h.handlers.init({ revision: 1, data: rec("A") }); h.flush();
  h.handlers.changed({ revision: 2, own: true, data: rec("X") });
  assert.deepEqual(h.imports, ["A", "X"]);
});

const started = () => { const h = setup(); h.handlers.init({ revision: 1, data: rec("10k") }); h.frame(true, 5); h.flush(); return h; };
const volts = (h) => Array.from(h.reports.at(-1).report.nodes, (n) => n.volts); // copied: the array comes from the vm context

test("running: voltages are reported, also after an edit", () => {
  const h = started();
  h.check(31000); assert.deepEqual(volts(h), [5]);
  h.sim.text = "30k"; h.frame(true, 7.5); h.check();
  assert.equal(h.reports.at(-1).text, "30k"); assert.deepEqual(volts(h), [7.5]);
});

test("stopped without an edit: the voltages stay in the report", () => {
  const h = started();
  h.sim.running = false; h.frame(); h.check();
  assert.equal(h.reports.at(-1).report.running, false); assert.deepEqual(volts(h), [5]);
});

test("edited while stopped: the new circuit is stored without the old voltages, which return after RUN", () => {
  const h = started();
  h.sim.running = false; h.frame(); h.check();
  h.sim.text = "30k"; h.frame(); h.check();
  assert.equal(h.reports.at(-1).text, "30k"); assert.deepEqual(volts(h), []);
  h.sim.running = true; h.frame(true, 7.5); h.check();
  assert.deepEqual(volts(h), [7.5]);
});

test("edited while stopped and changed back: the voltages fit again", () => {
  const h = started();
  h.sim.running = false; h.frame(); h.check();
  h.sim.text = "30k"; h.frame(); h.check(); assert.deepEqual(volts(h), []);
  h.sim.text = "10k"; h.frame(); h.check(); assert.deepEqual(volts(h), [5]);
});

test("RUN seen before the first step: no voltages, then a prompt report with them", () => {
  const h = started();
  h.sim.running = false; h.frame(); h.check();
  h.sim.text = "30k"; h.frame(); h.check();
  h.sim.running = true; h.sim.onanalyze?.(h.sim); h.check(); assert.deepEqual(volts(h), []);
  const n = h.reports.length;
  h.frame(false, 7.5); h.check();
  assert.equal(h.reports.length, n + 1); assert.deepEqual(volts(h), [7.5]);
});

test("stopped and edited: nothing is reported again while nothing changes", () => {
  const h = started();
  h.sim.running = false; h.frame(); h.check();
  h.sim.text = "30k"; h.frame(); h.check();
  const n = h.reports.length;
  for (let i = 0; i < 20; i++) { h.frame(); h.check(); }
  assert.equal(h.reports.length, n);
});

// A running circuit with a capacitor: its state is in the export, so the text differs at every check.
const drift = (h, checks) => { for (let i = 0; i < checks; i++) { h.sim.text = h.sim.text.split("#")[0] + "#" + h.sim.volts; h.frame(false, h.sim.volts + 0.01); h.check(); } };

test("running with changing simulation state: one report per 30 s, not one per check", () => {
  const h = started(); h.reports.length = 0;
  drift(h, 30); // 90 s
  assert.equal(h.reports.length, 3);
  assert.equal(h.reports.at(-1).report.nodes.length, 1);
});

test("running with changing simulation state: an edit is still reported at the next check", () => {
  const h = started(); drift(h, 2); h.reports.length = 0;
  h.sim.text = "30k#x"; h.frame(true, 7.5); h.check();
  assert.equal(h.reports.length, 1); assert.equal(h.reports[0].text, "30k#x"); assert.deepEqual(volts(h), [7.5]);
  drift(h, 5); assert.equal(h.reports.length, 1);
});

test("running with changing simulation state: Stop is reported at the next check, with voltages", () => {
  const h = started(); drift(h, 2); h.reports.length = 0;
  h.sim.running = false; h.frame(); h.check();
  assert.equal(h.reports.length, 1); assert.equal(h.reports[0].report.running, false); assert.equal(volts(h).length, 1);
});

test("a change that needs no analysis while running: stored with the next 30 s report", () => {
  const h = started(); h.reports.length = 0;
  h.sim.text = "10k option"; h.frame(); h.check(); assert.equal(h.reports.length, 0);
  h.frame(); h.check(28000); assert.equal(h.reports.at(-1).text, "10k option");
});

test("an edit made while running that cannot be solved: stored without voltages, and they return once it runs", () => {
  const h = started(); h.check(31000); h.reports.length = 0;
  h.sim.text = "loop"; h.sim.error = true; h.sim.running = false; h.frame(); h.check(); // it stops by itself, without an analysis
  assert.equal(h.reports.at(-1).text, "loop"); assert.equal(h.reports.at(-1).report.running, false); assert.deepEqual(volts(h), []);
  const n = h.reports.length;
  for (let i = 0; i < 5; i++) { h.frame(); h.check(); }
  assert.equal(h.reports.length, n); assert.equal(h.sim.running, false);
  h.sim.text = "fixed"; h.sim.error = false; h.frame(); h.check(); assert.deepEqual(volts(h), []);
  h.sim.running = true; h.frame(true, 6); h.check(); assert.deepEqual(volts(h), [6]);
});

test("Stop by the person: the simulator stays stopped", () => {
  const h = started();
  h.sim.running = false; h.frame(); assert.equal(h.sim.running, false);
  h.check(); h.frame(); assert.equal(h.sim.running, false); assert.deepEqual(volts(h), [5]);
});

const problem = (h) => h.reports.at(-1).report.problem;

test("stopped by itself with a message: the reason is in the report, and gone once it runs", () => {
  const h = started();
  h.sim.error = true; h.sim.running = false; h.draw("max current exceeded"); h.frame(); h.check();
  assert.equal(problem(h), "max current exceeded"); assert.deepEqual(volts(h), []);
  const n = h.reports.length;
  for (let i = 0; i < 5; i++) { h.draw("max current exceeded"); h.frame(); h.check(); }
  assert.equal(h.reports.length, n);
  h.sim.text = "fixed"; h.sim.error = false; h.sim.running = true; h.frame(true, 6); h.check();
  assert.equal("problem" in h.reports.at(-1).report, false); assert.deepEqual(volts(h), [6]);
});

test("stopped by itself, message not found: the stop is still reported", () => {
  const h = started();
  h.sim.error = true; h.sim.running = false; h.frame(); h.check();
  assert.equal(problem(h), "the simulator stopped on an error");
  const n = h.reports.length;
  for (let i = 0; i < 5; i++) { h.frame(); h.check(); }
  assert.equal(h.reports.length, n);
});

test("bad connections: reported soon after loading, once, with the voltages", () => {
  const h = started();
  for (let i = 0; i < 5; i++) { h.draw("2 bad connections", 300, 380); h.frame(); h.check(); }
  assert.equal(h.reports.length, 1); assert.equal(problem(h), "2 bad connections"); assert.deepEqual(volts(h), [5]);
});

test("a problem that is already stored: not reported again after a reload of the panel", () => {
  const h = setup(), data = rec("A"); data.report.problem = "1 bad connection";
  h.handlers.init({ revision: 1, data }); h.flush();
  h.draw("1 bad connection", 300, 380); h.frame(); h.check();
  assert.equal(h.reports.length, 0);
});

test("other text on the canvas, and Stop by the person: no problem", () => {
  const h = started();
  h.draw("t = 1 s", 300, 380); h.draw("a label", 10, 100);
  h.sim.running = false; h.draw("a label", 10, 100); h.frame(); h.check();
  assert.equal("problem" in h.reports.at(-1).report, false); assert.deepEqual(volts(h), [5]);
});

for (const [s, n] of results) console.log(s, n);
process.exit(results.some(([s]) => s === "FAIL") ? 1 : 0);
