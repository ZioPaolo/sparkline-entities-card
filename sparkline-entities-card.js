/**
 * Sparkline Entities Card per Home Assistant
 * Come la scheda "Entities", ma con un mini grafico per ogni voce.
 *
 * Esempio:
 *   type: custom:sparkline-entities-card
 *   title: Temperatura
 *   hours: 24
 *   entities:
 *     - entity: sensor.temperatura_sala
 *       name: Sala
 *       icon: mdi:sofa          (facoltativo)
 *       color: red              (facoltativo)
 *   color: primary              (facoltativo, colore di tutti i grafici)
 *   hide_extremes: true         (facoltativo, nasconde minima e massima)
 *
 * Lo storico arriva con un abbonamento "history/stream", lo stesso meccanismo
 * usato dalle schede native (subscribeHistoryStatesTimeWindow nel frontend):
 * Home Assistant invia prima lo storico e poi ogni nuovo valore in tempo reale.
 */

const HOUR_MS = 60 * 60 * 1000;
const MAX_POINTS = 120; // punti massimi disegnati per grafico (dopo il campionamento)

// Stessa regola di homeassistant.core.valid_entity_id: un ID non valido
// farebbe rifiutare l'intero abbonamento al server.
const VALID_ENTITY_ID = /^(?!.+__)(?!_)[\da-z_]+(?<!_)\.(?!_)[\da-z_]+(?<!_)$/;

/**
 * Unisce i messaggi dello stream in uno storico unico per entità.
 * Porting di HistoryStream (frontend/src/data/history.ts).
 * Stati compressi: { s: stato, lu: last_updated (secondi), lc?: last_changed }
 */
class SparklineHistoryStream {
  constructor(hoursToShow) {
    this.hoursToShow = hoursToShow;
    this.combinedHistory = {};
  }

  processMessage(message) {
    const incoming = (message && message.states) || {};
    if (!Object.keys(this.combinedHistory).length) {
      this.combinedHistory = incoming;
      return this.combinedHistory;
    }
    if (!Object.keys(incoming).length) {
      // i messaggi vuoti indicano solo che lo storico è finito
      return this.combinedHistory;
    }
    const purgeBefore = (Date.now() - this.hoursToShow * HOUR_MS) / 1000;
    const result = {};
    const ids = new Set([...Object.keys(this.combinedHistory), ...Object.keys(incoming)]);
    for (const id of ids) {
      const old = this.combinedHistory[id];
      const add = incoming[id];
      if (!old) {
        result[id] = add;
        continue;
      }
      let list = old;
      if (add && add.length) {
        list = old.concat(add);
        if (old.length && add[0].lu < old[old.length - 1].lu) {
          list.sort((a, b) => a.lu - b.lu); // arrivati fuori ordine
        }
      }
      // elimina i valori vecchi, ma conserva l'ultimo scaduto come valore iniziale
      const kept = [];
      let lastExpired;
      for (const st of list) {
        if (st.lu < purgeBefore) lastExpired = st;
        else kept.push(st);
      }
      if (lastExpired && !(kept.length && kept[0].lu === purgeBefore)) {
        kept.unshift({ ...lastExpired, lu: purgeBefore, lc: undefined });
      }
      result[id] = lastExpired ? kept : list;
    }
    this.combinedHistory = result;
    return this.combinedHistory;
  }
}

/**
 * Abbonamento allo storico con gestione della riconnessione.
 * Porting di subscribeHistoryStream (frontend/src/data/history.ts): la
 * risottoscrizione automatica della libreria è disattivata e a ogni "ready"
 * si riparte con una finestra temporale ricalcolata su "adesso".
 * Restituisce una funzione per annullare l'abbonamento.
 */
