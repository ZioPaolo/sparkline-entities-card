const { JSDOM } = require("jsdom");
const fs = require("fs");
const assert = require("assert");

const code = fs.readFileSync(process.argv[2], "utf8");
const dom = new JSDOM(`<!DOCTYPE html><body></body>`, { runScripts: "outside-only", pretendToBeVisual: true });
const w = dom.window;
w.eval(code);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); passed++; console.log("  ✓ " + msg); };

/* ---- simulated Home Assistant server ---- */
function makeConnection() {
  const conn = {
    subs: [],            // active subscriptions
    requests: [],        // every message sent
    listeners: {},
    unsubCount: 0,
    async subscribeMessage(cb, params, opts) {
      this.requests.push({ params, opts });
      if (params.entity_ids.some((id) => !/^[a-z0-9_]+\.[a-z0-9_]+$/.test(id))) {
        throw { code: "invalid_entity_ids" };
      }
      const sub = { cb, params, active: true };
      this.subs.push(sub);
      // like the server: first the result, then the history as an event
      setTimeout(() => sub.active && cb(this.initialFor(params)), 5);
      setTimeout(() => sub.active && cb({ states: {} }), 10); // empty "end of history" message
      return async () => { sub.active = false; this.unsubCount++; };
    },
    addEventListener(t, f) { (this.listeners[t] ||= []).push(f); },
    removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== f); },
    fire(t) { (this.listeners[t] || []).forEach((f) => f()); },
    push(entity, s, luSec) {
      for (const sub of this.subs) if (sub.active && sub.params.entity_ids.includes(entity)) sub.cb({ states: { [entity]: [{ s, lu: luSec }] } });
    },
    history: {},
    initialFor(params) {
      const states = {};
      for (const id of params.entity_ids) if (this.history[id]) states[id] = this.history[id];
      return { states, start_time: 0, end_time: 0 };
    },
  };
  return conn;
}

const now = () => Date.now() / 1000;
function makeHass(conn, states) {
  return {
    connection: conn,
    config: { components: ["history", "recorder"] },
    language: "it",
    locale: { language: "it" },
    states,
    // like Home Assistant: formatEntityState(stateObj, state?) formats any value of that entity
    formatEntityState: (st, state = st.state) => (state === "unavailable" ? "Non disponibile" : `${String(state).replace(".", ",")} °C`),
  };
}
const stateObj = (id, state, name) => ({
  entity_id: id, state, last_updated: new Date(Date.now() - 5 * 60000).toISOString(),
  attributes: { friendly_name: name, unit_of_measurement: "°C", device_class: "temperature" },
});

