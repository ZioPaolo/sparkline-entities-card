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

/* ---- finto server Home Assistant ---- */
function makeConnection() {
  const conn = {
    subs: [],            // abbonamenti attivi
    requests: [],        // tutti i messaggi inviati
    listeners: {},
    unsubCount: 0,
    async subscribeMessage(cb, params, opts) {
      this.requests.push({ params, opts });
      if (params.entity_ids.some((id) => !/^[a-z0-9_]+\.[a-z0-9_]+$/.test(id))) {
        throw { code: "invalid_entity_ids" };
      }
      const sub = { cb, params, active: true };
      this.subs.push(sub);
      // come il server: prima il result, poi lo storico come evento
      setTimeout(() => sub.active && cb(this.initialFor(params)), 5);
      setTimeout(() => sub.active && cb({ states: {} }), 10); // messaggio vuoto di fine storico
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
  console.log("Scheda");
  const conn = makeConnection();
  const t0 = now();
  // storico: un punto 30 ore fa (fuori finestra), poi valori nelle ultime 24h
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
  // sensore con tanti punti per il campionamento
  conn.history["sensor.garage"] = Array.from({ length: 5000 }, (_, i) => ({ s: String(15 + Math.sin(i / 100)), lu: t0 - 24 * 3600 + i * 17 }));

  const states = {
    "sensor.sala": stateObj("sensor.sala", "19.1", "Sala"),
    "sensor.cucina": stateObj("sensor.cucina", "19.6", "Cucina"),
    "sensor.garage": stateObj("sensor.garage", "15.2", "Garage"),
  };
  const card = w.document.createElement("sparkline-entities-card");
  card.setConfig({
    title: "Temperatura",
    refresh_minutes: 5, // opzione vecchia: deve essere ignorata
    entities: [
      { entity: "sensor.sala", name: "Sala" },
      { entity: "sensor.camera", name: "Camera" },          // non esiste
      { entity: "sensor.cucina" },
      { entity: "sensor.garage", color: "red" },
      { entity: "Sensor.Non Valido" },                       // ID non valido
    ],
  });
  card.hass = makeHass(conn, states);
  ok(conn.requests.length === 0, "nessun abbonamento finché la scheda non è nella pagina");
  w.document.body.appendChild(card);
  await sleep(30);

  ok(conn.requests.length === 1, "un solo abbonamento per tutte le entità");
  const p = conn.requests[0].params;
  ok(p.type === "history/stream" && p.minimal_response && p.no_attributes && p.significant_changes_only, "parametri history/stream come le schede native");
  ok(!p.end_time, "nessun end_time: lo stream resta attivo");
  ok(conn.requests[0].opts.resubscribe === false, "risottoscrizione automatica disattivata (gestita a mano)");
  ok(!p.entity_ids.includes("Sensor.Non Valido"), "ID non valido escluso dalla richiesta");
  ok(p.entity_ids.includes("sensor.camera"), "entità inesistente ma valida inclusa (il server lo accetta)");
  const startAge = (Date.now() - new Date(p.start_time).getTime()) / 3600000;
  ok(Math.abs(startAge - 24) < 0.01, "finestra di 24 ore");

  const root = card.shadowRoot;
  const rows = root.querySelectorAll(".row");
  ok(rows.length === 5, "5 righe");
  ok(root.querySelector(".card-header").textContent === "Temperatura", "titolo");
  const sala = rows[0];
  ok(sala.querySelector(".graph svg path"), "grafico Sala disegnato");
  ok(sala.querySelector(".extremes .max").textContent.includes("19,8"), "massima Sala 19,8");
  ok(sala.querySelector(".extremes .min").textContent.includes("18,0"), "minima Sala 18,0 (valore a inizio finestra)");
  ok(rows[1].querySelector(".secondary").textContent.includes("sensor.camera"), "Camera: mostra l'ID non trovato");
  ok(rows[1].querySelector(".graph").innerHTML === "", "Camera: nessun grafico");
  const cucinaLine = rows[2].querySelectorAll(".graph svg path")[1].getAttribute("d");
  ok((cucinaLine.match(/M/g) || []).length === 2, "Cucina: linea interrotta dove era non disponibile");
  const garageLine = rows[3].querySelectorAll(".graph svg path")[1].getAttribute("d");
  const garagePts = (garageLine.match(/[ML]/g) || []).length;
  ok(garagePts <= 125 && garagePts > 50, `Garage: 5000 punti campionati a ${garagePts}`);
  ok(rows[3].querySelector(".graph svg path[style]").getAttribute("style").includes("--red-color"), "colore per riga");
  const xs = [...sala.querySelectorAll(".graph svg path")[1].getAttribute("d").matchAll(/[ML]([\d.]+),/g)].map((m) => +m[1]);
  ok(xs[0] === 0 && Math.abs(xs[xs.length - 1] - 100) < 0.01, "il grafico va da inizio finestra ad adesso");
  ok(xs.every((x, i) => i === 0 || x >= xs[i - 1]), "punti in ordine di tempo");

  // valore in tempo reale
  conn.push("sensor.sala", "21.3", now());
  await sleep(5);
  ok(sala.querySelector(".extremes .max").textContent.includes("21,3"), "nuovo valore dallo stream: massima aggiornata in tempo reale");

  // aggiornamento hass senza cambi alle entità: niente nuovi abbonamenti
  card.hass = makeHass(conn, { ...states });
  await sleep(5);
  ok(conn.requests.length === 1, "aggiornamenti di hass non creano nuovi abbonamenti");

  // riconnessione
  conn.fire("ready");
  await sleep(30);
  ok(conn.requests.length === 2, "dopo una riconnessione si riabbona");
  ok(conn.unsubCount === 0, "(il vecchio abbonamento è già chiuso dal server)");

  // cambio config solo estetico: nessun nuovo abbonamento
  card.setConfig({ title: "Temp", entities: [{ entity: "sensor.sala" }, { entity: "sensor.camera" }, { entity: "sensor.cucina" }, { entity: "sensor.garage" }, { entity: "Sensor.Non Valido" }] });
  await sleep(30);
  ok(conn.requests.length === 2, "cambio di titolo/nomi: abbonamento mantenuto");
  ok(card.shadowRoot.querySelector(".row .graph svg"), "grafico ancora presente dopo il cambio di titolo");

  // cambio entità: vecchio annullato, nuovo creato
  card.setConfig({ entities: [{ entity: "sensor.sala" }] });
  await sleep(30);
  ok(conn.requests.length === 3 && conn.unsubCount === 1, "cambio entità: vecchio abbonamento annullato e nuovo creato");
  ok(conn.listeners.ready.length === 1, "un solo listener di riconnessione attivo");

  // rimozione dalla pagina
  card.remove();
  await sleep(10);
  ok(conn.unsubCount === 2, "rimossa dalla pagina: abbonamento annullato");
  ok((conn.listeners.ready || []).length === 0, "rimossa dalla pagina: listener di riconnessione rimosso");
  const before = conn.requests.length;
  conn.fire("ready");
  await sleep(20);
  ok(conn.requests.length === before, "dopo la rimozione nessuna risottoscrizione");

  // re-inserimento
  w.document.body.appendChild(card);
  await sleep(30);
  ok(conn.requests.length === before + 1, "rimessa nella pagina: si riabbona");
  card.remove();
  await sleep(10);

  // history non ancora caricato (riavvio di HA)
  const conn2 = makeConnection();
  const card2 = w.document.createElement("sparkline-entities-card");
  card2.setConfig({ entities: ["sensor.sala"] });
  const h2 = makeHass(conn2, states);
  h2.config = { components: [] };
  card2.hass = h2;
  w.document.body.appendChild(card2);
  await sleep(10);
  ok(conn2.requests.length === 0, "history non caricato: non si abbona");
  card2.hass = makeHass(conn2, states);
  await sleep(30);
  ok(conn2.requests.length === 1, "history caricato: si abbona");
  card2.remove();

  // errore dal server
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
  ok(conn3.requests.length === 1, "errore del server: niente tentativi a raffica");
  ok(card3.shadowRoot.querySelectorAll(".row").length === 1, "errore del server: la scheda resta visibile");
  card3.remove();

  // config non valide
  const c4 = w.document.createElement("sparkline-entities-card");
  let threw = false; try { c4.setConfig({ entities: "x" }); } catch (e) { threw = true; }
  ok(threw, "entities non lista → errore");
  threw = false; try { c4.setConfig({ entities: [{ name: "x" }] }); } catch (e) { threw = true; }
  ok(threw, "voce senza entity → errore");
  c4.setConfig({ entities: [] });
  ok(c4.getGridOptions().rows === "auto" && c4.getGridOptions().columns === 12, "getGridOptions: altezza automatica");

  console.log("\nStream (logica di unione)");
  // test diretto del comportamento di HistoryStream con una finestra di 1 ora
  const w2 = new JSDOM(`<body></body>`, { runScripts: "outside-only" }).window;
  w2.eval(code + "\nwindow.__t = { SparklineHistoryStream };");
  const S = w2.__t.SparklineHistoryStream;
  const s = new S(1);
  const n = now();
  s.processMessage({ states: { a: [{ s: "1", lu: n - 7200 }, { s: "2", lu: n - 1800 }] } });
  const r1 = s.processMessage({ states: { a: [{ s: "3", lu: n }] } });
  ok(r1.a.length === 3 && Math.abs(r1.a[0].lu - (n - 3600)) < 2 && r1.a[0].s === "1", "valore scaduto conservato come inizio finestra");
  const r2 = s.processMessage({ states: { a: [{ s: "0", lu: n - 60 }] } });
  ok(r2.a.map((x) => x.s).join() === "1,2,0,3", "valori fuori ordine riordinati");
  const r3 = s.processMessage({ states: {} });
  ok(r3 === r2, "messaggio vuoto ignorato");

  console.log("\nEditor (getConfigForm)");
  const Card = w.customElements.get("sparkline-entities-card");
  ok(typeof Card.getConfigForm === "function", "getConfigForm presente");
  ok(Card.getConfigElement === undefined, "getConfigElement rimosso (altrimenti avrebbe la precedenza)");
  ok(!w.customElements.get("sparkline-entities-card-editor"), "nessun editor personalizzato registrato");
  const form = Card.getConfigForm();
  const names = JSON.stringify(form.schema);
  ok(!names.includes("refresh") && !names.includes("show_extremes"), "schema senza opzioni obsolete");
  const entField = form.schema.find((f) => f.name === "entities");
  const obj = entField.selector.object;
  ok(obj.multiple === true && obj.reorder !== false, "lista entità multipla e riordinabile");
  ok(obj.label_field === "entity" && obj.description_field === "name" && "entity" in obj.fields && "name" in obj.fields, "label_field e description_field puntano a campi esistenti");
  ok(obj.fields.entity.required === true, "entità obbligatoria in ogni voce");
  ok(form.computeLabel({ name: "hours" }) === "Ore di storico" && form.computeHelper({ name: "hours" }).includes("24"), "etichette e aiuti in italiano");
  const throws = (cfg) => { try { form.assertConfig(cfg); return false; } catch (e) { return true; } };
  ok(!throws({ entities: [{ entity: "sensor.a" }] }), "config normale: editor visuale disponibile");
  ok(!throws({ entities: [{ entity: "sensor.a" }], refresh_minutes: 5 }), "refresh_minutes vecchio: tollerato");
  ok(throws({ entities: ["sensor.a"] }), "voci scritte come testo: rimanda allo YAML con messaggio");
  ok(throws({ entities: [], show_extremes: false }), "show_extremes: rimanda allo YAML con messaggio");

  console.log("\nCompatibilità minima/massima");
  const mk = (cfg) => { const c = w.document.createElement("sparkline-entities-card"); c.setConfig(cfg); c.hass = makeHass(makeConnection(), states); return c.hasAttribute("no-extremes"); };
  ok(mk({ entities: [{ entity: "sensor.sala" }] }) === false, "predefinito: minima e massima visibili");
  ok(mk({ entities: [{ entity: "sensor.sala" }], hide_extremes: true }) === true, "hide_extremes: true le nasconde");
  ok(mk({ entities: [{ entity: "sensor.sala" }], show_extremes: false }) === true, "vecchio show_extremes: false funziona ancora");

  console.log(`\n${passed} controlli superati`);
  process.exit(0);
})().catch((e) => { console.error("\n✗ FALLITO:", e.message || e); process.exit(1); });
