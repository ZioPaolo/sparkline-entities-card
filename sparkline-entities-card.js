/**
 * Sparkline Entities Card for Home Assistant
 * Like the built-in "Entities" card, with a mini graph (sparkline) for every entity.
 * https://github.com/ZioPaolo/sparkline-entities-card
 *
 * Example:
 *   type: custom:sparkline-entities-card
 *   title: Temperature
 *   hours: 24
 *   entities:
 *     - entity: sensor.living_room_temperature
 *       name: Living room
 *       icon: mdi:sofa          (optional)
 *       color: red              (optional)
 *   color: primary              (optional, color of all graphs)
 *   hide_extremes: true         (optional, hides minimum and maximum)
 *   thresholds:                 (optional, colors by value; also per entity)
 *     - from: 19
 *       color: green
 *
 * History arrives through a "history/stream" subscription, the same mechanism
 * used by the built-in cards (subscribeHistoryStatesTimeWindow in the frontend):
 * Home Assistant first sends the history, then pushes every new value live.
 */

const HOUR_MS = 60 * 60 * 1000;
const MAX_POINTS = 120; // maximum points drawn per graph (after downsampling)

// Same rule as homeassistant.core.valid_entity_id: a single invalid ID
// would make the server reject the whole subscription.
const VALID_ENTITY_ID = /^(?!.+__)(?!_)[\da-z_]+(?<!_)\.(?!_)[\da-z_]+(?<!_)$/;

/* ------------------------------------------------------------------ */
/*  Translations                                                       */
/* ------------------------------------------------------------------ */

/*
 * English is the fallback language.
 * To add a language: copy the "en" block, use the language code Home Assistant
 * uses (e.g. "pt-br" or "pt"), translate the values and keep the {placeholders}.
 */