(async () => {
  console.log("Card");
  const conn = makeConnection();
  const t0 = now();
  // history: one point 30 hours ago (outside the window), then values in the last 24h
  conn.history["sensor.sala"] = [
    { s: "18.0", lu: t0 - 30 * 3600 },
    { s: "18.5", lu: t0 - 20 * 3600 },
    { s: "19.8", lu: t0 - 10 * 3600 },
    { s: "19.1", lu: t0 - 2 * 3600 },
  ];
  conn.history["sensor.cucina"] = [
    { s: "19.0", lu: t0 - 23 * 3600 },
    { s: "unavailable", lu: t0 - 12 * 3600 },
    { s: "19.4", lu: t0 - 6 * 3600 },
    { s: "19.6", lu: t0 - 1 * 3600 },
  ];
  // sensor with many points, to test downsampling
  conn.history["sensor.garage"] = Array.from({ length: 5000 }, (_, i) => ({ s: String(15 + Math.sin(i / 100)), lu: t0 - 24 * 3600 + i * 17 }));

  const states = {
    "sensor.sala": stateObj("sensor.sala", "19.1", "Sala"),
    "sensor.cucina": stateObj("sensor.cucina", "19.6", "Cucina"),
    "sensor.garage": stateObj("sensor.garage", "15.2", "Garage"),
  };
  const card = w.document.createElement("sparkline-entities-card");
  card.setConfig({
    title: "Temperatura",
    refresh_minutes: 5, // old option: must be ignored
    show_extremes: true,
    entities: [
      { entity: "sensor.sala", name: "Sala" },
      { entity: "sensor.camera", name: "Camera" },          // does not exist
      { entity: "sensor.cucina" },
      { entity: "sensor.garage", color: "red" },
      { entity: "Sensor.Non Valido" },                       // invalid ID
    ],
  });
  card.hass = makeHass(conn, states);
  ok(conn.requests.length === 0, "no subscription until the card is on the page");
  w.document.body.appendChild(card);
  await sleep(30);

  ok(conn.requests.length === 1, "a single subscription for all entities");
  const p = conn.requests[0].params;
  ok(p.type === "history/stream" && p.minimal_response && p.no_attributes && p.significant_changes_only, "history/stream parameters match the built-in cards");
  ok(!p.end_time, "no end_time: the stream stays live");
  ok(conn.requests[0].opts.resubscribe === false, "library auto-resubscribe disabled (handled manually)");
  ok(!p.entity_ids.includes("Sensor.Non Valido"), "invalid ID left out of the request");
  ok(p.entity_ids.includes("sensor.camera"), "missing but valid entity included (the server accepts it)");
  const startAge = (Date.now() - new Date(p.start_time).getTime()) / 3600000;
  ok(Math.abs(startAge - 24) < 0.01, "24-hour window");

  const root = card.shadowRoot;
  const rows = root.querySelectorAll(".row");
  ok(rows.length === 5, "5 rows");
  ok(root.querySelector(".card-header").textContent === "Temperatura", "title");
  const sala = rows[0];
  ok(sala.querySelector(".graph svg path"), "Sala graph drawn");
  ok(sala.querySelector(".extremes .max").textContent.includes("19,8"), "Sala maximum 19,8");
  ok(sala.querySelector(".extremes .min").textContent.includes("18,0"), "Sala minimum 18,0 (value at window start)");
  ok(rows[1].querySelector(".secondary").textContent.includes("sensor.camera"), "Camera: shows the missing ID");
  ok(!rows[1].querySelector(".graph svg"), "Camera: no graph");
  ok(rows[1].classList.contains("notfound") && rows[1].querySelector(".secondary").title.includes("sensor.camera"), "Camera: 'not found' row marked, full text on hover");
  const cucinaLine = rows[2].querySelector(".graph svg path[stroke-width]").getAttribute("d");
  ok((cucinaLine.match(/M/g) || []).length === 2, "Cucina: line breaks where it was unavailable");
  const garageLine = rows[3].querySelector(".graph svg path[stroke-width]").getAttribute("d");
  const garagePts = (garageLine.match(/[ML]/g) || []).length;
  ok(garagePts <= 130 && garagePts > 50, `Garage: 5000 points downsampled to ${garagePts}`);
  ok([...rows[3].querySelectorAll("linearGradient[gradientUnits] stop")].every((st) => st.getAttribute("style").includes("--red-color")), "per-row color");
  const xs = [...sala.querySelector(".graph svg path[stroke-width]").getAttribute("d").matchAll(/[ML]([\d.]+),/g)].map((m) => +m[1]);
  ok(xs[0] === 0 && Math.abs(xs[xs.length - 1] - 100) < 0.01, "graph spans from window start to now");
  ok(xs.every((x, i) => i === 0 || x >= xs[i - 1]), "points in time order");

  // live value
  conn.push("sensor.sala", "21.3", now());
  await sleep(40); // redraws are grouped per frame
  ok(sala.querySelector(".extremes .max").textContent.includes("21,3"), "new value from the stream: maximum updated live");

  // hass update without entity changes: no new subscriptions
  card.hass = makeHass(conn, { ...states });
  await sleep(5);
  ok(conn.requests.length === 1, "hass updates do not create new subscriptions");

  // reconnection
  conn.fire("ready");
  await sleep(30);
  ok(conn.requests.length === 2, "resubscribes after a reconnection");
  ok(conn.unsubCount === 0, "(the old subscription is already closed by the server)");

  // cosmetic config change: no new subscription
  card.setConfig({ title: "Temp", entities: [{ entity: "sensor.sala" }, { entity: "sensor.camera" }, { entity: "sensor.cucina" }, { entity: "sensor.garage" }, { entity: "Sensor.Non Valido" }] });
  await sleep(30);
  ok(conn.requests.length === 2, "title/name change: subscription kept");
  ok(card.shadowRoot.querySelector(".row .graph svg"), "graph still present after the title change");

  // entity change: old one cancelled, new one created
  card.setConfig({ entities: [{ entity: "sensor.sala" }] });
  await sleep(30);
  ok(conn.requests.length === 3 && conn.unsubCount === 1, "entity change: old subscription cancelled, new one created");
  ok(conn.listeners.ready.length === 1, "a single reconnection listener active");

  // removal from the page
  card.remove();
  await sleep(10);
  ok(conn.unsubCount === 2, "removed from the page: subscription cancelled");
  ok((conn.listeners.ready || []).length === 0, "removed from the page: reconnection listener removed");
  const before = conn.requests.length;
  conn.fire("ready");
  await sleep(20);
  ok(conn.requests.length === before, "no resubscription after removal");

  // re-insertion
  w.document.body.appendChild(card);
  await sleep(30);
  ok(conn.requests.length === before + 1, "back on the page: resubscribes");
  card.remove();
  await sleep(10);

  // history not loaded yet (Home Assistant restarting)
  const conn2 = makeConnection();
  const card2 = w.document.createElement("sparkline-entities-card");
  card2.setConfig({ entities: ["sensor.sala"] });
  const h2 = makeHass(conn2, states);
  h2.config = { components: [] };
  card2.hass = h2;
  w.document.body.appendChild(card2);
  await sleep(10);
  ok(conn2.requests.length === 0, "history not loaded: no subscription");
  card2.hass = makeHass(conn2, states);
  await sleep(30);
  ok(conn2.requests.length === 1, "history loaded: subscribes");
  card2.remove();

  // server error
  const conn3 = makeConnection();
  conn3.subscribeMessage = async function () { this.requests.push({}); throw { code: "unknown_error" }; };
  const card3 = w.document.createElement("sparkline-entities-card");
  card3.setConfig({ entities: ["sensor.sala"] });
  card3.hass = makeHass(conn3, states);
  const origWarn = console.warn; console.warn = () => {};
  w.document.body.appendChild(card3);
  await sleep(10);
  card3.hass = makeHass(conn3, { ...states });
  card3.hass = makeHass(conn3, { ...states });
  await sleep(10);
  console.warn = origWarn;
  ok(conn3.requests.length === 1, "server error: no retry storm");
  ok(card3.shadowRoot.querySelectorAll(".row").length === 1, "server error: the card stays visible");
  card3.remove();

  // invalid configs
  const c4 = w.document.createElement("sparkline-entities-card");
  let threw = false; try { c4.setConfig({ entities: "x" }); } catch (e) { threw = true; }
  ok(threw, "entities not a list → error");
  threw = false; try { c4.setConfig({ entities: [{ name: "x" }] }); } catch (e) { threw = true; }
  ok(threw, "item without entity → error");
  c4.setConfig({ entities: [] });
  ok(c4.getGridOptions().rows === "auto" && c4.getGridOptions().columns === 12, "getGridOptions: automatic height");

  console.log("\nStream (merge logic)");
  // HistoryStream behavior with a 1-hour window
  const w2 = new JSDOM(`<body></body>`, { runScripts: "outside-only" }).window;
  w2.eval(code + "\nwindow.__t = { SparklineHistoryStream, SPARKLINE_TRANSLATIONS, sparklineSupportedLanguage, sparklineT, sparklineConfigForm, sparklineThresholds, sparklineThresholdColor };");
  const S = w2.__t.SparklineHistoryStream;
  const s = new S(1);
  const n = now();
  s.processMessage({ states: { a: [{ s: "1", lu: n - 7200 }, { s: "2", lu: n - 1800 }] } });
  const r1 = s.processMessage({ states: { a: [{ s: "3", lu: n }] } });
  ok(r1.a.length === 3 && Math.abs(r1.a[0].lu - (n - 3600)) < 2 && r1.a[0].s === "1", "expired value kept as window start");
  const r2 = s.processMessage({ states: { a: [{ s: "0", lu: n - 60 }] } });
  ok(r2.a.map((x) => x.s).join() === "1,2,0,3", "out-of-order values sorted");
  const r3 = s.processMessage({ states: {} });
  ok(r3 === r2, "empty message ignored");

  console.log("\nEditor (getConfigForm)");
  const Card = w.customElements.get("sparkline-entities-card");
  ok(typeof Card.getConfigForm === "function", "getConfigForm present");
  ok(Card.getConfigElement === undefined, "getConfigElement removed (it would take precedence)");
  ok(!w.customElements.get("sparkline-entities-card-editor"), "no custom editor registered");
  const form = Card.getConfigForm();
  const names = JSON.stringify(form.schema);
  ok(!names.includes("refresh") && !names.includes("hide_extremes") && names.includes('"show_extremes"'), "schema: show_extremes switch, no obsolete options");
  const entField = form.schema.find((f) => f.name === "entities");
  const obj = entField.selector.object;
  ok(obj.multiple === true && obj.reorder !== false, "entity list is multiple and reorderable");
  ok(obj.label_field === "entity" && obj.description_field === "name" && "entity" in obj.fields && "name" in obj.fields, "label_field and description_field point to existing fields");
  ok(obj.fields.entity.required === true, "entity required in every item");
  ok(form.computeLabel({ name: "hours" }) === "Hours to show" && form.computeHelper({ name: "hours" }).includes("24"), "labels and helpers (English page)");
  const throws = (cfg) => { try { form.assertConfig(cfg); return false; } catch (e) { return true; } };
  ok(!throws({ entities: [{ entity: "sensor.a" }] }), "normal config: visual editor available");
  ok(!throws({ entities: [{ entity: "sensor.a" }], refresh_minutes: 5 }), "old refresh_minutes: tolerated");
  ok(throws({ entities: ["sensor.a"] }), "items written as plain strings: back to YAML with a message");
  ok(!throws({ entities: [], show_extremes: true }), "show_extremes: visual editor available");
  ok(throws({ entities: [], hide_extremes: false }), "older hide_extremes: YAML with a message to replace it (the switch would look wrong)");

  console.log("\nMin/max compatibility");
  const mk = (cfg) => { const c = w.document.createElement("sparkline-entities-card"); c.setConfig(cfg); c.hass = makeHass(makeConnection(), states); return !c.hasAttribute("no-extremes"); };
  const one = [{ entity: "sensor.sala" }];
  ok(mk({ entities: one }) === false, "default: hidden, like the other 'show_' options");
  ok(mk({ entities: one, show_extremes: true }) === true, "show_extremes: true shows them");
  ok(mk({ entities: one, hide_extremes: false }) === true, "older hide_extremes: false still shows them (existing dashboards)");
  ok(mk({ entities: one, hide_extremes: true }) === false, "older hide_extremes: true still hides them");
  ok(mk({ entities: one, show_extremes: false, hide_extremes: false }) === false, "both set: show_extremes wins");
  ok(Card.getStubConfig(makeHass(makeConnection(), states)).show_extremes === true, "new cards from the card picker start with them on");

  console.log("\nColor thresholds");
  const TH = w2.__t.sparklineThresholds;
  const TC = w2.__t.sparklineThresholdColor;
  ok(TH(undefined).length === 0 && TH(null).length === 0 && TH([]).length === 0, "no thresholds → empty list");
  let thErr = "";
  try { TH("red", "en"); } catch (e) { thErr = e.message; }
  ok(thErr === "'thresholds' must be a list", "thresholds not a list → error");
  const parsed = TH([{ from: 24, color: "red" }, { from: "19", color: "green" }, { color: "blue" }, { from: 10 }, null, { from: 0, color: "blue" }, { from: 24, color: "orange" }]);
  ok(JSON.stringify(parsed) === JSON.stringify([{ from: 0, color: "blue" }, { from: 19, color: "green" }, { from: 24, color: "orange" }]),
     "sorted, numeric strings accepted, incomplete items skipped, duplicate 'from' → last wins");
  ok(TC(parsed, -5) === undefined, "below the first threshold → no threshold color");
  ok(TC(parsed, 0) === "blue" && TC(parsed, 18.9) === "blue" && TC(parsed, 19) === "green" && TC(parsed, 30) === "orange", "\"from\" is inclusive");

  const thConn = makeConnection();
  thConn.history["sensor.sala"] = conn.history["sensor.sala"];   // 18.0 → 19.8, current 19.1
  thConn.history["sensor.cucina"] = conn.history["sensor.cucina"];
  const thCard = w.document.createElement("sparkline-entities-card");
  thCard.setConfig({
    thresholds: [{ from: 0, color: "blue" }, { from: 19, color: "green" }, { from: 24, color: "red" }],
    entities: [
      { entity: "sensor.sala" },
      { entity: "sensor.cucina", thresholds: [{ from: 19.5, color: "#ff9800" }] },
      { entity: "sensor.garage", thresholds: [] },
      { entity: "sensor.camera" },
    ],
  });
  const thStates = { ...states, "sensor.camera": stateObj("sensor.camera", "unavailable", "Camera") };
  thCard.hass = makeHass(thConn, thStates);
  w.document.body.appendChild(thCard);
  await sleep(30);
  const thRows = thCard.shadowRoot.querySelectorAll(".row");
  ok(thRows[0].querySelector(".value").style.color.includes("--green-color"), "value colored by its threshold (19.1 → green)");
  const stopsOf = (row) => [...row.querySelectorAll("linearGradient[gradientUnits] stop")].map((st) => [parseFloat(st.getAttribute("offset")), st.getAttribute("style")]);
  const salaStops = stopsOf(thRows[0]);
  const inner = salaStops.slice(1, -1);
  ok(inner.length === 2 && inner[0][0] === inner[1][0], "hard transition: two stops at the same offset where 19 crosses the graph");
  ok(inner[0][1].includes("--green-color") && inner[1][1].includes("--blue-color"), "green above 19, blue below");
  ok(salaStops[0][1].includes("--green-color") && salaStops[salaStops.length - 1][1].includes("--blue-color"), "top of the graph green, bottom blue");
  ok(!salaStops.some(([, c]) => c.includes("--red-color")), "24 is above the graph range: no red stop");
  const lineEl = thRows[0].querySelector(".graph svg path[stroke-width]");
  ok(lineEl.getAttribute("stroke").startsWith("url(#c"), "line uses the threshold gradient");
  ok(thRows[0].querySelector(".graph svg path[mask]"), "area keeps the downward fade (mask)");
  ok(thRows[1].querySelector(".value").style.color === "rgb(255, 152, 0)", "entity thresholds replace the card's (19.6 → #ff9800)");
  ok(stopsOf(thRows[1]).every(([, c]) => !c.includes("--green-color")), "entity thresholds: card colors not used");
  ok(thRows[2].querySelector(".value").style.color.includes("--blue-color"), "empty entity list → card thresholds (15.2 → blue)");
  ok(thRows[3].querySelector(".value").style.color === "", "unavailable sensor: no value color");
  thCard.remove();
  await sleep(5);

  // without thresholds nothing changes: one color, normal value color
  const plainCard = w.document.createElement("sparkline-entities-card");
  plainCard.setConfig({ entities: [{ entity: "sensor.sala", color: "red" }] });
  plainCard.hass = makeHass(thConn, states);
  w.document.body.appendChild(plainCard);
  await sleep(30);
  const plainStops = stopsOf(plainCard.shadowRoot.querySelector(".row"));
  ok(plainStops.length === 2 && plainStops.every(([, c]) => c.includes("--red-color")), "no thresholds: single graph color");
  ok(plainCard.shadowRoot.querySelector(".value").style.color === "", "no thresholds: value in the normal text color");
  plainCard.remove();

  // editor
  const thForm = w2.__t.sparklineConfigForm("it");
  const thField = thForm.schema.find((f) => f.name === "thresholds");
  ok(thField && thField.selector.object.multiple && "from" in thField.selector.object.fields && "color" in thField.selector.object.fields, "editor: card thresholds list (from + color)");
  const entFields = thForm.schema.find((f) => f.name === "entities").selector.object.fields;
  ok(entFields.thresholds && entFields.thresholds.label === "Soglie di colore", "editor: thresholds inside each entity (it)");
  ok(thField.selector.object.fields.from.label === "Da questo valore in su" && w2.__t.sparklineConfigForm("en").schema.find((f) => f.name === "thresholds").selector.object.fields.from.label === "From this value upwards", "editor: threshold value label explains its meaning (it, en)");
  ok(thForm.computeLabel({ name: "thresholds" }) === "Soglie di colore" && thForm.computeHelper({ name: "thresholds" }).length > 20, "editor: label and helper");
  const thThrows = (cfg) => { try { thForm.assertConfig(cfg); return false; } catch (e) { return true; } };
  ok(!thThrows({ thresholds: [{ from: 1, color: "red" }], entities: [{ entity: "sensor.a", thresholds: [] }] }), "editor: valid thresholds accepted");
  ok(thThrows({ thresholds: { from: 1 }, entities: [] }) && thThrows({ entities: [{ entity: "sensor.a", thresholds: "red" }] }), "editor: thresholds not a list → YAML with message");

  console.log("\nAverage line");
  const W2 = w2.document.createElement("sparkline-entities-card");
  const H1 = 3600 * 1000;
  ok(Math.abs(W2._average([{ t: 0, v: 10 }, { t: 3 * H1, v: 20 }, { t: 4 * H1, v: 20 }]) - 12.5) < 1e-9, "time-weighted: 10 for 3 h + 20 for 1 h → 12.5 (a plain mean would say 16.7)");
  ok(Math.abs(W2._average([{ t: 0, v: 10 }, { t: H1, v: NaN }, { t: 3 * H1, v: 20 }, { t: 4 * H1, v: 20 }]) - 15) < 1e-9, "gaps (sensor unavailable) are left out");
  ok(Number.isNaN(W2._average([{ t: 0, v: NaN }, { t: H1, v: NaN }])), "no valid data → no average");

  const avConn = makeConnection();
  const tNow = now();
  avConn.history["sensor.sala"] = [{ s: "18.0", lu: tNow - 24 * 3600 }, { s: "20.0", lu: tNow - 6 * 3600 }];
  const avCard = w.document.createElement("sparkline-entities-card");
  avCard.setConfig({ show_average: true, entities: [{ entity: "sensor.sala" }] });
  avCard.hass = makeHass(avConn, { "sensor.sala": stateObj("sensor.sala", "20.0", "Sala") });
  w.document.body.appendChild(avCard);
  await sleep(30);
  const avLine = avCard.shadowRoot.querySelector("line.average");
  ok(avLine && avLine.getAttribute("stroke-dasharray"), "show_average: dashed line drawn");
  // 18 for 18 h, 20 for 6 h → 18.5; graph range 18–20 → y = 3 + (1 - 0.25) * 38 = 31.5
  ok(Math.abs(parseFloat(avLine.getAttribute("y1")) - 31.5) < 0.05, "line at the time-weighted average (18.5 → y 31.5)");
  avCard.remove();
  const noAv = w.document.createElement("sparkline-entities-card");
  noAv.setConfig({ entities: [{ entity: "sensor.sala" }] });
  noAv.hass = makeHass(avConn, { "sensor.sala": stateObj("sensor.sala", "20.0", "Sala") });
  w.document.body.appendChild(noAv);
  await sleep(30);
  ok(!noAv.shadowRoot.querySelector("line.average"), "off by default");
  noAv.remove();

  console.log("\nAverage value between max and min");
  const avNumConn = makeConnection();
  const tNow2 = now();
  avNumConn.history["sensor.sala"] = [{ s: "18.0", lu: tNow2 - 24 * 3600 }, { s: "20.0", lu: tNow2 - 6 * 3600 }];
  const avNum = async (cfg) => {
    const c = w.document.createElement("sparkline-entities-card");
    c.setConfig({ ...cfg, entities: [{ entity: "sensor.sala" }] });
    c.hass = makeHass(avNumConn, { "sensor.sala": stateObj("sensor.sala", "20.0", "Sala") });
    w.document.body.appendChild(c);
    await sleep(40);
    const ex = c.shadowRoot.querySelector(".extremes");
    const res = { classes: ex ? [...ex.children].map((e) => e.className) : null, avg: c.shadowRoot.querySelector(".extremes .avg") };
    c.remove();
    return res;
  };
  let an = await avNum({ show_average: true, show_extremes: true });
  ok(an.classes.join() === "max,avg,min", "order: maximum, average, minimum (as in the graph)");
  // 18 for 18 h, 20 for 6 h → 18.5
  ok(an.avg.textContent === "Ø 18,5 °C", `value of the time-weighted average, formatted like the state ("${an.avg.textContent}")`);
  ok(an.avg.title === "Media del periodo, pesata sul tempo", "tooltip explains it (it)");
  an = await avNum({ show_average: false, show_extremes: true });
  ok(an.classes.join() === "max,min" && !an.avg, "average off: only maximum and minimum");
  an = await avNum({ show_average: true, show_extremes: false });
  ok(an.classes === null, "min/max off: no column (the dashed line stays)");
  // rounding to the sensor's precision: 1 decimal → 18.47 shown as 18,5
  const rConn2 = makeConnection();
  rConn2.history["sensor.sala"] = [{ s: "18.0", lu: tNow2 - 24 * 3600 }, { s: "19.9", lu: tNow2 - 6 * 3600 }];
  const rc = w.document.createElement("sparkline-entities-card");
  rc.setConfig({ show_average: true, show_extremes: true, entities: [{ entity: "sensor.sala" }] });
  rc.hass = makeHass(rConn2, { "sensor.sala": stateObj("sensor.sala", "19.9", "Sala") });
  w.document.body.appendChild(rc);
  await sleep(40);
  ok(rc.shadowRoot.querySelector(".extremes .avg").textContent === "Ø 18,5 °C", "rounded to the sensor's precision (18.475 → 18,5)");
  const avgLineY = parseFloat(rc.shadowRoot.querySelector("line.average").getAttribute("y1"));
  ok(Number.isFinite(avgLineY), "number and dashed line both shown");
  rc.remove();

  console.log("\nSeparators");
  const sepCard = w.document.createElement("sparkline-entities-card");
  sepCard.setConfig({ entities: [{ entity: "sensor.sala" }, { entity: "sensor.cucina" }, { entity: "sensor.garage" }] });
  sepCard.hass = makeHass(makeConnection(), states);
  w.document.body.appendChild(sepCard);
  const css = sepCard.shadowRoot.querySelector("style").textContent;
  ok(/\.row:not\(:last-child\)::after\s*\{[^}]*var\(--divider-color/.test(css), "separator between rows, in the theme's divider color");
  ok(/inset-inline-start:\s*calc\(40px \+ var\(--ha-space-3, 12px\)\)/.test(css), "starts at the text column (icons left free), right-to-left aware");
  ok(/::after\s*\{[^}]*pointer-events:\s*none/.test(css), "separator never blocks the pointer");
  sepCard.remove();

  console.log("\nTrend arrow");
  const trendCard = async (hist, state, extraHass = {}) => {
    const c = makeConnection();
    c.history["sensor.sala"] = hist;
    const card = w.document.createElement("sparkline-entities-card");
    card.setConfig({ show_trend: true, entities: [{ entity: "sensor.sala" }] });
    card.hass = { ...makeHass(c, { "sensor.sala": stateObj("sensor.sala", state, "Sala") }), ...extraHass };
    w.document.body.appendChild(card);
    await sleep(30);
    const el = card.shadowRoot.querySelector(".trend");
    const res = { on: el.classList.contains("on"), dir: el.dataset.direction, title: el.title };
    card.remove();
    return res;
  };
  let tr1 = await trendCard([{ s: "18.9", lu: tNow - 3 * 3600 }, { s: "19.4", lu: tNow - 600 }], "19.4");
  ok(tr1.on && tr1.dir === "up", "rising: 18.9 one hour ago → 19.4 now");
  ok(tr1.title === "+0,5 °C nell'ultima ora", `tooltip with the change: "${tr1.title}"`);
  tr1 = await trendCard([{ s: "19.4", lu: tNow - 3 * 3600 }, { s: "18.9", lu: tNow - 600 }], "18.9");
  ok(tr1.on && tr1.dir === "down" && tr1.title.startsWith("−0,5"), "falling (typographic minus)");
  tr1 = await trendCard([{ s: "19.2", lu: tNow - 3 * 3600 }, { s: "19.3", lu: tNow - 600 }], "19.3");
  ok(tr1.dir === "stable", "0.1 with one decimal → stable");
  tr1 = await trendCard([{ s: "19.1", lu: tNow - 3 * 3600 }, { s: "19.3", lu: tNow - 600 }], "19.3");
  ok(tr1.dir === "up", "0.2 with one decimal → no longer stable");
  tr1 = await trendCard([{ s: "19.0", lu: tNow - 3 * 3600 }, { s: "20.5", lu: tNow - 600 }], "20.5", { entities: { "sensor.sala": { display_precision: 0 } } });
  ok(tr1.dir === "stable", "display precision 0 (from Home Assistant): +1.5 is under 2 steps → stable");
  tr1 = await trendCard([{ s: "19.0", lu: tNow - 3 * 3600 }, { s: "21.5", lu: tNow - 600 }], "21.5", { entities: { "sensor.sala": { display_precision: 0 } } });
  ok(tr1.dir === "up" && tr1.title === "+3 °C nell'ultima ora", "display precision 0: +2.5 → rising, shown without decimals");
  tr1 = await trendCard([{ s: "19.4", lu: tNow - 1800 }], "19.4");
  ok(!tr1.on, "no data from one hour ago → no arrow");
  tr1 = await trendCard([{ s: "18.9", lu: tNow - 3 * 3600 }, { s: "19.4", lu: tNow - 600 }], "unavailable");
  ok(!tr1.on, "sensor unavailable → no arrow");

  console.log("\nValue under the pointer");
  const scConn = makeConnection();
  scConn.history["sensor.sala"] = [{ s: "18.0", lu: tNow - 24 * 3600 }, { s: "19.5", lu: tNow - 12 * 3600 }, { s: "20.0", lu: tNow - 3600 }];
  const scCard = w.document.createElement("sparkline-entities-card");
  scConn.history["sensor.cucina"] = [{ s: "21.0", lu: tNow - 24 * 3600 }, { s: "17.5", lu: tNow - 9 * 3600 }];
  scCard.setConfig({
    show_trend: true,
    thresholds: [{ from: 0, color: "blue" }, { from: 19, color: "green" }],
    entities: [{ entity: "sensor.sala" }, { entity: "sensor.cucina" }, { entity: "sensor.missing" }],
  });
  scCard.hass = makeHass(scConn, {
    "sensor.sala": stateObj("sensor.sala", "20.0", "Sala"),
    "sensor.cucina": stateObj("sensor.cucina", "17.5", "Cucina"),
  });
  w.document.body.appendChild(scCard);
  await sleep(30);
  const scRow = scCard.shadowRoot.querySelector(".row");
  const [scRow2, scRow3] = [...scCard.shadowRoot.querySelectorAll(".row")].slice(1);
  scCard._scrubAll(0.25); // 18 hours ago
  ok(scRow.classList.contains("scrubbing"), "pointer on the graph: row shows a past value");
  ok(scRow.querySelector(".state").textContent === "18,0 °C", "value at that time (18.0, recorded 24 h ago)");
  ok(scRow.querySelector(".value").style.color.includes("--blue-color"), "value colored by its threshold");
  ok(/\d{2}[:.]\d{2}/.test(scRow.querySelector(".secondary").textContent), `time shown instead of "x minutes ago": "${scRow.querySelector(".secondary").textContent}"`);
  ok(scRow2.classList.contains("scrubbing") && scRow2.querySelector(".state").textContent === "21,0 °C", "every row shows its value at that same moment (Cucina 18 h ago → 21.0)");
  ok(scRow2.querySelector(".value").style.color.includes("--green-color"), "each row colored by its own value (21.0 → green)");
  ok(scRow2.querySelector(".secondary").textContent === scRow.querySelector(".secondary").textContent, "same time shown on every row");
  ok(!scRow3.classList.contains("scrubbing"), "a row without data (entity not found) stays as it is");
  ok(scRow.querySelector(".trend").classList.contains("on"), "trend arrows stay visible");
  scCard._scrubAll(0.75); // 6 hours ago
  ok(scRow.querySelector(".state").textContent === "19,5 °C" && scRow.querySelector(".value").style.color.includes("--green-color"), "moving: 6 h ago → 19.5, green");
  ok(scRow2.querySelector(".state").textContent === "17,5 °C" && scRow2.querySelector(".value").style.color.includes("--blue-color"), "moving: Cucina 6 h ago → 17.5, blue");
  ok(scRow.querySelector(".dot").classList.contains("on") && scRow2.querySelector(".dot").classList.contains("on"), "a dot on every line");
  scCard._endScrub();
  ok(!scRow.classList.contains("scrubbing") && scRow.querySelector(".state").textContent === "20,0 °C", "pointer gone: back to the current value");
  ok(!scRow2.classList.contains("scrubbing") && scRow2.querySelector(".state").textContent === "17,5 °C", "…on every row");
  ok(/fa|ago/.test(scRow.querySelector(".secondary").textContent), "and back to \"x minutes ago\"");

  const fmtCard = scCard; // Italian locale from makeHass
  const prevDay = fmtCard._formatTime(Date.now() - 30 * 3600 * 1000);
  ok(/^\S+ \d{2}[:.]\d{2}$/.test(prevDay) && !/ieri|yesterday/.test(prevDay), `earlier days: short weekday + time ("${prevDay}"), so it fits the column`);
  scCard._scrubAll(0.4);
  scCard._endScrub();
  ok([...scCard.shadowRoot.querySelectorAll(".info")].every((i) => i.style.width === ""), "name column width released after the view");

  // moving from one graph to another: "left the first" may arrive after "moved on the second"
  const graphs = scCard.shadowRoot.querySelectorAll(".graph");
  const mev = (type) => { const e = new w.Event(type, { bubbles: true }); e.clientX = 0; e.pointerType = "mouse"; return e; };
  scCard._scrubAll(0.5);
  graphs[1].dispatchEvent(mev("pointerleave"));
  scCard._scrubAll(0.6); // pointer already on the next graph
  await sleep(200);
  ok(scRow.classList.contains("scrubbing") && scRow2.classList.contains("scrubbing"), "moving between graphs: the view continues (no reset)");
  graphs[0].dispatchEvent(mev("pointerleave"));
  ok(scRow.classList.contains("scrubbing"), "leaving: still shown for a brief moment…");
  await sleep(200);
  ok(!scRow.classList.contains("scrubbing") && !scRow2.classList.contains("scrubbing"), "…then back to the current values");

  // a finger dragged along the graph shows values and must not open the dialog
  let opened = 0;
  scCard.addEventListener("hass-more-info", () => opened++);
  const pev = (type, x, pointerType = "touch") => {
    const e = new w.Event(type, { bubbles: true });
    e.clientX = x;
    e.pointerType = pointerType;
    return e;
  };
  const g = scRow.querySelector(".graph");
  g.dispatchEvent(pev("pointerdown", 10));
  g.dispatchEvent(pev("pointermove", 60));
  g.dispatchEvent(pev("pointerup", 60));
  scRow.click();
  ok(opened === 0, "drag on the graph: no dialog");
  scRow.click();
  ok(opened === 1, "a normal tap afterwards: dialog opens");
  g.dispatchEvent(pev("pointerdown", 10));
  g.dispatchEvent(pev("pointerup", 12));
  scRow.click();
  ok(opened === 2, "a tap on the graph (no drag): dialog opens");
  g.dispatchEvent(pev("pointermove", 30, "mouse"));
  scRow.click();
  ok(opened === 3, "mouse: hovering never blocks the click");
  scCard.remove();

  console.log("\nGaps under the pointer");
  const G = w.document.createElement("sparkline-entities-card");
  const M = 60 * 1000;
  // 20.5 → unavailable for 20 s at minute 100 → 20.9; unavailable for 60 min from minute 200 → 21.0; unavailable now
  const gp = [
    { t: 0, v: 20.5, s: "20.5" },
    { t: 100 * M, v: 20.5, s: "20.5" }, { t: 100 * M, v: NaN, s: "unavailable" }, { t: 100 * M + 20000, v: 20.9, s: "20.9" },
    { t: 200 * M, v: 20.9, s: "20.9" }, { t: 200 * M, v: NaN, s: "unavailable" }, { t: 260 * M, v: 21.0, s: "21.0" },
    { t: 300 * M, v: 21.0, s: "21.0" }, { t: 300 * M, v: NaN, s: "unavailable" },
  ];
  const px = 5 * M; // one pixel = 5 minutes
  ok(G._shownPointAt(gp, 100 * M + 10000, px).s === "20.5", "20-second gap (invisible on the graph) → last valid value, no flash");
  ok(Number.isNaN(G._shownPointAt(gp, 230 * M, px).v), "60-minute gap (visible) → still 'unavailable'");
  ok(Number.isNaN(G._shownPointAt(gp, 310 * M, px).v), "sensor unavailable now → 'unavailable'");
  ok(G._shownPointAt(gp, -M, px) === undefined, "before the first value → no point (shown as '—')");
  ok(G._shownPointAt(gp, 150 * M, px).s === "20.9", "normal value unchanged");

  // in the card
  const gConn = makeConnection();
  const gNow = now();
  gConn.history["sensor.sala"] = [
    { s: "20.5", lu: gNow - 10 * 3600 },
    { s: "unavailable", lu: gNow - 5 * 3600 }, { s: "20.9", lu: gNow - 5 * 3600 + 20 },
  ];
  const gCard = w.document.createElement("sparkline-entities-card");
  gCard.setConfig({ hours: 20, entities: [{ entity: "sensor.sala" }] });
  gCard.hass = makeHass(gConn, { "sensor.sala": stateObj("sensor.sala", "20.9", "Sala") });
  w.document.body.appendChild(gCard);
  await sleep(40);
  const gR = gCard._rows[0];
  gR.plot.querySelector("svg").getBoundingClientRect = () => ({ left: 0, top: 0, width: 240, height: 50 });
  gCard._scrubAll((15 * 3600 + 10) / (20 * 3600)); // 10 s into the 20 s gap
  ok(gCard.shadowRoot.querySelector(".state").textContent === "20,5 °C", "card: pointer on a 20-second gap shows the value, not 'Non disponibile'");
  gCard._scrubAll(0.2); // 16 h ago: before the first value (10 h ago)
  ok(gCard.shadowRoot.querySelector(".state").textContent === "—", "card: before the first value shows '—'");
  gCard._endScrub();
  gCard.remove();

  console.log("\nEditor: average and trend");
  const avForm = w2.__t.sparklineConfigForm("it");
  const names2 = JSON.stringify(avForm.schema);
  ok(names2.includes('"show_average"') && names2.includes('"show_trend"'), "on/off switches in the editor");
  ok(avForm.computeLabel({ name: "show_average" }) === "Mostra linea della media" && avForm.computeHelper({ name: "show_trend" }).includes("un'ora fa"), "labels and helpers (it)");

  console.log("\nCode review fixes");
  // 1. no lookbehind in the source (Safari < 16.4 would not load the file at all)
  ok(!/\(\?<[!=]/.test(code), "no regular-expression lookbehind (older iPads can load the card)");
  const W3 = new JSDOM(`<body></body>`, { runScripts: "outside-only" }).window;
  W3.eval(code + "\nwindow.__r = { VALID_ENTITY_ID, sparklineRange };");
  const VID = W3.__r.VALID_ENTITY_ID;
  ok(["sensor.sala", "a.b", "sensor_x.y_1"].every((id) => VID.test(id)) &&
     !["_a.b", "a_.b", "a._b", "a.b_", "a.b__c", "Sensor.a", "a-b.c", "a.", ".a"].some((id) => VID.test(id)), "entity ID rule unchanged");

  // 2. very long histories: no "Maximum call stack size exceeded"
  const big = Array.from({ length: 300000 }, (_, i) => ({ t: i, v: Math.sin(i / 1000) * 10, s: "x" }));
  big[123456].v = 100; // the record
  big[200000].v = -100;
  let rangeOk = false;
  try { const rg = W3.__r.sparklineRange(big); rangeOk = rg.max === 100 && rg.min === -100 && rg.maxPoint === big[123456] && rg.minPoint === big[200000]; } catch (e) { rangeOk = false; }
  ok(rangeOk, "300,000 values: range computed without crashing");
  const bigConn = makeConnection();
  bigConn.history["sensor.sala"] = Array.from({ length: 200000 }, (_, i) => ({ s: (18 + (i % 50) / 10).toFixed(1), lu: now() - 23 * 3600 + i * 0.4 }));
  const bigCard = w.document.createElement("sparkline-entities-card");
  bigCard.setConfig({ show_extremes: true, show_average: true, show_trend: true, entities: [{ entity: "sensor.sala" }] });
  bigCard.hass = makeHass(bigConn, { "sensor.sala": stateObj("sensor.sala", "19.0", "Sala") });
  const origErr = console.error; let pageErr = null; console.error = (e) => { pageErr = e; };
  w.document.body.appendChild(bigCard);
  await sleep(300);
  console.error = origErr;
  const bigRow = bigCard.shadowRoot.querySelector(".row");
  ok(!pageErr && bigRow.querySelector(".graph svg") && bigRow.querySelector(".extremes .max").textContent.includes("22,9"), "a sensor with 200,000 values in 24 h: graph, average and min/max drawn");
  bigCard.remove();

  // 3. drag ended without a click (e.g. by scrolling): the next tap still opens the dialog
  const tapCard = w.document.createElement("sparkline-entities-card");
  tapCard.setConfig({ entities: [{ entity: "sensor.sala" }] });
  tapCard.hass = makeHass(scConn, { "sensor.sala": stateObj("sensor.sala", "20.0", "Sala") });
  w.document.body.appendChild(tapCard);
  await sleep(30);
  let taps = 0;
  tapCard.addEventListener("hass-more-info", () => taps++);
  const tRow = tapCard.shadowRoot.querySelector(".row");
  const tG = tRow.querySelector(".graph");
  tG.dispatchEvent(pev("pointerdown", 10));
  tG.dispatchEvent(pev("pointermove", 80));
  tG.dispatchEvent(pev("pointercancel", 80)); // the browser took over (scroll): no click follows
  tG.dispatchEvent(pev("pointerdown", 30));
  tG.dispatchEvent(pev("pointerup", 31));
  tRow.click();
  ok(taps === 1, "after a cancelled drag, the next tap opens the dialog");
  tapCard.remove();

  // 4. formatEntityState called with one argument only (works on every Home Assistant version)
  const oneArgConn = makeConnection();
  oneArgConn.history["sensor.sala"] = [{ s: "18.0", lu: now() - 24 * 3600 }, { s: "19.5", lu: now() - 12 * 3600 }];
  const oneArg = w.document.createElement("sparkline-entities-card");
  oneArg.setConfig({ entities: [{ entity: "sensor.sala" }] });
  const oneHass = makeHass(oneArgConn, { "sensor.sala": stateObj("sensor.sala", "19.5", "Sala") });
  oneHass.formatEntityState = (st) => `${String(st.state).replace(".", ",")} °C`; // ignores any 2nd argument
  oneArg.hass = oneHass;
  w.document.body.appendChild(oneArg);
  await sleep(30);
  oneArg._scrubAll(0.25);
  ok(oneArg.shadowRoot.querySelector(".state").textContent === "18,0 °C", "value under the pointer correct even with the one-argument formatEntityState");
  oneArg._endScrub();
  oneArg.remove();

  // 5. min/max and 6. trend change use Home Assistant's formatting (here: integer watts)
  const wConn = makeConnection();
  wConn.history["sensor.power"] = [{ s: "1200", lu: now() - 3 * 3600 }, { s: "1834", lu: now() - 600 }];
  const wCard = w.document.createElement("sparkline-entities-card");
  wCard.setConfig({ show_extremes: true, show_trend: true, entities: [{ entity: "sensor.power" }] });
  const wSt = { entity_id: "sensor.power", state: "1834", last_updated: new Date().toISOString(), attributes: { unit_of_measurement: "W", friendly_name: "Power" } };
  const wHass = makeHass(wConn, { "sensor.power": wSt });
  wHass.formatEntityState = (st) => `${Number(st.state).toLocaleString("it-IT")} W`;
  wCard.hass = wHass;
  w.document.body.appendChild(wCard);
  await sleep(30);
  const wRow = wCard.shadowRoot.querySelector(".row");
  ok(wRow.querySelector(".extremes .max").textContent === "▲ 1834 W" && wRow.querySelector(".extremes .min").textContent === "▼ 1200 W", `min/max formatted by Home Assistant ("${wRow.querySelector(".extremes .max").textContent}", no forced decimal)`);
  ok(wRow.querySelector(".trend").title === "+634 W nell'ultima ora", `trend change formatted by Home Assistant ("${wRow.querySelector(".trend").title}")`);
  wCard.remove();

  // 7. failed subscription is retried later
  const rConn = makeConnection();
  rConn.history["sensor.sala"] = conn.history["sensor.sala"];
  let failNext = true;
  const realSub = rConn.subscribeMessage.bind(rConn);
  rConn.subscribeMessage = async function (cb, params, opts) {
    if (failNext) { failNext = false; this.requests.push({ params }); throw { code: "home_assistant_error" }; }
    return realSub(cb, params, opts);
  };
  const rCard = w.document.createElement("sparkline-entities-card");
  rCard.setConfig({ entities: [{ entity: "sensor.sala" }] });
  rCard.hass = makeHass(rConn, states);
  const ow = console.warn; console.warn = () => {};
  w.document.body.appendChild(rCard);
  await sleep(20);
  console.warn = ow;
  ok(rConn.requests.length === 1 && rCard._retryTimer, "failed subscription: a new attempt is scheduled");
  clearTimeout(rCard._retryTimer);
  rCard._subscribeError = undefined;
  rCard._subscribe(); // what the timer does
  await sleep(30);
  ok(rConn.requests.length === 2 && rCard.shadowRoot.querySelector(".graph svg"), "the new attempt loads the history");
  rCard.remove();
  // a card that fails and then leaves the page must not keep a retry pending
  const r2Conn = makeConnection();
  r2Conn.subscribeMessage = async function () { this.requests.push({}); throw { code: "home_assistant_error" }; };
  const r2Card = w.document.createElement("sparkline-entities-card");
  r2Card.setConfig({ entities: [{ entity: "sensor.sala" }] });
  r2Card.hass = makeHass(r2Conn, states);
  const ow2 = console.warn; console.warn = () => {};
  w.document.body.appendChild(r2Card);
  await sleep(20);
  console.warn = ow2;
  const pendingId = r2Card._retryTimer;
  const cleared = [];
  const realClear = w.clearTimeout;
  w.clearTimeout = (id) => { cleared.push(id); return realClear(id); };
  r2Card.remove();
  w.clearTimeout = realClear;
  ok(pendingId && cleared.includes(pendingId), "card removed from the page: pending retry cancelled");

  // 8. many messages → one redraw per frame
  const fConn = makeConnection();
  fConn.history["sensor.sala"] = [{ s: "18.0", lu: now() - 3600 }];
  const fCard = w.document.createElement("sparkline-entities-card");
  fCard.setConfig({ entities: [{ entity: "sensor.sala" }] });
  fCard.hass = makeHass(fConn, { "sensor.sala": stateObj("sensor.sala", "18.0", "Sala") });
  w.document.body.appendChild(fCard);
  await sleep(40);
  let draws = 0;
  const realUpdate = fCard._update.bind(fCard);
  fCard._update = () => { draws++; realUpdate(); };
  for (let i = 0; i < 50; i++) fConn.push("sensor.sala", (18 + i / 100).toFixed(2), now() - 50 + i);
  await sleep(60);
  ok(draws >= 1 && draws <= 3, `50 live messages → ${draws} redraw(s)`);
  fCard.remove();

  // 9. 12/24 h from the profile
  const tf = (fmt) => { const c = w.document.createElement("sparkline-entities-card"); c.setConfig({ entities: [] }); c._hass = { locale: { language: "en", time_format: fmt } }; return c._formatTime(new Date(2026, 10, 30, 15, 5).getTime()); };
  ok(/PM/.test(tf("am_pm")) && !/PM/.test(tf("24")), `12/24 h follows the profile ("${tf("am_pm")}" / "${tf("24")}")`);

  // 10. language change in the profile → redraw right away
  const lCard = w.document.createElement("sparkline-entities-card");
  lCard.setConfig({ entities: [{ entity: "sensor.missing" }] });
  const lHass = makeHass(makeConnection(), {});
  lCard.hass = lHass;
  w.document.body.appendChild(lCard);
  lCard.hass = { ...lHass, locale: { language: "de" }, language: "de" };
  ok(lCard.shadowRoot.querySelector(".secondary").textContent.startsWith("Nicht gefunden"), "language changed in the profile: texts updated at once");
  lCard.remove();

  // 11. new configuration while the pointer is on a graph: clean state
  const cCard = w.document.createElement("sparkline-entities-card");
  cCard.setConfig({ entities: [{ entity: "sensor.sala" }] });
  cCard.hass = makeHass(scConn, { "sensor.sala": stateObj("sensor.sala", "20.0", "Sala") });
  w.document.body.appendChild(cCard);
  await sleep(30);
  cCard._scrubAll(0.3);
  cCard.setConfig({ title: "New", entities: [{ entity: "sensor.sala" }] });
  ok(cCard._scrubPos === undefined && !cCard.shadowRoot.querySelector(".row.scrubbing"), "configuration changed during the pointer view: clean state");
  cCard.remove();

  console.log("\nCode review 2");
  const CardClass = w.customElements.get("sparkline-entities-card");
  ok(/^\d+\.\d+\.\d+/.test(CardClass.version), "version available (" + CardClass.version + ")");
  // the file loaded twice: no exception, a clear warning, the first version stays
  const origWarn2 = console.warn; let dupWarn = "";
  w.console.warn = (m) => { dupWarn = String(m); };
  let dupThrew = false; try { w.eval(code); } catch (e) { dupThrew = true; }
  w.console.warn = origWarn2;
  ok(!dupThrew && dupWarn.includes("already active") && w.customElements.get("sparkline-entities-card") === CardClass, "loaded twice: warning instead of an error");
  ok(w.customCards.filter((c) => c.type === "sparkline-entities-card").length === 1, "loaded twice: listed once in the card picker");

  const rv2Conn = makeConnection();
  rv2Conn.history["sensor.sala"] = [{ s: "18.0", lu: now() - 20 * 3600 }, { s: "21.0", lu: now() - 2 * 3600 }];
  rv2Conn.history["sensor.cucina"] = [{ s: "30.0", lu: now() - 20 * 3600 }];
  const rv2 = w.document.createElement("sparkline-entities-card");
  rv2.setConfig({ entities: [{ entity: "sensor.sala" }, { entity: "sensor.cucina" }] });
  rv2.hass = makeHass(rv2Conn, { "sensor.sala": stateObj("sensor.sala", "21.0", "Sala"), "sensor.cucina": stateObj("sensor.cucina", "30.0", "Cucina") });
  w.document.body.appendChild(rv2);
  await sleep(40);
  ok(rv2._relTime(new Date(Date.now() + 8000).toISOString()) === rv2._relTime(new Date().toISOString()), "browser clock behind: no time in the future");
  const rv2Rows = [...rv2.shadowRoot.querySelectorAll(".row")];
  ok(rv2Rows[0].getAttribute("role") === "button" && rv2Rows[0].getAttribute("aria-label") === "Sala: 21,0 °C", "screen readers: row read as name and value");

  // a new value of one sensor does not reprocess the others
  const calls = [];
  const origPoints = rv2._points;
  rv2._points = function (id) { calls.push(id); return origPoints.call(this, id); };
  rv2Conn.push("sensor.sala", "21.5", now());
  await sleep(40);
  ok(calls.length === 1 && calls[0] === "sensor.sala", "new value: only that sensor's graph is recomputed");
  calls.length = 0;
  rv2._update();
  ok(calls.length === 0, "redraw without news: prepared data reused");
  rv2._points = origPoints;

  // touch: a tap does not flash a past value; a sideways drag does
  const rg0 = rv2Rows[0].querySelector(".graph");
  for (const row of rv2Rows) row.querySelector(".plot svg").getBoundingClientRect = () => ({ left: 0, top: 0, width: 240, height: 50 });
  rg0.dispatchEvent(pev("pointerdown", 40));
  ok(!rv2Rows[0].classList.contains("scrubbing"), "touch: finger down alone shows no past value");
  rg0.dispatchEvent(pev("pointermove", 43));
  ok(!rv2Rows[0].classList.contains("scrubbing"), "touch: small jitter shows no past value");
  rg0.dispatchEvent(pev("pointermove", 60));
  ok(rv2Rows[0].classList.contains("scrubbing") && rv2Rows[1].classList.contains("scrubbing"), "touch: sideways drag shows the values");
  rg0.dispatchEvent(pev("pointermove", 58));
  ok(rv2Rows[0].classList.contains("scrubbing"), "touch: drag continues smoothly");
  rg0.dispatchEvent(pev("pointerup", 58));
  rv2._endScrub(); // redraws the graphs
  for (const row of rv2Rows) row.querySelector(".plot svg").getBoundingClientRect = () => ({ left: 0, top: 0, width: 240, height: 50 });
  rg0.dispatchEvent(pev("pointermove", 50, "mouse"));
  ok(rv2Rows[0].classList.contains("scrubbing"), "mouse: hover shows the values right away");

  // leaving the page during the pointer view does not leave it frozen
  rv2.remove();
  ok(rv2._scrubPos === undefined && !rv2Rows.some((row) => row.classList.contains("scrubbing")), "removed during the pointer view: view closed");

  // stream: a sensor without news keeps the same history list (so its graph is reused),
  // and expired data is dropped once more than a minute of it has piled up
  const RS2 = new w2.__t.SparklineHistoryStream(1);
  const rn2 = now();
  RS2.processMessage({ states: { a: [{ s: "1", lu: rn2 - 3000 }], b: [{ s: "5", lu: rn2 - 3000 }] } });
  const listA = RS2.combinedHistory.a;
  RS2.processMessage({ states: { b: [{ s: "6", lu: rn2 }] } });
  ok(RS2.combinedHistory.a === listA, "stream: sensor without news keeps the same list");
  const RS3 = new w2.__t.SparklineHistoryStream(1);
  RS3.processMessage({ states: { a: [{ s: "1", lu: rn2 - 9000 }, { s: "2", lu: rn2 - 8000 }, { s: "3", lu: rn2 - 100 }] } });
  const rv3 = RS3.processMessage({ states: { a: [{ s: "4", lu: rn2 }] } });
  ok(rv3.a.length === 3 && rv3.a[0].s === "2" && Math.abs(rv3.a[0].lu - (rn2 - 3600)) < 2, "stream: expired values dropped, last one kept as window start");

  console.log("\nDownsampling keeps dips and peaks");
  {
    const t0 = Date.now() - 24 * 3600e3;
    const base = [];
    // a noisy sensor: steps of 0.1 going up and down every 30 seconds
    for (let i = 0; i <= 3000; i++) base.push({ t: t0 + i * 28800, v: Math.round((17.6 + 0.3 * Math.sin(i / 300) + (i % 3 === 0 ? 0.1 : 0)) * 10) / 10, s: "x" });
    const many = base.map((p) => ({ ...p }));
    many[1500] = { ...many[1500], v: 17.0 }; // short dip: the minimum of the period
    many[2200] = { ...many[2200], v: 18.6 }; // short peak: the maximum
    const ds = card._downsample(many);
    const vals = ds.map((p) => p.v);
    ok(ds.length <= 126, `noise adds no points, only the two extremes (${ds.length} points)`);
    ok(Math.min(...vals) === 17.0 && Math.max(...vals) === 18.6, "line reaches the minimum and maximum shown");
    ok(ds.includes(many[1500]) && ds.includes(many[2200]), "extreme points keep their original data (time, text)");
    ok(ds.every((p, i) => i === 0 || p.t >= ds[i - 1].t), "points stay in time order");
    // a short dip into another threshold that is not the minimum of the period
    const thr = w2.__t.sparklineThresholds ? w2.__t.sparklineThresholds([{ from: 0, color: "blue" }, { from: 17.45, color: "green" }]) : [{ from: 0, color: "blue" }, { from: 17.45, color: "green" }];
    const dip = base.map((p) => ({ ...p, v: Math.max(p.v, 17.5) }));
    dip[0] = { ...dip[0], v: 17.0 }; // the minimum is elsewhere (first point)
    dip[1800] = { ...dip[1800], v: 17.4 }; // brief dip under the green threshold
    const ds2 = card._downsample(dip, thr);
    ok(ds2.includes(dip[1800]), "short dip into another color kept");
    ok(card._downsample(dip, []).every((p) => p !== dip[1800]), "without thresholds that dip is smoothed (not the minimum)");
  }

  console.log("\nTranslations");
  const T = w2.__t.SPARKLINE_TRANSLATIONS;
  const enKeys = Object.keys(T.en).sort().join();
  ok(Object.keys(T).length >= 6, `${Object.keys(T).length} languages: ${Object.keys(T).join(", ")}`);
  for (const [code, table] of Object.entries(T)) {
    ok(Object.keys(table).sort().join() === enKeys, `${code}: same keys as English`);
    ok(table.not_found.includes("{entity}"), `${code}: {entity} placeholder kept`);
    ok(Object.values(table).every((v) => typeof v === "string" && v.trim().length > 0), `${code}: no empty texts`);
  }
  const sup = w2.__t.sparklineSupportedLanguage;
  ok(sup("de-CH") === "de" && sup("nl_BE") === "nl" && sup("IT") === "it", "regional codes fall back to the base language");
  ok(sup("pt-BR") === undefined && sup("") === undefined, "unsupported languages are recognised");
  const tr = w2.__t.sparklineT;
  ok(tr("not_found", "pt-BR", { entity: "sensor.x" }) === "Not found: sensor.x", "unsupported language → English");
  ok(tr("not_found", "fr", { entity: "sensor.x" }) === "Introuvable : sensor.x", "placeholder filled (fr)");

  // card texts follow the Home Assistant user language
  const cardIn = (lang, cfg) => {
    const c = w.document.createElement("sparkline-entities-card");
    c.setConfig(cfg);
    const h = makeHass(makeConnection(), states);
    h.locale = { language: lang };
    h.language = lang;
    c.hass = h;
    return c;
  };
  const missingText = (lang) => cardIn(lang, { entities: [{ entity: "sensor.missing" }] }).shadowRoot.querySelector(".secondary").textContent;
  ok(missingText("it") === "Non trovata: sensor.missing", "card in Italian");
  ok(missingText("de") === "Nicht gefunden: sensor.missing", "card in German");
  ok(missingText("ja") === "Not found: sensor.missing", "card in an unsupported language → English");
  ok(cardIn("es", { entities: [] }).shadowRoot.querySelector(".empty").textContent === "Añade al menos una entidad", "empty state in Spanish");
  ok(Card.getStubConfig({ ...makeHass(makeConnection(), states), locale: { language: "nl" } }).title === "Temperatuur", "suggested title in Dutch");

  // errors thrown before hass is known use the page language
  w.document.documentElement.lang = "fr";
  let msg = "";
  try { w.document.createElement("sparkline-entities-card").setConfig({ entities: "x" }); } catch (e) { msg = e.message; }
  ok(msg === "'entities' doit être une liste", "config error in the page language (fr)");
  w.document.documentElement.lang = "";

  // editor
  const formIt = w2.__t.sparklineConfigForm("it");
  ok(formIt.computeLabel({ name: "hours" }) === "Ore di storico", "editor label in Italian");
  const itFields = formIt.schema.find((f) => f.name === "entities").selector.object.fields;
  ok(itFields.entity.label === "Entità" && itFields.icon.label === "Icona", "editor list fields in Italian");
  let itErr = "";
  try { formIt.assertConfig({ entities: ["sensor.a"] }); } catch (e) { itErr = e.message; }
  ok(itErr.startsWith("Per usare l'editor visuale"), "editor message in Italian");
  const formDe = w2.__t.sparklineConfigForm("de");
  ok(formDe.computeLabel({ name: "show_extremes" }) === "Minimum und Maximum anzeigen", "editor label in German");
  // unsupported language: common fields use Home Assistant's own translation
  const formPt = w2.__t.sparklineConfigForm("pt-BR");
  const fakeLocalize = (key) => ({ "ui.panel.lovelace.editor.card.generic.hours_to_show": "Horas a mostrar" }[key] || "");
  ok(formPt.computeLabel({ name: "hours" }, fakeLocalize) === "Horas a mostrar", "unsupported language: Home Assistant's label used");
  ok(formPt.computeLabel({ name: "show_extremes" }, fakeLocalize) === "Show minimum and maximum", "unsupported language: card-only label in English");
  ok(formPt.computeLabel({ name: "" }, fakeLocalize) === undefined, "layout groups get no label");
  ok(typeof w.customCards.find((c) => c.type === "sparkline-entities-card").description === "string", "card picker description set");

  console.log(`\n${passed} checks passed`);
  process.exit(0);
})().catch((e) => { console.error("\n✗ FAILED:", e.message || e); process.exit(1); });
