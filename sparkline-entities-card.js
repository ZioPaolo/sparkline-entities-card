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
 *   show_extremes: true         (optional, minimum and maximum next to the graphs)
 *   show_average: true          (optional, dashed line at the time-weighted average)
 *   show_trend: true            (optional, rising/falling/stable arrow over the last hour)
 *   thresholds:                 (optional, colors by value; also per entity)
 *     - from: 19
 *       color: green
 *
 * History arrives through a "history/stream" subscription, the same mechanism
 * used by the built-in cards (subscribeHistoryStatesTimeWindow in the frontend):
 * Home Assistant first sends the history, then pushes every new value live.
 */

const SPARKLINE_VERSION = "0.4.0-beta"; // bumped before every release
const HOUR_MS = 60 * 60 * 1000;
const MAX_POINTS = 120; // maximum points drawn per graph (after downsampling)
const SUBSCRIBE_RETRY_MS = 30 * 1000; // new attempt after a failed history subscription
const PURGE_SLACK_S = 60; // expired history is dropped in batches of at least a minute

// Same rule as homeassistant.core.valid_entity_id: a single invalid ID
// would make the server reject the whole subscription. Written without lookbehind,
// which Safari before 16.4 (common on older wall-mounted iPads) cannot parse.
const VALID_ENTITY_ID = /^(?!.+__)(?!_)[\da-z_]*[\da-z]\.(?!_)[\da-z_]*[\da-z]$/;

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
    label_title: "Title",
    label_hours: "Hours to show",
    label_color: "Graph color",
    label_show_extremes: "Show minimum and maximum",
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
    label_show_average: "Show average line",
    helper_show_average: "Dashed line at the average of the period, weighted by time; with minimum and maximum on, its value appears between them",
    label_show_trend: "Show trend arrow",
    helper_show_trend: "Arrow next to the value: rising, falling or stable compared with one hour ago",
    trend_title: "{delta} in the last hour",
    error_hide_extremes:
      "'hide_extremes' has been replaced: remove the line and use 'show_extremes: true' to show minimum and maximum",
    average_title: "Average of the period, weighted by time",
  },
  it: {
    card_description: "Lista di entità con un mini grafico dello storico recente per ogni voce",
    stub_title: "Temperatura",
    empty_state: "Aggiungi almeno un'entità",
    not_found: "Non trovata: {entity}",
    error_entities_list: "'entities' deve essere una lista",
    error_entity_missing: "Ogni voce in 'entities' deve avere 'entity'",
    error_editor_strings: "Per usare l'editor visuale scrivi ogni voce come '- entity: sensor.xxx'",
    label_title: "Titolo",
    label_hours: "Ore di storico",
    label_color: "Colore grafico",
    label_show_extremes: "Mostra minima e massima",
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
    label_show_average: "Mostra linea della media",
    helper_show_average: "Linea tratteggiata alla media del periodo, pesata sul tempo; con minima e massima attive, il suo valore compare tra le due",
    label_show_trend: "Mostra freccia di tendenza",
    helper_show_trend: "Freccia accanto al valore: in salita, in discesa o stabile rispetto a un'ora fa",
    trend_title: "{delta} nell'ultima ora",
    error_hide_extremes:
      "'hide_extremes' è stato sostituito: togli la riga e usa 'show_extremes: true' per mostrare minima e massima",
    average_title: "Media del periodo, pesata sul tempo",
  },
  de: {
    card_description: "Liste von Entitäten mit einem Mini-Diagramm des Verlaufs für jede Entität",
    stub_title: "Temperatur",
    empty_state: "Füge mindestens eine Entität hinzu",
    not_found: "Nicht gefunden: {entity}",
    error_entities_list: "'entities' muss eine Liste sein",
    error_entity_missing: "Jeder Eintrag in 'entities' braucht ein 'entity'",
    error_editor_strings: "Um den visuellen Editor zu nutzen, schreibe jeden Eintrag als '- entity: sensor.xxx'",
    label_title: "Titel",
    label_hours: "Anzuzeigende Stunden",
    label_color: "Diagrammfarbe",
    label_show_extremes: "Minimum und Maximum anzeigen",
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
    label_show_average: "Durchschnittslinie anzeigen",
    helper_show_average: "Gestrichelte Linie beim zeitgewichteten Durchschnitt des Zeitraums; mit Minimum und Maximum erscheint sein Wert zwischen beiden",
    label_show_trend: "Trendpfeil anzeigen",
    helper_show_trend: "Pfeil neben dem Wert: steigend, fallend oder stabil im Vergleich zu vor einer Stunde",
    trend_title: "{delta} in der letzten Stunde",
    error_hide_extremes:
      "'hide_extremes' wurde ersetzt: Entferne die Zeile und nutze 'show_extremes: true', um Minimum und Maximum anzuzeigen",
    average_title: "Zeitgewichteter Durchschnitt des Zeitraums",
  },
  es: {
    card_description: "Lista de entidades con un minigráfico del historial reciente de cada una",
    stub_title: "Temperatura",
    empty_state: "Añade al menos una entidad",
    not_found: "No encontrada: {entity}",
    error_entities_list: "'entities' debe ser una lista",
    error_entity_missing: "Cada elemento de 'entities' necesita un 'entity'",
    error_editor_strings: "Para usar el editor visual, escribe cada elemento como '- entity: sensor.xxx'",
    label_title: "Título",
    label_hours: "Horas a mostrar",
    label_color: "Color del gráfico",
    label_show_extremes: "Mostrar mínimo y máximo",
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
    label_show_average: "Mostrar línea de la media",
    helper_show_average: "Línea discontinua en la media del periodo, ponderada por el tiempo; con mínimo y máximo activos, su valor aparece entre ambos",
    label_show_trend: "Mostrar flecha de tendencia",
    helper_show_trend: "Flecha junto al valor: subiendo, bajando o estable respecto a hace una hora",
    trend_title: "{delta} en la última hora",
    error_hide_extremes:
      "'hide_extremes' se ha sustituido: elimina la línea y usa 'show_extremes: true' para mostrar el mínimo y el máximo",
    average_title: "Media del periodo, ponderada por el tiempo",
  },
  fr: {
    card_description: "Liste d'entités avec un mini-graphique de l'historique récent pour chacune",
    stub_title: "Température",
    empty_state: "Ajoutez au moins une entité",
    not_found: "Introuvable : {entity}",
    error_entities_list: "'entities' doit être une liste",
    error_entity_missing: "Chaque élément de 'entities' doit avoir un 'entity'",
    error_editor_strings: "Pour utiliser l'éditeur visuel, écrivez chaque élément sous la forme '- entity: sensor.xxx'",
    label_title: "Titre",
    label_hours: "Heures à afficher",
    label_color: "Couleur du graphique",
    label_show_extremes: "Afficher le minimum et le maximum",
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
    label_show_average: "Afficher la ligne de moyenne",
    helper_show_average: "Ligne pointillée à la moyenne de la période, pondérée par le temps ; avec le minimum et le maximum, sa valeur apparaît entre les deux",
    label_show_trend: "Afficher la flèche de tendance",
    helper_show_trend: "Flèche à côté de la valeur : en hausse, en baisse ou stable par rapport à il y a une heure",
    trend_title: "{delta} au cours de la dernière heure",
    error_hide_extremes:
      "'hide_extremes' a été remplacé : supprimez la ligne et utilisez 'show_extremes: true' pour afficher le minimum et le maximum",
    average_title: "Moyenne de la période, pondérée par le temps",
  },
  nl: {
    card_description: "Lijst met entiteiten met een minigrafiek van de recente geschiedenis per entiteit",
    stub_title: "Temperatuur",
    empty_state: "Voeg minstens één entiteit toe",
    not_found: "Niet gevonden: {entity}",
    error_entities_list: "'entities' moet een lijst zijn",
    error_entity_missing: "Elk item in 'entities' heeft een 'entity' nodig",
    error_editor_strings: "Schrijf elk item als '- entity: sensor.xxx' om de visuele editor te gebruiken",
    label_title: "Titel",
    label_hours: "Te tonen uren",
    label_color: "Grafiekkleur",
    label_show_extremes: "Minimum en maximum tonen",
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
    label_show_average: "Gemiddeldelijn tonen",
    helper_show_average: "Stippellijn op het tijdgewogen gemiddelde van de periode; met minimum en maximum aan verschijnt de waarde ertussen",
    label_show_trend: "Trendpijl tonen",
    helper_show_trend: "Pijl naast de waarde: stijgend, dalend of stabiel ten opzichte van een uur geleden",
    trend_title: "{delta} in het afgelopen uur",
    error_hide_extremes:
      "'hide_extremes' is vervangen: verwijder de regel en gebruik 'show_extremes: true' om minimum en maximum te tonen",
    average_title: "Tijdgewogen gemiddelde van de periode",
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
 * Index of the last item whose time is at or before t (strict: before t), or -1.
 * Items must be sorted by time. Binary search: a few steps even on 200,000 values.
 */
function sparklineLastIndex(items, t, timeOf, strict = false) {
  let lo = 0;
  let hi = items.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const tm = timeOf(items[mid]);
    if (strict ? tm < t : tm <= t) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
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
      // Drop values that left the window, keeping the last one as the starting value. Done only
      // when more than a minute of data has expired: in between, a sensor without new values
      // keeps the very same list, so the card can reuse its already prepared graph.
      if (list.length && list[0].lu < purgeBefore - PURGE_SLACK_S) {
        const firstKept = sparklineLastIndex(list, purgeBefore, (st) => st.lu, true) + 1;
        const rest = list.slice(firstKept);
        list =
          rest.length && rest[0].lu === purgeBefore
            ? rest
            : [{ ...list[firstKept - 1], lu: purgeBefore, lc: undefined }, ...rest];
      }
      result[id] = list;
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

/**
 * Smallest and largest finite value of a list, with a plain loop: Math.min(...list)
 * throws on very long lists (~150,000 items in Chrome, ~65,000 in Safari), which a
 * sensor updating every second reaches within a day.
 */
function sparklineRange(points) {
  let min = Infinity;
  let max = -Infinity;
  let minPoint;
  let maxPoint;
  for (const p of points) {
    if (!Number.isFinite(p.v)) continue;
    if (p.v < min) {
      min = p.v;
      minPoint = p;
    }
    if (p.v > max) {
      max = p.v;
      maxPoint = p;
    }
  }
  return minPoint ? { min, max, minPoint, maxPoint } : undefined;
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
      { name: "show_extremes", selector: { boolean: {} } },
      { name: "show_average", selector: { boolean: {} } },
      { name: "show_trend", selector: { boolean: {} } },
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
      // the old option would show the "show" switch off while minimum and maximum are visible
      if ("hide_extremes" in config) {
        throw new Error(t("error_hide_extremes"));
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
      show_extremes: SparklineEntitiesCard._showExtremes(config),
      show_average: config.show_average === true,
      show_trend: config.show_trend === true,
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
      !old ||
      old.locale !== hass.locale || // language, number or time format changed in the profile
      this._config.entities.some((e) => old.states[e.entity] !== hass.states[e.entity]);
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
    clearTimeout(this._endTimer);
    this._timer = undefined;
    // leaving the view (another dashboard, a closed dialog) must not leave a frozen pointer view
    if (this._rows) this._endScrub();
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
      this._scheduleUpdate();
    }).catch((err) => {
      if (this._subToken === token) {
        this._subscribed = undefined;
        this._subscribeError = err;
        // try again later (e.g. Home Assistant was restarting); cancelled if the card goes away
        clearTimeout(this._retryTimer);
        this._retryTimer = setTimeout(() => {
          this._subscribeError = undefined;
          this._subscribe();
        }, SUBSCRIBE_RETRY_MS);
      }
      console.warn("sparkline-entities-card: history subscription failed", err);
      return undefined;
    });
  }

  /** At most one redraw per frame, however many history messages arrive (fast sensors). */
  _scheduleUpdate() {
    if (this._updateQueued) return;
    this._updateQueued = true;
    const run = () => {
      this._updateQueued = false;
      this._update();
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
    else setTimeout(run, 16);
  }

  _unsubscribe() {
    clearTimeout(this._retryTimer);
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

    // s = the state text as recorded, so values under the pointer keep their decimals
    let pts = hist.map((h) => ({ t: h.lu * 1000, v: toNum(h.s), s: h.s })).filter((p) => Number.isFinite(p.t));

    // value at the start of the window = last value before it
    const lastBefore = sparklineLastIndex(pts, start, (p) => p.t);
    if (lastBefore >= 0) pts = [{ ...pts[lastBefore], t: start }, ...pts.slice(lastBefore + 1)];

    // a value stays valid until the sensor becomes unavailable:
    // extend the line up to the moment of the gap
    const withHolds = [];
    for (let i = 0; i < pts.length; i++) {
      const prev = withHolds[withHolds.length - 1];
      if (!Number.isFinite(pts[i].v) && prev && Number.isFinite(prev.v) && pts[i].t > prev.t) {
        withHolds.push({ ...prev, t: pts[i].t });
      }
      withHolds.push(pts[i]);
    }
    pts = withHolds;

    // the last value stays valid until now
    const last = pts[pts.length - 1];
    if (last && Number.isFinite(last.v) && last.t < end) pts.push({ ...last, t: end });
    return pts;
  }

  // average per time bucket, to avoid drawing thousands of points
  _downsample(pts, thresholds = []) {
    // Up to MAX_POINTS time slices, each drawn as its average: a smooth line, sensor noise
    // hidden. A slice's lowest or highest value is kept as well when it matters: when it is the
    // minimum or maximum of the whole period (so the line reaches the values shown on the right)
    // or when it falls in another color threshold (so a short dip or peak keeps its color).
    if (pts.length <= MAX_POINTS) return pts;
    const first = pts[0];
    const last = pts[pts.length - 1];
    const size = (last.t - first.t) / MAX_POINTS || 1;
    const range = sparklineRange(pts) || {};
    const colorOf = (v) => sparklineThresholdColor(thresholds, v);
    const out = [first];
    let bucket = -1;
    let n = 0;
    let sumV = 0;
    let sumT = 0;
    let lo;
    let hi;
    const flush = () => {
      if (n) {
        const avg = { t: sumT / n, v: sumV / n };
        const keep = [avg];
        const avgColor = colorOf(avg.v);
        if (lo.v < avg.v && (lo === range.minPoint || colorOf(lo.v) !== avgColor)) keep.push(lo);
        if (hi.v > avg.v && (hi === range.maxPoint || colorOf(hi.v) !== avgColor)) keep.push(hi);
        if (keep.length > 1) keep.sort((a, b) => a.t - b.t);
        out.push(...keep);
      }
      n = sumV = sumT = 0;
      lo = hi = undefined;
    };
    for (let i = 1; i < pts.length - 1; i++) {
      const p = pts[i];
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
      if (!lo || p.v < lo.v) lo = p;
      if (!hi || p.v > hi.v) hi = p;
    }
    flush();
    out.push(last);
    return out;
  }



  /* ---------- rendering ---------- */

  _build() {
    // new rows: forget any pointer view in progress on the old ones
    clearTimeout(this._endTimer);
    this._scrubPos = undefined;
    const root = this.shadowRoot;
    root.innerHTML = `
      <style>
        ha-card { padding-bottom: var(--ha-space-2, 8px); container-type: inline-size; }
        /* Columns are defined once, here. Every row is a real element using
           "subgrid": it inherits the columns, so graphs stay aligned, but a row
           can never spill into the next one. */
        .rows {
          /* the name keeps at least min(30%, 64px), so it isn't crushed on narrow cards,
             without leaving empty space when names are short */
          --sparkline-columns: 40px minmax(min(30%, 64px), max-content) minmax(48px, 1fr) max-content max-content;
          padding-inline: var(--ha-space-4, 16px);
          display: grid;
          grid-template-columns: var(--sparkline-columns);
          column-gap: var(--ha-space-3, 12px);
        }
        :host([no-extremes]) .rows {
          --sparkline-columns: 40px minmax(min(30%, 64px), max-content) minmax(48px, 1fr) max-content;
        }
        /* very narrow card: minimum and maximum are hidden automatically */
        @container (max-width: 380px) {
          .rows { --sparkline-columns: 40px minmax(min(30%, 64px), max-content) minmax(48px, 1fr) max-content; }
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
          position: relative;
        }
        /* thin separator between rows, starting at the text column (like Home Assistant's lists),
           in the theme's divider color; none after the last row */
        .row:not(:last-child)::after {
          content: "";
          position: absolute;
          inset-inline-start: calc(40px + var(--ha-space-3, 12px));
          inset-inline-end: 0;
          bottom: 0;
          height: 1px;
          background: var(--divider-color, rgba(0, 0, 0, 0.12));
          pointer-events: none;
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
        /* the name column never takes more than 40% of the card, so a long name can't squeeze the graphs */
        .info { flex-direction: column; align-items: flex-start !important; justify-content: center; overflow: hidden; max-width: 40cqw; }
        .name, .secondary { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
        .secondary { color: var(--secondary-text-color); font-size: 0.9em; }
        /* "Not found: sensor.xxx" must not widen the name column: it takes the column's width, never sets it */
        .row.notfound .secondary { contain: inline-size; width: 100%; }
        /* the graph area fills the whole row height (the drawing stays centered), so the graphs of
           consecutive rows touch: moving the pointer from one to the next never crosses a gap */
        .row > .graph { position: relative; touch-action: pan-y; align-self: stretch; }
        .plot { width: 100%; }
        .graph svg { width: 100%; height: 50px; display: block; overflow: visible; }
        /* value under the pointer: vertical guide and dot */
        .cursor, .dot { position: absolute; pointer-events: none; display: none; }
        .cursor { width: 1px; background: var(--secondary-text-color); opacity: 0.5; }
        .dot {
          width: 10px; height: 10px; margin: -5px 0 0 -5px; box-sizing: border-box; border-radius: 50%;
          border: 2px solid var(--card-background-color, #fff);
        }
        .row.scrubbing .cursor, .row.scrubbing .dot.on { display: block; }
        .row.scrubbing .secondary { color: var(--primary-text-color); contain: inline-size; width: 100%; }
        .row.unavailable .graph { opacity: 0.35; }
        .extremes {
          flex-direction: column; align-items: flex-end !important; justify-content: center;
          font-size: 0.75em; line-height: 1.35; color: var(--secondary-text-color); white-space: nowrap;
        }
        .extremes .max { color: var(--error-color, #db4437); }
        .extremes .min { color: var(--info-color, #039be5); }
        .extremes .avg { color: var(--secondary-text-color); } /* grey, like the dashed average line */
        .value { justify-content: flex-end; white-space: nowrap; font-weight: 500; direction: ltr; }
        .trend { display: none; margin-inline-end: 2px; color: var(--secondary-text-color); --mdc-icon-size: 18px; }
        .trend.on { display: inline-flex; }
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
      row.setAttribute("role", "button"); // Enter / click opens the details dialog
      row.innerHTML = `
        <div class="icon"><ha-state-icon></ha-state-icon></div>
        <div class="info"><div class="name"></div><div class="secondary"></div></div>
        <div class="graph"><div class="plot"></div><div class="cursor"></div><div class="dot"></div></div>
        ${this._config.show_extremes ? `<div class="extremes"></div>` : ""}
        <div class="value"><ha-icon class="trend"></ha-icon><span class="state"></span></div>
      `;
      const r = {
        cfg,
        idx: i,
        row,
        icon: row.querySelector("ha-state-icon"),
        info: row.querySelector(".info"),
        name: row.querySelector(".name"),
        secondary: row.querySelector(".secondary"),
        graph: row.querySelector(".graph"),
        plot: row.querySelector(".plot"),
        cursor: row.querySelector(".cursor"),
        dot: row.querySelector(".dot"),
        extremes: row.querySelector(".extremes"),
        value: row.querySelector(".value"),
        trend: row.querySelector(".trend"),
        state: row.querySelector(".state"),
      };
      const openMoreInfo = () => {
        this.dispatchEvent(
          new CustomEvent("hass-more-info", {
            detail: { entityId: cfg.entity },
            bubbles: true,
            composed: true,
          })
        );
      };
      row.addEventListener("click", () => {
        // a finger dragged along the graph shows values: it must not also open the dialog
        if (r.suppressClick) {
          r.suppressClick = false;
          return;
        }
        openMoreInfo();
      });
      row.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          openMoreInfo();
        }
      });
      // value under the pointer: mouse hover, or a finger dragged sideways on the graph
      r.graph.addEventListener("pointerdown", (ev) => {
        // new gesture: forget a previous drag whose click never came (e.g. ended by scrolling)
        r.suppressClick = false;
        r.downX = ev.clientX;
        // a finger shows past values only once it moves sideways: a simple tap (to open the
        // details) or the start of a vertical scroll should not flash an old value
      });
      r.graph.addEventListener("pointermove", (ev) => {
        if (ev.pointerType !== "mouse" && r.downX !== undefined) {
          if (!r.suppressClick && Math.abs(ev.clientX - r.downX) <= 6) return;
          r.suppressClick = true;
        }
        this._scrubAt(r, ev.clientX);
      });
      r.graph.addEventListener("pointerup", () => {
        r.downX = undefined;
      });
      // leaving a graph ends the view a moment later, unless the pointer is already on another
      // graph (the browser may report "left" after "moved on the next one", and rows have gaps)
      r.graph.addEventListener("pointerleave", () => {
        const stamp = this._scrubStamp;
        clearTimeout(this._endTimer);
        this._endTimer = setTimeout(() => {
          if (this._scrubStamp === stamp) this._endScrub();
        }, 150);
      });
      r.graph.addEventListener("pointercancel", () => this._endScrub());
      rows.appendChild(row);
      return r;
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
      r.row.classList.toggle("notfound", !st);
      if (!st) {
        r.row.classList.add("unavailable");
        r.icon.stateObj = undefined;
        r.icon.icon = r.cfg.icon || "mdi:alert-circle-outline";
        r.name.textContent = r.cfg.name || r.cfg.entity;
        r.secondary.textContent = sparklineT("not_found", this._lang(), { entity: r.cfg.entity });
        r.secondary.title = r.secondary.textContent; // full text on hover, even when cut
        r.state.textContent = "";
        r.value.style.color = "";
        r.trend.classList.remove("on");
        r.plot.innerHTML = "";
        r.raw = undefined;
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
      r.secondary.title = "";
      r.state.textContent = this._formatState(st);
      r.row.setAttribute("aria-label", `${r.name.textContent}: ${r.state.textContent}`);
      // the current value takes the color of its threshold (normal text color otherwise)
      const current = typeof st.state === "string" && st.state.trim() !== "" ? Number(st.state) : NaN;
      const valueColor = Number.isFinite(current) ? sparklineThresholdColor(r.cfg.thresholds, current) : undefined;
      r.value.style.color = valueColor ? this._resolveColor(valueColor) : "";

      const data = this._rowData(r);
      const pts = data.pts;
      r.raw = pts;
      r.drawn = data.drawn;
      r.scale = {};
      const average = this._config.show_average ? data.average : NaN;
      r.plot.innerHTML = this._sparkline(r.drawn, r.idx, r.cfg.color || this._config.color, r.cfg.thresholds, {
        average,
        scale: r.scale,
      });
      this._renderTrend(r, st, pts, current);
      // keep showing the value under the pointer across live updates
      if (this._scrubPos !== undefined) this._scrubFrac(r, this._scrubPos);

      // minimum and maximum come from the full data, not the averaged points, and are
      // formatted like the state itself (Home Assistant's number format and precision)
      if (!r.extremes) continue; // minimum and maximum hidden
      const range = data.range;
      if (range) {
        const fmt = (p) => this._esc(this._formatState(st, p.s));
        // with the average line on, its value sits between maximum and minimum (same order as
        // in the graph), rounded to the sensor's precision and formatted like the state
        const avg = Number.isFinite(average)
          ? `<span class="avg" title="${this._esc(sparklineT("average_title", this._lang()))}">Ø ${this._esc(
              this._formatState(st, average.toFixed(this._precision(st)))
            )}</span>`
          : "";
        r.extremes.innerHTML =
          `<span class="max">▲ ${fmt(range.maxPoint)}</span>` + avg + `<span class="min">▼ ${fmt(range.minPoint)}</span>`;
      } else {
        r.extremes.innerHTML = "";
      }
    }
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

  _sparkline(points, idx, rawColor, thresholds = [], extra = {}) {
    if (points.filter((p) => Number.isFinite(p.v)).length < 2) return "";
    const W = 100;
    const H = 44;
    const pad = 3;
    const end = Date.now();
    const start = end - this._config.hours * HOUR_MS;
    let { min, max } = sparklineRange(points);
    if (max - min < 0.5) {
      const mid = (max + min) / 2;
      min = mid - 0.25;
      max = mid + 0.25;
    }
    const x = (t) => (((Math.min(Math.max(t, start), end) - start) / (end - start)) * W).toFixed(2);
    const yNum = (v) => pad + (1 - (v - min) / (max - min)) * (H - pad * 2);
    const y = (v) => yNum(v).toFixed(2);
    const valueAtY = (py) => min + (1 - (py - pad) / (H - pad * 2)) * (max - min);
    if (extra.scale) Object.assign(extra.scale, { min, max, pad, H, start, end });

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
        ${
          Number.isFinite(extra.average)
            ? `<line class="average" x1="0" x2="${W}" y1="${y(extra.average)}" y2="${y(extra.average)}"
                 stroke="var(--secondary-text-color)" stroke-opacity="0.8" stroke-width="1" stroke-dasharray="3 3"
                 vector-effect="non-scaling-stroke"/>`
            : ""
        }
        <path d="${line}" fill="none" stroke="url(#${cid})" stroke-width="1.8"
              stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
      </svg>`;
  }

  /* ---------- average, trend, value under the pointer ---------- */

  /**
   * Prepared data of a row (points in the window, downsampled line, average, range).
   * Rebuilt only when that sensor's history changes or when the window has slid by one step
   * (a minute, or less on short windows: never more than one point of the drawn line);
   * a new value of one sensor no longer reprocesses all the others. The line is extended
   * to "now" at every redraw, which costs nothing.
   */
  _rowData(r) {
    const hist = this._history && this._history[r.cfg.entity];
    const step = Math.min(60000, (this._config.hours * HOUR_MS) / MAX_POINTS);
    const slot = Math.floor(Date.now() / step);
    let c = r.cache;
    if (!c || c.hist !== hist || c.slot !== slot || c.step !== step) {
      const pts = this._points(r.cfg.entity);
      c = r.cache = {
        hist,
        slot,
        step,
        pts,
        drawn: this._downsample(pts, r.cfg.thresholds),
        average: this._average(pts),
        range: sparklineRange(pts),
      };
    }
    const now = Date.now();
    const last = c.drawn[c.drawn.length - 1];
    const drawn =
      last && Number.isFinite(last.v) && last.t < now ? [...c.drawn.slice(0, -1), { ...last, t: now }] : c.drawn;
    return { pts: c.pts, drawn, average: c.average, range: c.range };
  }

  /** Time-weighted average: every value counts for as long as it stayed valid; gaps are left out. */
  _average(pts) {
    let sum = 0;
    let total = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const dt = pts[i + 1].t - pts[i].t;
      if (!Number.isFinite(pts[i].v) || dt <= 0) continue;
      sum += pts[i].v * dt;
      total += dt;
    }
    return total > 0 ? sum / total : NaN;
  }

  /** Recorded point at time t: the last value received at or before t (undefined before the data). */
  _pointAt(pts, t) {
    const idx = sparklineLastIndex(pts, t, (p) => p.t);
    return idx >= 0 ? pts[idx] : undefined;
  }

  /**
   * Point to show under the pointer. A gap shorter than one pixel (a sensor unavailable for a
   * few seconds) cannot be seen on the graph, so it shows the last valid value instead of
   * flashing "unavailable"; gaps wide enough to see keep showing "unavailable".
   */
  _shownPointAt(pts, t, msPerPixel) {
    const idx = sparklineLastIndex(pts, t, (p) => p.t);
    if (idx < 0) return undefined;
    const point = pts[idx];
    if (Number.isFinite(point.v)) return point;
    // inside a gap: where does it start and end?
    let gapStart = point.t;
    for (let k = idx; k >= 0 && !Number.isFinite(pts[k].v); k--) gapStart = pts[k].t;
    let next;
    for (let k = idx + 1; k < pts.length; k++) {
      if (Number.isFinite(pts[k].v)) {
        next = pts[k];
        break;
      }
    }
    const gapEnd = next ? next.t : Infinity;
    if (gapEnd - gapStart >= msPerPixel) return point; // visible gap
    for (let k = idx; k >= 0; k--) if (Number.isFinite(pts[k].v)) return pts[k];
    return next || point;
  }

  /** Recorded value at time t (NaN in a gap or before the data). */
  _valueAt(pts, t) {
    const p = this._pointAt(pts, t);
    return p ? p.v : NaN;
  }

  /** Height of the drawn line at time t (linear between drawn points), for the dot. */
  _lineValueAt(pts, t) {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (t < a.t || t > b.t) continue;
      if (!Number.isFinite(a.v) || !Number.isFinite(b.v)) return NaN;
      return b.t === a.t ? b.v : a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t);
    }
    return NaN;
  }

  /** Decimals Home Assistant uses to show this sensor (its display precision), else those of its state. */
  _precision(st) {
    const entry = this._hass.entities && this._hass.entities[st.entity_id];
    if (entry && typeof entry.display_precision === "number") return entry.display_precision;
    const decimals = (String(st.state).split(".")[1] || "").length;
    return Math.min(decimals, 4);
  }

  /**
   * Trend over the last hour. "Stable" when the change is smaller than two display steps
   * (0.2 °C for a sensor shown with one decimal, 2 W for one shown without decimals).
   */
  _trendOf(st, pts, current) {
    if (!Number.isFinite(current)) return undefined;
    const before = this._valueAt(pts, Date.now() - HOUR_MS);
    if (!Number.isFinite(before)) return undefined;
    const precision = this._precision(st);
    const delta = current - before;
    const stable = Math.abs(delta) < 2 * Math.pow(10, -precision) - 1e-9;
    return { direction: stable ? "stable" : delta > 0 ? "up" : "down", delta, precision };
  }

  _renderTrend(r, st, pts, current) {
    const trend = this._config.show_trend ? this._trendOf(st, pts, current) : undefined;
    r.trend.classList.toggle("on", !!trend);
    if (!trend) return;
    const icons = { up: "mdi:trending-up", down: "mdi:trending-down", stable: "mdi:trending-neutral" };
    r.trend.icon = icons[trend.direction];
    r.trend.setAttribute("icon", icons[trend.direction]);
    r.trend.dataset.direction = trend.direction;
    // the change, formatted like the state (unit, precision, number format) with its sign
    const rounded = Number(trend.delta.toFixed(trend.precision));
    const sign = rounded > 0 ? "+" : rounded < 0 ? "−" : "";
    const delta = sign + this._formatState(st, Math.abs(rounded).toFixed(trend.precision));
    const label = sparklineT("trend_title", this._lang(), { delta });
    r.trend.title = label;
    r.trend.setAttribute("aria-label", label);
  }

  /**
   * Formats a value of this entity exactly like Home Assistant formats its state (unit,
   * display precision, the user's number format). The value goes in a copy of the state
   * object, so this works on every Home Assistant version, with or without the optional
   * second argument of formatEntityState.
   */
  _formatState(st, value) {
    const hass = this._hass;
    const state = value === undefined ? st.state : String(value);
    if (hass.formatEntityState) return hass.formatEntityState({ ...st, state });
    return `${state} ${st.attributes.unit_of_measurement || ""}`.trim();
  }

  /** "14:35" today, "Mon 14:35" on other days (short, so it fits where "x minutes ago" was). */
  _formatTime(t) {
    const lang = this._lang();
    const date = new Date(t);
    // 12/24 h as chosen in the Home Assistant profile ("language"/"system": the language's default)
    const timeFormat = this._hass && this._hass.locale && this._hass.locale.time_format;
    const hour12 = timeFormat === "am_pm" ? true : timeFormat === "24" ? false : undefined;
    const time = new Intl.DateTimeFormat(lang, { hour: "2-digit", minute: "2-digit", hour12 }).format(date);
    const today = new Date();
    const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const days = Math.round((dayStart(today) - dayStart(date)) / 86400000);
    if (days === 0) return time;
    return `${new Intl.DateTimeFormat(lang, { weekday: "short" }).format(date)} ${time}`;
  }

  _scrubAt(r, clientX) {
    const svg = r.plot.querySelector("svg");
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    this._scrubAll(Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)));
  }

  /**
   * All graphs share the same time axis, so the pointer on any graph shows every row
   * at that same moment (0 = start of the period, 1 = now).
   */
  _scrubAll(frac) {
    if (this._scrubPos === undefined) this._lockNameColumn(true);
    this._scrubPos = frac;
    this._scrubStamp = (this._scrubStamp || 0) + 1;
    for (const r of this._rows || []) this._scrubFrac(r, frac);
  }

  /** Shows one row's value at a horizontal position of the graph. */
  _scrubFrac(r, frac) {
    const svg = r.plot.querySelector("svg");
    const st = this._hass && this._hass.states[r.cfg.entity];
    if (!svg || !st || !r.raw || !r.scale || r.scale.end === undefined) {
      r.row.classList.remove("scrubbing"); // nothing to show for this row (no data, not found)
      return;
    }
    const { min, max, pad, H, start, end } = r.scale;
    const t = start + frac * (end - start);
    const rect = svg.getBoundingClientRect();
    const box = r.graph.getBoundingClientRect();
    const left = rect.left - box.left + frac * rect.width;
    r.cursor.style.left = `${left}px`;
    r.cursor.style.top = `${rect.top - box.top}px`;
    r.cursor.style.height = `${rect.height}px`;

    const base = r.cfg.color || this._config.color;
    const lineValue = this._lineValueAt(r.drawn || [], t);
    r.dot.classList.toggle("on", Number.isFinite(lineValue));
    if (Number.isFinite(lineValue)) {
      const y = pad + (1 - (lineValue - min) / (max - min)) * (H - pad * 2);
      r.dot.style.left = `${left}px`;
      r.dot.style.top = `${rect.top - box.top + (y / H) * rect.height}px`;
      r.dot.style.background = this._resolveColor(sparklineThresholdColor(r.cfg.thresholds, lineValue) || base);
    }

    const point = this._shownPointAt(r.raw, t, (end - start) / rect.width);
    const value = point ? point.v : NaN;
    r.state.textContent = !point
      ? "—" // before the first recorded value: no data, not an unavailable sensor
      : this._formatState(st, Number.isFinite(value) ? point.s : "unavailable");
    const color = Number.isFinite(value) ? sparklineThresholdColor(r.cfg.thresholds, value) : undefined;
    r.value.style.color = color ? this._resolveColor(color) : "";
    r.secondary.textContent = this._formatTime(t);
    r.row.classList.add("scrubbing");
  }

  /**
   * While values under the pointer are shown, the name column keeps its width: the time text
   * must not widen it, otherwise the graphs would shift under the pointer.
   */
  _lockNameColumn(lock) {
    const rows = this._rows || [];
    const width = lock && rows.length ? rows[0].info.getBoundingClientRect().width : 0;
    for (const r of rows) r.info.style.width = lock && width ? `${width}px` : "";
  }

  _endScrub() {
    clearTimeout(this._endTimer);
    if (this._scrubPos === undefined) return;
    this._scrubPos = undefined;
    this._lockNameColumn(false);
    for (const r of this._rows || []) {
      r.downX = undefined;
      r.row.classList.remove("scrubbing");
    }
    this._update(); // back to the current values and "x minutes ago"
  }

  _relTime(iso) {
    const rtf = new Intl.RelativeTimeFormat(this._lang(), { numeric: "auto" });
    // never "in 3 seconds": a browser clock slightly behind the server would show the future
    const diff = Math.min(0, (new Date(iso).getTime() - Date.now()) / 1000);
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

  /**
   * show_extremes is off by default, like the other "show_" options. For compatibility the
   * older hide_extremes still works when show_extremes is not set (hide_extremes: false → shown).
   */
  static _showExtremes(config) {
    if (config.show_extremes !== undefined) return config.show_extremes === true;
    if (config.hide_extremes !== undefined) return config.hide_extremes !== true;
    return false;
  }

  static get version() {
    return SPARKLINE_VERSION;
  }

  static getStubConfig(hass) {
    const temps = Object.keys(hass.states)
      .filter((id) => id.startsWith("sensor.") && hass.states[id].attributes.device_class === "temperature")
      .slice(0, 4);
    return {
      title: sparklineT("stub_title", sparklineLanguage(hass)),
      hours: 24,
      show_extremes: true, // new cards start with minimum and maximum on
      entities: temps.map((entity) => ({ entity })),
    };
  }
}

const existingCard = customElements.get("sparkline-entities-card");
if (existingCard) {
  // the file is loaded twice (e.g. a HACS resource plus a manual one): defining again would throw
  console.warn(
    `Sparkline Entities Card ${SPARKLINE_VERSION} not loaded: version ${existingCard.version || "?"} ` +
      "is already active. Remove the duplicate entry from Settings > Dashboards > Resources."
  );
} else {
  customElements.define("sparkline-entities-card", SparklineEntitiesCard);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "sparkline-entities-card",
    name: "Sparkline Entities Card",
    description: sparklineT("card_description", sparklineLanguage()),
    preview: true,
  });
  console.info(`%c\u{1F4C8} SPARKLINE-ENTITIES-CARD %c${SPARKLINE_VERSION}`, "font-weight:bold", "");
}