async function subscribeSparklineHistory(connection, entityIds, hours, callback) {
  let currentUnsub;
  let disposed = false;

  const doSubscribe = async () => {
    const stream = new SparklineHistoryStream(hours);
    const unsub = await connection.subscribeMessage(
      (message) => callback(stream.processMessage(message)),
      {
        type: "history/stream",
        entity_ids: entityIds,
        start_time: new Date(Date.now() - hours * HOUR_MS).toISOString(),
        minimal_response: true,
        significant_changes_only: true,
        no_attributes: true,
      },
      { resubscribe: false }
    );
    if (disposed) {
      unsub().catch(() => undefined);
      return;
    }
    currentUnsub = unsub;
  };

  const onReady = () => {
    if (disposed) return;
    currentUnsub = undefined;
    doSubscribe().catch(() => undefined);
  };

  await doSubscribe();
  connection.addEventListener("ready", onReady);

  return async () => {
    disposed = true;
    connection.removeEventListener("ready", onReady);
    if (currentUnsub) {
      try {
        await currentUnsub();
      } catch (e) {
        /* connessione già chiusa */
      }
    }
  };
}

/* ------------------------------------------------------------------ */
/*  Editor visuale (getConfigForm)                                     */
/* ------------------------------------------------------------------ */

const SPARKLINE_LABELS = {
  title: "Titolo",
  hours: "Ore di storico",
  color: "Colore grafico",
  hide_extremes: "Nascondi minima e massima",
  entities: "Entità",
};

const SPARKLINE_HELPERS = {
  hours: "Se vuoto: 24 ore",
  color: "Se vuoto: colore principale del tema",
};

const SPARKLINE_CONFIG_FORM = {
  schema: [
    { name: "title", selector: { text: {} } },
    {
      type: "grid",
      name: "",
      column_min_width: "200px",
      schema: [
        { name: "hours", selector: { number: { min: 1, max: 168, step: 1, mode: "box", unit_of_measurement: "h" } } },
        { name: "color", selector: { ui_color: {} } },
      ],
    },
    { name: "hide_extremes", selector: { boolean: {} } },
    {
      name: "entities",
      selector: {
        object: {
          multiple: true, // lista di voci, riordinabili trascinandole
          label_field: "entity", // titolo di ogni voce: il nome del sensore
          description_field: "name", // sottotitolo: il nome personalizzato
          fields: {
            entity: {
              label: "Entità",
              required: true,
              selector: { entity: { filter: { domain: ["sensor", "input_number", "number"] } } },
            },
            name: { label: "Nome", selector: { text: {} } },
            icon: { label: "Icona", selector: { icon: {} } },
            color: { label: "Colore grafico", selector: { ui_color: {} } },
          },
        },
      },
    },
  ],
  computeLabel: (schema) => SPARKLINE_LABELS[schema.name],
  computeHelper: (schema) => SPARKLINE_HELPERS[schema.name],
  // se lanciano un errore, Home Assistant mostra il messaggio e passa all'editor YAML
  assertConfig: (config) => {
    if (config.entities !== undefined && !Array.isArray(config.entities)) {
      throw new Error("'entities' deve essere una lista");
    }
    if ((config.entities || []).some((e) => typeof e === "string")) {
      throw new Error("Per usare l'editor visuale scrivi ogni voce come '- entity: sensor.xxx'");
    }
    if ("show_extremes" in config) {
      throw new Error("'show_extremes' è stato sostituito: togli la riga e usa 'hide_extremes: true' per nascondere minima e massima");
    }
  },
};

class SparklineEntitiesCard extends HTMLElement {
  setConfig(config) {
    if (!config || (config.entities !== undefined && !Array.isArray(config.entities))) {
      throw new Error("'entities' deve essere una lista");
    }
    const entities = (config.entities || []).map((e) => (typeof e === "string" ? { entity: e } : e));
    for (const e of entities) {
      if (!e || typeof e !== "object" || !e.entity) {
        throw new Error("Ogni voce in 'entities' deve avere 'entity'");
      }
    }
    const hours = Number(config.hours);
    const newConfig = {
      title: config.title,
      hours: hours > 0 ? hours : 24,
      color: config.color || "primary",
      // hide_extremes è l'opzione attuale; show_extremes: false resta valido per compatibilità
      show_extremes: !(config.hide_extremes === true || config.show_extremes === false),
      entities,
    };

    const oldKey = this._config ? this._subscriptionKey(this._config) : undefined;
    this._config = newConfig;
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    this._built = false;

    // nuovo abbonamento solo se cambiano entità o finestra temporale
    if (oldKey !== this._subscriptionKey(newConfig)) {
      this._unsubscribe();
      this._history = undefined;
    }
    if (this._hass) {
      this._build();
      this._update();
      this._subscribe();
    }
  }