const SPARKLINE_TRANSLATIONS = {
  en: {
    card_description: "List of entities with a mini graph of the recent history for each one",
    stub_title: "Temperature",
    empty_state: "Add at least one entity",
    not_found: "Not found: {entity}",
    error_entities_list: "'entities' must be a list",
    error_entity_missing: "Every item in 'entities' needs an 'entity'",
    error_editor_strings: "To use the visual editor, write every item as '- entity: sensor.xxx'",
    error_show_extremes:
      "'show_extremes' has been replaced: remove the line and use 'hide_extremes: true' to hide minimum and maximum",
    label_title: "Title",
    label_hours: "Hours to show",
    label_color: "Graph color",
    label_hide_extremes: "Hide minimum and maximum",
    label_entities: "Entities",
    helper_hours: "Empty: 24 hours",
    helper_color: "Empty: theme primary color",
    field_entity: "Entity",
    field_name: "Name",
    field_icon: "Icon",
    field_color: "Graph color",
    label_thresholds: "Color thresholds",
    helper_thresholds: "From each value upwards, the graph and the current value take the threshold color",
    field_thresholds: "Color thresholds",
    field_from: "From this value upwards",
    field_threshold_color: "Color",
    error_thresholds_list: "'thresholds' must be a list",
  },
  it: {
    card_description: "Lista di entità con un mini grafico dello storico recente per ogni voce",
    stub_title: "Temperatura",
    empty_state: "Aggiungi almeno un'entità",
    not_found: "Non trovata: {entity}",
    error_entities_list: "'entities' deve essere una lista",
    error_entity_missing: "Ogni voce in 'entities' deve avere 'entity'",
    error_editor_strings: "Per usare l'editor visuale scrivi ogni voce come '- entity: sensor.xxx'",
    error_show_extremes:
      "'show_extremes' è stato sostituito: togli la riga e usa 'hide_extremes: true' per nascondere minima e massima",
    label_title: "Titolo",
    label_hours: "Ore di storico",
    label_color: "Colore grafico",
    label_hide_extremes: "Nascondi minima e massima",
    label_entities: "Entità",
    helper_hours: "Se vuoto: 24 ore",
    helper_color: "Se vuoto: colore principale del tema",
    field_entity: "Entità",
    field_name: "Nome",
    field_icon: "Icona",
    field_color: "Colore grafico",
    label_thresholds: "Soglie di colore",
    helper_thresholds: "Da ogni valore in su, il grafico e il valore attuale prendono il colore della soglia",
    field_thresholds: "Soglie di colore",
    field_from: "Da questo valore in su",
    field_threshold_color: "Colore",
    error_thresholds_list: "'thresholds' deve essere una lista",
  },
  de: {
    card_description: "Liste von Entitäten mit einem Mini-Diagramm des Verlaufs für jede Entität",
    stub_title: "Temperatur",
    empty_state: "Füge mindestens eine Entität hinzu",
    not_found: "Nicht gefunden: {entity}",
    error_entities_list: "'entities' muss eine Liste sein",
    error_entity_missing: "Jeder Eintrag in 'entities' braucht ein 'entity'",
    error_editor_strings: "Um den visuellen Editor zu nutzen, schreibe jeden Eintrag als '- entity: sensor.xxx'",
    error_show_extremes:
      "'show_extremes' wurde ersetzt: Entferne die Zeile und nutze 'hide_extremes: true', um Minimum und Maximum auszublenden",
    label_title: "Titel",
    label_hours: "Anzuzeigende Stunden",
    label_color: "Diagrammfarbe",
    label_hide_extremes: "Minimum und Maximum ausblenden",
    label_entities: "Entitäten",
    helper_hours: "Leer: 24 Stunden",
    helper_color: "Leer: Primärfarbe des Designs",
    field_entity: "Entität",
    field_name: "Name",
    field_icon: "Symbol",
    field_color: "Diagrammfarbe",
    label_thresholds: "Farbschwellen",
    helper_thresholds: "Ab jedem Wert aufwärts übernehmen Diagramm und aktueller Wert die Farbe der Schwelle",
    field_thresholds: "Farbschwellen",
    field_from: "Ab diesem Wert aufwärts",
    field_threshold_color: "Farbe",
    error_thresholds_list: "'thresholds' muss eine Liste sein",
  },
  es: {
    card_description: "Lista de entidades con un minigráfico del historial reciente de cada una",
    stub_title: "Temperatura",
    empty_state: "Añade al menos una entidad",
    not_found: "No encontrada: {entity}",
    error_entities_list: "'entities' debe ser una lista",
    error_entity_missing: "Cada elemento de 'entities' necesita un 'entity'",
    error_editor_strings: "Para usar el editor visual, escribe cada elemento como '- entity: sensor.xxx'",
    error_show_extremes:
      "'show_extremes' se ha sustituido: elimina la línea y usa 'hide_extremes: true' para ocultar el mínimo y el máximo",
    label_title: "Título",
    label_hours: "Horas a mostrar",
    label_color: "Color del gráfico",
    label_hide_extremes: "Ocultar mínimo y máximo",
    label_entities: "Entidades",
    helper_hours: "Vacío: 24 horas",
    helper_color: "Vacío: color principal del tema",
    field_entity: "Entidad",
    field_name: "Nombre",
    field_icon: "Icono",
    field_color: "Color del gráfico",
    label_thresholds: "Umbrales de color",
    helper_thresholds: "Desde cada valor hacia arriba, el gráfico y el valor actual toman el color del umbral",
    field_thresholds: "Umbrales de color",
    field_from: "Desde este valor hacia arriba",
    field_threshold_color: "Color",
    error_thresholds_list: "'thresholds' debe ser una lista",
  },
  fr: {
    card_description: "Liste d'entités avec un mini-graphique de l'historique récent pour chacune",
    stub_title: "Température",
    empty_state: "Ajoutez au moins une entité",
    not_found: "Introuvable : {entity}",
    error_entities_list: "'entities' doit être une liste",
    error_entity_missing: "Chaque élément de 'entities' doit avoir un 'entity'",
    error_editor_strings: "Pour utiliser l'éditeur visuel, écrivez chaque élément sous la forme '- entity: sensor.xxx'",
    error_show_extremes:
      "'show_extremes' a été remplacé : supprimez la ligne et utilisez 'hide_extremes: true' pour masquer le minimum et le maximum",
    label_title: "Titre",
    label_hours: "Heures à afficher",
    label_color: "Couleur du graphique",
    label_hide_extremes: "Masquer le minimum et le maximum",
    label_entities: "Entités",
    helper_hours: "Vide : 24 heures",
    helper_color: "Vide : couleur principale du thème",
    field_entity: "Entité",
    field_name: "Nom",
    field_icon: "Icône",
    field_color: "Couleur du graphique",
    label_thresholds: "Seuils de couleur",
    helper_thresholds: "À partir de chaque valeur, le graphique et la valeur actuelle prennent la couleur du seuil",
    field_thresholds: "Seuils de couleur",
    field_from: "À partir de cette valeur",
    field_threshold_color: "Couleur",
    error_thresholds_list: "'thresholds' doit être une liste",
  },
  nl: {
    card_description: "Lijst met entiteiten met een minigrafiek van de recente geschiedenis per entiteit",
    stub_title: "Temperatuur",
    empty_state: "Voeg minstens één entiteit toe",
    not_found: "Niet gevonden: {entity}",
    error_entities_list: "'entities' moet een lijst zijn",
    error_entity_missing: "Elk item in 'entities' heeft een 'entity' nodig",
    error_editor_strings: "Schrijf elk item als '- entity: sensor.xxx' om de visuele editor te gebruiken",
    error_show_extremes:
      "'show_extremes' is vervangen: verwijder de regel en gebruik 'hide_extremes: true' om minimum en maximum te verbergen",
    label_title: "Titel",
    label_hours: "Te tonen uren",
    label_color: "Grafiekkleur",
    label_hide_extremes: "Minimum en maximum verbergen",
    label_entities: "Entiteiten",
    helper_hours: "Leeg: 24 uur",
    helper_color: "Leeg: primaire kleur van het thema",
    field_entity: "Entiteit",
    field_name: "Naam",
    field_icon: "Pictogram",
    field_color: "Grafiekkleur",
    label_thresholds: "Kleurdrempels",
    helper_thresholds: "Vanaf elke waarde nemen de grafiek en de huidige waarde de kleur van de drempel aan",
    field_thresholds: "Kleurdrempels",
    field_from: "Vanaf deze waarde en hoger",
    field_threshold_color: "Kleur",
    error_thresholds_list: "'thresholds' moet een lijst zijn",
  },
};

