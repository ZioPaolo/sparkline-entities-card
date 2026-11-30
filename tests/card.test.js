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
    formatEntityState: (st) => (st.state === "unavailable" ? "Non disponibile" : `${String(st.state).replace(".", ",")} °C`),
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
  ok(rows[1].querySelector(".graph").innerHTML === "", "Camera: no graph");
  const cucinaLine = rows[2].querySelector(".graph svg path[stroke-width]").getAttribute("d");
  ok((cucinaLine.match(/M/g) || []).length === 2, "Cucina: line breaks where it was unavailable");
  const garageLine = rows[3].querySelector(".graph svg path[stroke-width]").getAttribute("d");
  const garagePts = (garageLine.match(/[ML]/g) || []).length;
  ok(garagePts <= 125 && garagePts > 50, `Garage: 5000 points downsampled to ${garagePts}`);
  ok([...rows[3].querySelectorAll("linearGradient[gradientUnits] stop")].every((st) => st.getAttribute("style").includes("--red-color")), "per-row color");
  const xs = [...sala.querySelector(".graph svg path[stroke-width]").getAttribute("d").matchAll(/[ML]([\d.]+),/g)].map((m) => +m[1]);
  ok(xs[0] === 0 && Math.abs(xs[xs.length - 1] - 100) < 0.01, "graph spans from window start to now");
  ok(xs.every((x, i) => i === 0 || x >= xs[i - 1]), "points in time order");

  // live value
  conn.push("sensor.sala", "21.3", now());
  await sleep(5);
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
  ok(!names.includes("refresh") && !names.includes("show_extremes"), "schema without obsolete options");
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
  ok(throws({ entities: [], show_extremes: false }), "show_extremes: back to YAML with a message");

  console.log("\nMin/max compatibility");
  const mk = (cfg) => { const c = w.document.createElement("sparkline-entities-card"); c.setConfig(cfg); c.hass = makeHass(makeConnection(), states); return c.hasAttribute("no-extremes"); };
  ok(mk({ entities: [{ entity: "sensor.sala" }] }) === false, "default: minimum and maximum visible");
  ok(mk({ entities: [{ entity: "sensor.sala" }], hide_extremes: true }) === true, "hide_extremes: true hides them");
  ok(mk({ entities: [{ entity: "sensor.sala" }], show_extremes: false }) === true, "old show_extremes: false still works");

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
  ok(formDe.computeLabel({ name: "hide_extremes" }) === "Minimum und Maximum ausblenden", "editor label in German");
  // unsupported language: common fields use Home Assistant's own translation
  const formPt = w2.__t.sparklineConfigForm("pt-BR");
  const fakeLocalize = (key) => ({ "ui.panel.lovelace.editor.card.generic.hours_to_show": "Horas a mostrar" }[key] || "");
  ok(formPt.computeLabel({ name: "hours" }, fakeLocalize) === "Horas a mostrar", "unsupported language: Home Assistant's label used");
  ok(formPt.computeLabel({ name: "hide_extremes" }, fakeLocalize) === "Hide minimum and maximum", "unsupported language: card-only label in English");
  ok(formPt.computeLabel({ name: "" }, fakeLocalize) === undefined, "layout groups get no label");
  ok(typeof w.customCards.find((c) => c.type === "sparkline-entities-card").description === "string", "card picker description set");

  console.log(`\n${passed} checks passed`);
  process.exit(0);
})().catch((e) => { console.error("\n✗ FAILED:", e.message || e); process.exit(1); });