  set hass(hass) {
    const old = this._hass;
    this._hass = hass;
    if (!this._config) return;
    if (!this._built) this._build();

    const changed =
      !old || this._config.entities.some((e) => old.states[e.entity] !== hass.states[e.entity]);
    if (changed) this._update();

    // primo abbonamento, oppure nuovo tentativo se "history" non era ancora caricato
    if (!this._subscribed && !this._subscribeError) this._subscribe();
  }

  connectedCallback() {
    // ogni minuto: aggiorna "x minuti fa" e fa scorrere la finestra del grafico
    clearInterval(this._timer);
    this._timer = setInterval(() => this._update(), 60 * 1000);
    if (this._config && this._hass) {
      this._update();
      this._subscribe();
    }
  }

  disconnectedCallback() {
    clearInterval(this._timer);
    this._timer = undefined;
    this._unsubscribe();
  }

  /* ---------- storico ---------- */

  _entityIds(config = this._config) {
    return [...new Set(config.entities.map((e) => e.entity))].filter((id) => VALID_ENTITY_ID.test(id));
  }

  _subscriptionKey(config) {
    return `${config.hours}|${this._entityIds(config).sort().join(",")}`;
  }

  _subscribe() {
    const hass = this._hass;
    if (!hass || !this._config || !this.isConnected || this._subscribed) return;
    if (!hass.connection || !hass.config?.components?.includes("history")) return;
    const ids = this._entityIds();
    if (!ids.length) return;

    const token = {};
    this._subToken = token;
    this._subscribed = subscribeSparklineHistory(hass.connection, ids, this._config.hours, (history) => {
      if (this._subToken !== token) return; // messaggio arrivato dopo l'annullamento
      this._history = history;
      this._update();
    }).catch((err) => {
      if (this._subToken === token) {
        this._subscribed = undefined;
        this._subscribeError = err;
      }
      console.warn("sparkline-entities-card: abbonamento allo storico non riuscito", err);
      return undefined;
    });
  }

  _unsubscribe() {
    this._subToken = undefined;
    this._subscribeError = undefined;
    if (this._subscribed) {
      this._subscribed.then((unsub) => unsub && unsub()).catch(() => undefined);
      this._subscribed = undefined;
    }
  }

  /**
   * Punti del grafico per un'entità, limitati alla finestra [inizio, adesso].
   * Gli stati non numerici (es. "unavailable") diventano interruzioni (v = NaN).
   */
  _points(entityId) {
    const hist = this._history && this._history[entityId];
    if (!hist || !hist.length) return [];
    const end = Date.now();
    const start = end - this._config.hours * HOUR_MS;
    const toNum = (s) => (typeof s === "string" && s.trim() !== "" ? Number(s) : NaN);

    let pts = hist.map((h) => ({ t: h.lu * 1000, v: toNum(h.s) })).filter((p) => Number.isFinite(p.t));

    // valore all'inizio della finestra = ultimo valore precedente
    let lastBefore = -1;
    for (let i = 0; i < pts.length; i++) if (pts[i].t <= start) lastBefore = i;
    if (lastBefore >= 0) pts = [{ t: start, v: pts[lastBefore].v }, ...pts.slice(lastBefore + 1)];

    // un valore resta valido finché il sensore non diventa non disponibile:
    // prolunga la linea fino al momento dell'interruzione
    const withHolds = [];
    for (let i = 0; i < pts.length; i++) {
      const prev = withHolds[withHolds.length - 1];
      if (!Number.isFinite(pts[i].v) && prev && Number.isFinite(prev.v) && pts[i].t > prev.t) {
        withHolds.push({ t: pts[i].t, v: prev.v });
      }
      withHolds.push(pts[i]);
    }
    pts = withHolds;

    // il valore resta valido fino ad adesso
    const last = pts[pts.length - 1];
    if (last && Number.isFinite(last.v) && last.t < end) pts.push({ t: end, v: last.v });
    return pts;
  }