/**
 * The user's language: Home Assistant's user setting when `hass` is known,
 * otherwise the page language (Home Assistant sets <html lang>), otherwise the browser's.
 */
function sparklineLanguage(hass) {
  return (
    (hass && ((hass.locale && hass.locale.language) || hass.language)) ||
    (typeof document !== "undefined" && document.documentElement && document.documentElement.lang) ||
    (typeof navigator !== "undefined" && navigator.language) ||
    "en"
  );
}

/** Supported translation code for a language ("de-CH" → "de"), or undefined. */
function sparklineSupportedLanguage(lang) {
  if (!lang) return undefined;
  const code = String(lang).toLowerCase().replace("_", "-");
  if (SPARKLINE_TRANSLATIONS[code]) return code;
  const base = code.split("-")[0];
  return SPARKLINE_TRANSLATIONS[base] ? base : undefined;
}

/** Translated text for `key`, with {placeholders} filled from `vars`. Falls back to English. */
function sparklineT(key, lang, vars) {
  const code = sparklineSupportedLanguage(lang);
  const table = (code && SPARKLINE_TRANSLATIONS[code]) || {};
  let text = table[key] !== undefined ? table[key] : SPARKLINE_TRANSLATIONS.en[key];
  if (text === undefined) return key;
  if (vars) text = text.replace(/\{(\w+)\}/g, (match, name) => (name in vars ? String(vars[name]) : match));
  return text;
}

/**
 * Merges stream messages into one history per entity.
 * Port of HistoryStream (frontend/src/data/history.ts).
 * Compressed states: { s: state, lu: last_updated (seconds), lc?: last_changed }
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
      // empty messages only signal that the historical part is complete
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
          list.sort((a, b) => a.lu - b.lu); // arrived out of order
        }
      }
      // drop old values, but keep the last expired one as the starting value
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
 * History subscription with reconnection handling.
 * Port of subscribeHistoryStream (frontend/src/data/history.ts): the library's
 * automatic resubscribe is disabled, and on every "ready" event we start again
 * with a time window recomputed from "now".
 * Returns a function that cancels the subscription.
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
        /* connection already closed */
      }
    }
  };
}

/* ------------------------------------------------------------------ */
/*  Color thresholds                                                   */
/* ------------------------------------------------------------------ */

/**
 * Validated thresholds, sorted by "from" (ascending).
 * Incomplete items (no numeric "from" or no "color") are skipped, so a half-filled
 * item in the visual editor never breaks the card. With the same "from" twice,
 * the later item wins. Returns [] when there are no usable thresholds.
 */
function sparklineThresholds(list, lang) {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) throw new Error(sparklineT("error_thresholds_list", lang));
  const byFrom = new Map();
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const from = typeof item.from === "string" && item.from.trim() !== "" ? Number(item.from) : item.from;
    if (typeof from !== "number" || !Number.isFinite(from)) continue;
    if (typeof item.color !== "string" || !item.color.trim()) continue;
    byFrom.set(from, { from, color: item.color.trim() });
  }
  return [...byFrom.values()].sort((a, b) => a.from - b.from);
}

/** Color of the threshold that applies to `value` ("from this value upwards"), or undefined. */
function sparklineThresholdColor(thresholds, value) {
  let color;
  for (const t of thresholds) {
    if (value >= t.from) color = t.color;
    else break;
  }
  return color;
}

/* ------------------------------------------------------------------ */
/*  Visual editor (getConfigForm)                                      */
/* ------------------------------------------------------------------ */

// Home Assistant's own editor labels, used when the user's language is not
// translated by this card (so common fields still appear in their language).
const SPARKLINE_HA_LABELS = {
  title: "ui.panel.lovelace.editor.card.generic.title",
  hours: "ui.panel.lovelace.editor.card.generic.hours_to_show",
  color: "ui.panel.lovelace.editor.card.generic.color",
  entities: "ui.panel.lovelace.editor.card.generic.entities",
};