  // media per intervalli di tempo, per non disegnare migliaia di punti
  _downsample(pts) {
    if (pts.length <= MAX_POINTS) return pts;
    const first = pts[0];
    const last = pts[pts.length - 1];
    const size = (last.t - first.t) / MAX_POINTS || 1;
    const out = [first];
    let bucket = -1;
    let n = 0;
    let sumV = 0;
    let sumT = 0;
    const flush = () => {
      if (n) out.push({ t: sumT / n, v: sumV / n });
      n = sumV = sumT = 0;
    };
    for (const p of pts.slice(1, -1)) {
      if (!Number.isFinite(p.v)) {
        flush();
        out.push(p); // mantiene l'interruzione
        bucket = -1;
        continue;
      }
      const b = Math.floor((p.t - first.t) / size);
      if (b !== bucket) {
        flush();
        bucket = b;
      }
      n++;
      sumV += p.v;
      sumT += p.t;
    }
    flush();
    out.push(last);
    return out;
  }

  /* ---------- disegno ---------- */

  _build() {
    const root = this.shadowRoot;
    root.innerHTML = `
      <style>
        ha-card { padding-bottom: var(--ha-space-2, 8px); container-type: inline-size; }
        /* Le colonne sono definite una sola volta qui. Ogni riga è un elemento
           vero che usa "subgrid": eredita le colonne, quindi i grafici restano
           allineati, ma una riga non può mai invadere quella successiva. */
        .rows {
          /* il nome non scende sotto il 30% (max 96px): nelle schede strette non viene schiacciato */
          --sparkline-columns: 40px minmax(min(30%, 96px), max-content) minmax(48px, 1fr) max-content max-content;
          padding-inline: var(--ha-space-4, 16px);
          display: grid;
          grid-template-columns: var(--sparkline-columns);
          column-gap: var(--ha-space-3, 12px);
        }
        :host([no-extremes]) .rows {
          --sparkline-columns: 40px minmax(min(30%, 96px), max-content) minmax(48px, 1fr) max-content;
        }
        /* scheda molto stretta: minima e massima nascoste automaticamente */
        @container (max-width: 380px) {
          .rows { --sparkline-columns: 40px minmax(min(30%, 96px), max-content) minmax(48px, 1fr) max-content; }
          .extremes { display: none !important; }
        }
        .row {
          grid-column: 1 / -1;
          display: grid;
          grid-template-columns: subgrid;
          align-items: center;
          min-height: 56px;
          cursor: pointer;
          outline: none;
          border-radius: var(--ha-border-radius-md, 8px);
          transition: background-color 180ms ease-in-out;
        }
        /* browser senza subgrid: ogni riga ha le sue colonne (grafici forse non allineati, ma niente righe rotte) */
        @supports not (grid-template-columns: subgrid) {
          .row { grid-template-columns: 40px minmax(0, 30%) minmax(60px, 1fr) max-content max-content; column-gap: var(--ha-space-3, 12px); }
          :host([no-extremes]) .row { grid-template-columns: 40px minmax(0, 30%) minmax(60px, 1fr) max-content; }
        }
        .row:focus-visible { background-color: var(--primary-background-color); }
        .row > div { display: flex; align-items: center; min-width: 0; }
        .icon { justify-content: center; color: var(--state-icon-color); }
        .row.unavailable .icon { color: var(--state-unavailable-color, #bdbdbd); }
        .info { flex-direction: column; align-items: flex-start !important; justify-content: center; overflow: hidden; }
        .name, .secondary { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
        .secondary { color: var(--secondary-text-color); font-size: 0.9em; }
        .graph svg { width: 100%; height: 44px; display: block; overflow: visible; }
        .row.unavailable .graph { opacity: 0.35; }
        .extremes {
          flex-direction: column; align-items: flex-end !important; justify-content: center;
          font-size: 0.75em; line-height: 1.35; color: var(--secondary-text-color); white-space: nowrap;
        }
        .extremes .max { color: var(--error-color, #db4437); }
        .extremes .min { color: var(--info-color, #039be5); }
        .value { justify-content: flex-end; white-space: nowrap; font-weight: 500; direction: ltr; }
        .empty { color: var(--secondary-text-color); }
      </style>
      <ha-card>
        <h1 class="card-header" style="display:${this._config.title ? "block" : "none"}">${this._esc(this._config.title || "")}</h1>
        <div class="rows"></div>
        ${this._config.entities.length ? "" : `<div class="card-content empty">Aggiungi almeno un'entità</div>`}
      </ha-card>
    `;
    const rows = root.querySelector(".rows");
    this._rows = this._config.entities.map((cfg, i) => {
      const row = document.createElement("div");
      row.className = "row";
      row.tabIndex = 0; // raggiungibile da tastiera, come le righe native
      row.innerHTML = `
        <div class="icon"><ha-state-icon></ha-state-icon></div>
        <div class="info"><div class="name"></div><div class="secondary"></div></div>
        <div class="graph"></div>
        ${this._config.show_extremes ? `<div class="extremes"></div>` : ""}
        <div class="value"></div>
      `;
      const openMoreInfo = () => {
        this.dispatchEvent(
          new CustomEvent("hass-more-info", {
            detail: { entityId: cfg.entity },
            bubbles: true,
            composed: true,
          })
        );
      };
      row.addEventListener("click", openMoreInfo);
      row.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          openMoreInfo();
        }
      });
      rows.appendChild(row);
      return {
        cfg,
        idx: i,
        row,
        icon: row.querySelector("ha-state-icon"),
        name: row.querySelector(".name"),
        secondary: row.querySelector(".secondary"),
        graph: row.querySelector(".graph"),
        extremes: row.querySelector(".extremes"),
        value: row.querySelector(".value"),
      };
    });
    if (this._config.show_extremes) this.removeAttribute("no-extremes");
    else this.setAttribute("no-extremes", "");
    this._built = true;
  }

  _update() {
    if (!this._built || !this._hass) return;
    const hass = this._hass;
    for (const r of this._rows) {
      const st = hass.states[r.cfg.entity];
      if (!st) {
        r.row.classList.add("unavailable");
        r.icon.stateObj = undefined;
        r.icon.icon = r.cfg.icon || "mdi:alert-circle-outline";
        r.name.textContent = r.cfg.name || r.cfg.entity;
        r.secondary.textContent = `Non trovata: ${r.cfg.entity}`;
        r.value.textContent = "";
        r.graph.innerHTML = "";
        if (r.extremes) r.extremes.innerHTML = "";
        continue;
      }
      const unavailable = st.state === "unavailable" || st.state === "unknown";
      r.row.classList.toggle("unavailable", unavailable);

      r.icon.hass = hass;
      r.icon.stateObj = st;
      r.icon.icon = r.cfg.icon;

      r.name.textContent = r.cfg.name || st.attributes.friendly_name || r.cfg.entity;
      r.secondary.textContent = this._relTime(st.last_updated);
      r.value.textContent = hass.formatEntityState
        ? hass.formatEntityState(st)
        : `${st.state} ${st.attributes.unit_of_measurement || ""}`.trim();

      const pts = this._points(r.cfg.entity);
      r.graph.innerHTML = this._sparkline(this._downsample(pts), r.idx, r.cfg.color || this._config.color);

      // minima e massima calcolate sui dati originali, non su quelli campionati
      const vals = pts.map((p) => p.v).filter(Number.isFinite);
      if (!r.extremes) continue; // minima e massima nascoste
      if (vals.length) {
        const unit = st.attributes.unit_of_measurement || "";
        const fmt = (v) => this._esc(this._num(v) + (unit ? ` ${unit}` : ""));
        r.extremes.innerHTML =
          `<span class="max">▲ ${fmt(Math.max(...vals))}</span>` +
          `<span class="min">▼ ${fmt(Math.min(...vals))}</span>`;
      } else {
        r.extremes.innerHTML = "";
      }
    }
  }

  _num(v) {
    return new Intl.NumberFormat(this._lang(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(v);
  }

  _lang() {
    return (this._hass.locale && this._hass.locale.language) || this._hass.language || "it";
  }

  // accetta nomi del selettore colori di HA ("red", "primary"...) oppure colori CSS
  _resolveColor(c) {
    if (!c || !/^[\w#(),.%\s-]+$/.test(c)) return "var(--primary-color)";
    if (/^(#|rgb|hsl|var\()/i.test(c)) return c;
    return `var(--${c}-color, ${c})`;
  }

  _sparkline(points, idx, rawColor) {
    const numeric = points.filter((p) => Number.isFinite(p.v));
    if (numeric.length < 2) return "";
    const color = this._resolveColor(rawColor);
    const W = 100;
    const H = 44;
    const pad = 3;
    const end = Date.now();
    const start = end - this._config.hours * HOUR_MS;
    let min = Math.min(...numeric.map((p) => p.v));
    let max = Math.max(...numeric.map((p) => p.v));
    if (max - min < 0.5) {
      const mid = (max + min) / 2;
      min = mid - 0.25;
      max = mid + 0.25;
    }
    const x = (t) => (((Math.min(Math.max(t, start), end) - start) / (end - start)) * W).toFixed(2);
    const y = (v) => (pad + (1 - (v - min) / (max - min)) * (H - pad * 2)).toFixed(2);

    // spezza la linea dove il sensore era non disponibile
    const segments = [];
    let cur = [];
    for (const p of points) {
      if (Number.isFinite(p.v)) cur.push(p);
      else if (cur.length) {
        segments.push(cur);
        cur = [];
      }
    }
    if (cur.length) segments.push(cur);

    let line = "";
    let area = "";
    for (const seg of segments) {
      if (seg.length < 2) continue;
      const d = seg.map((p, i) => `${i ? "L" : "M"}${x(p.t)},${y(p.v)}`).join(" ");
      line += d + " ";
      area += `${d} L${x(seg[seg.length - 1].t)},${H} L${x(seg[0].t)},${H} Z `;
    }
    if (!line) return "";
    const gid = `g${idx}`;

    return `
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
        <defs>
          <linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" style="stop-color:${color};stop-opacity:0.35"/>
            <stop offset="100%" style="stop-color:${color};stop-opacity:0"/>
          </linearGradient>
        </defs>
        <path d="${area}" fill="url(#${gid})" stroke="none"/>
        <path d="${line}" fill="none" style="stroke:${color}" stroke-width="1.8"
              stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
      </svg>`;
  }

  _relTime(iso) {
    const rtf = new Intl.RelativeTimeFormat(this._lang(), { numeric: "auto" });
    const diff = (new Date(iso).getTime() - Date.now()) / 1000;
    const units = [
      ["year", 31536000],
      ["month", 2592000],
      ["day", 86400],
      ["hour", 3600],
      ["minute", 60],
      ["second", 1],
    ];
    for (const [unit, sec] of units) {
      if (Math.abs(diff) >= sec || unit === "second") return rtf.format(Math.round(diff / sec), unit);
    }
    return "";
  }

  _esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // come la scheda Entities nativa: 2 per il titolo + 1 per entità
  getCardSize() {
    if (!this._config) return 1;
    return (this._config.title ? 2 : 0) + (this._config.entities.length || 1);
  }

  // altezza automatica in base al contenuto, come la scheda Entities nativa
  getGridOptions() {
    return { columns: 12, rows: "auto", min_columns: 6 };
  }

  // Editor visuale dichiarativo: il form lo disegna Home Assistant (API ufficiale)
  static getConfigForm() {
    return SPARKLINE_CONFIG_FORM;
  }

  static getStubConfig(hass) {
    const temps = Object.keys(hass.states)
      .filter((id) => id.startsWith("sensor.") && hass.states[id].attributes.device_class === "temperature")
      .slice(0, 4);
    return { title: "Temperatura", hours: 24, entities: temps.map((entity) => ({ entity })) };
  }
}

customElements.define("sparkline-entities-card", SparklineEntitiesCard);


window.customCards = window.customCards || [];
window.customCards.push({
  type: "sparkline-entities-card",
  name: "Sparkline Entities Card",
  description: "Lista di entità con un mini grafico dello storico per ogni voce",
  preview: true,
});