/** Built on every call, so the editor uses the current user language. */
function sparklineConfigForm(lang = sparklineLanguage()) {
  const t = (key) => sparklineT(key, lang);
  const has = (key) => key in SPARKLINE_TRANSLATIONS.en;
  // list of thresholds, used for the whole card and inside each entity
  const thresholdSelector = {
    object: {
      multiple: true,
      label_field: "from",
      description_field: "color",
      fields: {
        from: { label: t("field_from"), required: true, selector: { number: { mode: "box", step: "any" } } },
        color: { label: t("field_threshold_color"), required: true, selector: { ui_color: {} } },
      },
    },
  };
  return {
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
      { name: "thresholds", selector: thresholdSelector },
      {
        name: "entities",
        selector: {
          object: {
            multiple: true, // list of items, reorderable by dragging
            label_field: "entity", // item title: the entity name
            description_field: "name", // item subtitle: the custom name
            fields: {
              entity: {
                label: t("field_entity"),
                required: true,
                selector: { entity: { filter: { domain: ["sensor", "input_number", "number"] } } },
              },
              name: { label: t("field_name"), selector: { text: {} } },
              icon: { label: t("field_icon"), selector: { icon: {} } },
              color: { label: t("field_color"), selector: { ui_color: {} } },
              thresholds: { label: t("field_thresholds"), selector: thresholdSelector },
            },
          },
        },
      },
    ],
    computeLabel: (schema, localize) => {
      if (!has(`label_${schema.name}`)) return undefined;
      if (!sparklineSupportedLanguage(lang) && SPARKLINE_HA_LABELS[schema.name] && typeof localize === "function") {
        const haLabel = localize(SPARKLINE_HA_LABELS[schema.name]);
        if (haLabel) return haLabel;
      }
      return t(`label_${schema.name}`);
    },
    computeHelper: (schema) => (has(`helper_${schema.name}`) ? t(`helper_${schema.name}`) : undefined),
    // Throwing here makes Home Assistant show the message and switch to the YAML editor
    assertConfig: (config) => {
      if (config.entities !== undefined && !Array.isArray(config.entities)) {
        throw new Error(t("error_entities_list"));
      }
      if ((config.entities || []).some((e) => typeof e === "string")) {
        throw new Error(t("error_editor_strings"));
      }
      if ("show_extremes" in config) {
        throw new Error(t("error_show_extremes"));
      }
      const lists = [config.thresholds, ...(config.entities || []).map((e) => e && e.thresholds)];
      if (lists.some((l) => l !== undefined && l !== null && !Array.isArray(l))) {
        throw new Error(t("error_thresholds_list"));
      }
    },
  };
}

class SparklineEntitiesCard extends HTMLElement {
  setConfig(config) {
    const lang = sparklineLanguage(this._hass);
    if (!config || (config.entities !== undefined && !Array.isArray(config.entities))) {
      throw new Error(sparklineT("error_entities_list", lang));
    }
    const rawEntities = (config.entities || []).map((e) => (typeof e === "string" ? { entity: e } : e));
    for (const e of rawEntities) {
      if (!e || typeof e !== "object" || !e.entity) {
        throw new Error(sparklineT("error_entity_missing", lang));
      }
    }
    const thresholds = sparklineThresholds(config.thresholds, lang);
    // an entity's own thresholds replace the card's; an empty list means "not set"
    const entities = rawEntities.map((e) => {
      const own = sparklineThresholds(e.thresholds, lang);
      return { ...e, thresholds: own.length ? own : thresholds };
    });
    const hours = Number(config.hours);
    const newConfig = {
      title: config.title,
      hours: hours > 0 ? hours : 24,
      color: config.color || "primary",
      // hide_extremes is the current option; show_extremes: false still works for compatibility
      show_extremes: !(config.hide_extremes === true || config.show_extremes === false),
      entities,
    };

    const oldKey = this._config ? this._subscriptionKey(this._config) : undefined;
    this._config = newConfig;
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    this._built = false;

    // new subscription only when the entities or the time window change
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

    // first subscription, or a new attempt if "history" was not loaded yet
    if (!this._subscribed && !this._subscribeError) this._subscribe();
  }

  connectedCallback() {
    // every minute: refresh "x minutes ago" and slide the graph window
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

  /* ---------- history ---------- */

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
      if (this._subToken !== token) return; // message arrived after unsubscribing
      this._history = history;
      this._update();
    }).catch((err) => {
      if (this._subToken === token) {
        this._subscribed = undefined;
        this._subscribeError = err;
      }
      console.warn("sparkline-entities-card: history subscription failed", err);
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
   * Graph points for an entity, limited to the window [start, now].
   * Non-numeric states (e.g. "unavailable") become gaps (v = NaN).
   */
  _points(entityId) {
    const hist = this._history && this._history[entityId];
    if (!hist || !hist.length) return [];
    const end = Date.now();
    const start = end - this._config.hours * HOUR_MS;
    const toNum = (s) => (typeof s === "string" && s.trim() !== "" ? Number(s) : NaN);

    let pts = hist.map((h) => ({ t: h.lu * 1000, v: toNum(h.s) })).filter((p) => Number.isFinite(p.t));

    // value at the start of the window = last value before it
    let lastBefore = -1;
    for (let i = 0; i < pts.length; i++) if (pts[i].t <= start) lastBefore = i;
    if (lastBefore >= 0) pts = [{ t: start, v: pts[lastBefore].v }, ...pts.slice(lastBefore + 1)];

    // a value stays valid until the sensor becomes unavailable:
    // extend the line up to the moment of the gap
    const withHolds = [];
    for (let i = 0; i < pts.length; i++) {
      const prev = withHolds[withHolds.length - 1];
      if (!Number.isFinite(pts[i].v) && prev && Number.isFinite(prev.v) && pts[i].t > prev.t) {
        withHolds.push({ t: pts[i].t, v: prev.v });
      }
      withHolds.push(pts[i]);
    }
    pts = withHolds;

    // the last value stays valid until now
    const last = pts[pts.length - 1];
    if (last && Number.isFinite(last.v) && last.t < end) pts.push({ t: end, v: last.v });
    return pts;
  }

  // average per time bucket, to avoid drawing thousands of points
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
        out.push(p); // keep the gap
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

  /* ---------- rendering ---------- */

  _build() {
    const root = this.shadowRoot;
    root.innerHTML = `
      <style>
        ha-card { padding-bottom: var(--ha-space-2, 8px); container-type: inline-size; }
        /* Columns are defined once, here. Every row is a real element using
           "subgrid": it inherits the columns, so graphs stay aligned, but a row
           can never spill into the next one. */
        .rows {
          /* the name never gets less than 30% (max 96px), so it isn't crushed on narrow cards */
          --sparkline-columns: 40px minmax(min(30%, 96px), max-content) minmax(48px, 1fr) max-content max-content;
          padding-inline: var(--ha-space-4, 16px);
          display: grid;
          grid-template-columns: var(--sparkline-columns);
          column-gap: var(--ha-space-3, 12px);
        }
        :host([no-extremes]) .rows {
          --sparkline-columns: 40px minmax(min(30%, 96px), max-content) minmax(48px, 1fr) max-content;
        }
        /* very narrow card: minimum and maximum are hidden automatically */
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
        /* browsers without subgrid: each row has its own columns (graphs may not align, but rows never break) */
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
        ${this._config.entities.length ? "" : `<div class="card-content empty">${this._esc(sparklineT("empty_state", sparklineLanguage(this._hass)))}</div>`}
      </ha-card>
    `;
    const rows = root.querySelector(".rows");
    this._rows = this._config.entities.map((cfg, i) => {
      const row = document.createElement("div");
      row.className = "row";
      row.tabIndex = 0; // keyboard reachable, like the built-in rows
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
        r.secondary.textContent = sparklineT("not_found", this._lang(), { entity: r.cfg.entity });
        r.value.textContent = "";
        r.value.style.color = "";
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
      // the current value takes the color of its threshold (normal text color otherwise)
      const current = typeof st.state === "string" && st.state.trim() !== "" ? Number(st.state) : NaN;
      const valueColor = Number.isFinite(current) ? sparklineThresholdColor(r.cfg.thresholds, current) : undefined;
      r.value.style.color = valueColor ? this._resolveColor(valueColor) : "";

      const pts = this._points(r.cfg.entity);
      r.graph.innerHTML = this._sparkline(
        this._downsample(pts),
        r.idx,
        r.cfg.color || this._config.color,
        r.cfg.thresholds
      );

      // minimum and maximum come from the full data, not the averaged points
      const vals = pts.map((p) => p.v).filter(Number.isFinite);
      if (!r.extremes) continue; // minimum and maximum hidden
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
    return sparklineLanguage(this._hass);
  }

  // accepts Home Assistant color names ("red", "primary"...) or CSS colors
  _resolveColor(c) {
    if (!c || !/^[\w#(),.%\s-]+$/.test(c)) return "var(--primary-color)";
    if (/^(#|rgb|hsl|var\()/i.test(c)) return c;
    return `var(--${c}-color, ${c})`;
  }

  /**
   * Vertical color stops (offset 0 = top, 1 = bottom of the drawing) with hard
   * transitions where a threshold crosses the graph. Without thresholds: one color.
   */
  _colorStops(thresholds, baseColor, valueAtY, yOfValue, H) {
    const colorAt = (v) => this._resolveColor(sparklineThresholdColor(thresholds, v) || baseColor);
    const stops = [[0, colorAt(valueAtY(0))]];
    for (const t of [...thresholds].reverse()) {
      const offset = yOfValue(t.from) / H;
      if (offset <= 0 || offset >= 1) continue; // threshold outside the visible range
      const below = thresholds.filter((x) => x.from < t.from);
      const colorBelow = this._resolveColor(below.length ? below[below.length - 1].color : baseColor);
      stops.push([offset, this._resolveColor(t.color)], [offset, colorBelow]);
    }
    stops.push([1, colorAt(valueAtY(H))]);
    return stops;
  }

  _sparkline(points, idx, rawColor, thresholds = []) {
    const numeric = points.filter((p) => Number.isFinite(p.v));
    if (numeric.length < 2) return "";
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
    const yNum = (v) => pad + (1 - (v - min) / (max - min)) * (H - pad * 2);
    const y = (v) => yNum(v).toFixed(2);
    const valueAtY = (py) => min + (1 - (py - pad) / (H - pad * 2)) * (max - min);

    // break the line where the sensor was unavailable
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

    // Line and area share the same vertical color stops, in drawing coordinates
    // (userSpaceOnUse), so each part of the line gets the color of its value.
    // The area fades out downwards through a mask shaped like the area itself.
    const stops = this._colorStops(thresholds, rawColor, valueAtY, yNum, H)
      .map(([o, c]) => `<stop offset="${(o * 100).toFixed(3)}%" style="stop-color:${c}"/>`)
      .join("");
    const cid = `c${idx}`;
    const fid = `f${idx}`;
    const mid = `m${idx}`;

    return `
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
        <defs>
          <linearGradient id="${cid}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="${H}">${stops}</linearGradient>
          <linearGradient id="${fid}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" style="stop-color:#fff;stop-opacity:0.35"/>
            <stop offset="100%" style="stop-color:#fff;stop-opacity:0"/>
          </linearGradient>
          <mask id="${mid}" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}">
            <path d="${area}" fill="url(#${fid})"/>
          </mask>
        </defs>
        <path d="${area}" fill="url(#${cid})" mask="url(#${mid})" stroke="none"/>
        <path d="${line}" fill="none" stroke="url(#${cid})" stroke-width="1.8"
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

  // like the built-in Entities card: 2 for the title + 1 per entity
  getCardSize() {
    if (!this._config) return 1;
    return (this._config.title ? 2 : 0) + (this._config.entities.length || 1);
  }

  // height follows the content, like the built-in Entities card
  getGridOptions() {
    return { columns: 12, rows: "auto", min_columns: 6 };
  }

  // Declarative visual editor: Home Assistant draws the form (official API)
  static getConfigForm() {
    return sparklineConfigForm();
  }

  static getStubConfig(hass) {
    const temps = Object.keys(hass.states)
      .filter((id) => id.startsWith("sensor.") && hass.states[id].attributes.device_class === "temperature")
      .slice(0, 4);
    return {
      title: sparklineT("stub_title", sparklineLanguage(hass)),
      hours: 24,
      entities: temps.map((entity) => ({ entity })),
    };
  }
}

customElements.define("sparkline-entities-card", SparklineEntitiesCard);

window.customCards = window.customCards || [];
window.customCards.push({
  type: "sparkline-entities-card",
  name: "Sparkline Entities Card",
  description: sparklineT("card_description", sparklineLanguage()),
  preview: true,
});
