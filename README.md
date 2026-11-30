# Sparkline Entities Card

[![hacs_badge](https://img.shields.io/badge/HACS-Custom-orange.svg)](https://hacs.xyz/docs/faq/custom_repositories)
[![Validate](https://github.com/ZioPaolo/sparkline-entities-card/actions/workflows/validate.yml/badge.svg)](https://github.com/ZioPaolo/sparkline-entities-card/actions/workflows/validate.yml)
[![Tests](https://github.com/ZioPaolo/sparkline-entities-card/actions/workflows/tests.yml/badge.svg)](https://github.com/ZioPaolo/sparkline-entities-card/actions/workflows/tests.yml)

A Home Assistant dashboard card that works like the built-in **Entities** card, but adds a **mini graph (sparkline)** of the recent history next to every entity.

> [!WARNING]
> **Alpha version.** The card works and is tested, but it is still young: options and behavior may change between releases, and there may be bugs. Feedback and [issue reports](https://github.com/ZioPaolo/sparkline-entities-card/issues) are very welcome.

| Light theme | Dark theme |
| --- | --- |
| ![Sparkline Entities Card, light theme](https://raw.githubusercontent.com/ZioPaolo/sparkline-entities-card/main/images/screenshot-light.png) | ![Sparkline Entities Card, dark theme](https://raw.githubusercontent.com/ZioPaolo/sparkline-entities-card/main/images/screenshot-dark.png) |

<sub>Screenshots rendered from the card's code with sample data.</sub>

**In a real dashboard** — Italian interface, with color thresholds:

![Sparkline Entities Card in a real Home Assistant dashboard](https://raw.githubusercontent.com/ZioPaolo/sparkline-entities-card/main/images/real-dashboard-it.png)

## Features

- One row per entity: icon, name, last update, sparkline, current value
- Optional minimum and maximum of the period next to each graph
- Optional **color thresholds**: the graph and the current value change color with the value (e.g. blue when cold, green when comfortable, orange when warm)
- **Live updates**: history is streamed from Home Assistant the same way the built-in history graphs do it — no polling, no missed values
- Graph breaks where the sensor was unavailable
- Large histories are averaged down to about 120 points per graph
- Graphs stay aligned across rows; min/max are hidden automatically on very narrow cards
- Visual editor based on Home Assistant's built-in form (`getConfigForm`), with drag-and-drop reordering
- Theme aware: uses Home Assistant theme variables and colors
- Keyboard accessible: rows can be focused with Tab and opened with Enter/Space
- Multi-language: English, Italian, German, French, Spanish, Dutch (see [Translations](#translations))

## Installation

### HACS (recommended)

> [!NOTE]
> The card is **not yet in the default HACS store**, so searching for it in HACS won't find it until you add this repository as a **custom repository**, as shown below.

[![Open your Home Assistant instance and open this repository in HACS.](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=ZioPaolo&repository=sparkline-entities-card&category=plugin)

Or manually:

1. Open **HACS** in Home Assistant.
2. Open the menu (⋮) in the top right and choose **Custom repositories**.
3. Add `https://github.com/ZioPaolo/sparkline-entities-card` with type **Dashboard**.
4. Search for **Sparkline Entities Card**, download it, and reload your browser.

### Manual

1. Download `sparkline-entities-card.js` from the [latest release](https://github.com/ZioPaolo/sparkline-entities-card/releases/latest).
2. Copy it to `<config>/www/sparkline-entities-card.js`.
3. Go to **Settings → Dashboards → ⋮ → Resources → Add resource**:
   - URL: `/local/sparkline-entities-card.js`
   - Resource type: **JavaScript module**
4. Reload your browser (Ctrl+F5).

When you update the file manually, change the resource URL (for example `/local/sparkline-entities-card.js?v=2`) so browsers load the new version.

## Configuration

Add the card from the dashboard editor (search for "Sparkline") and use the visual editor, or use YAML:

```yaml
type: custom:sparkline-entities-card
title: Temperature
hours: 24
entities:
  - entity: sensor.living_room_temperature
    name: Living room
  - entity: sensor.kitchen_temperature
    name: Kitchen
  - entity: sensor.outdoor_temperature
    name: Outdoor
    color: blue
```

### Card options

| Option          | Type    | Default   | Description                                                          |
| --------------- | ------- | --------- | -------------------------------------------------------------------- |
| `entities`      | list    | required  | Entities to show (see below)                                         |
| `title`         | string  |           | Card title                                                           |
| `hours`         | number  | `24`      | Hours of history shown in the graphs (the editor allows 1–168)       |
| `color`         | string  | `primary` | Graph color: a Home Assistant color name (`red`, `blue`, `primary`…) or any CSS color (`#ff9800`, `rgb(…)`) |
| `hide_extremes` | boolean | `false`   | Hide the minimum and maximum next to the graphs                      |
| `thresholds`    | list    |           | Color thresholds for all rows (see [Color thresholds](#color-thresholds)) |

### Entity options

| Option   | Type   | Default            | Description                     |
| -------- | ------ | ------------------ | ------------------------------- |
| `entity` | string | required           | Entity ID                       |
| `name`   | string | friendly name      | Name shown in the row           |
| `icon`   | string | entity icon        | Icon, e.g. `mdi:sofa`           |
| `color`  | string | card `color`       | Graph color for this row only   |
| `thresholds` | list | card `thresholds` | Color thresholds for this row only; they replace the card's |

Numeric entities from the `sensor`, `input_number` and `number` domains are supported.

### Color thresholds

Each threshold means "from this value upwards, use this color". The graph line changes color exactly where it crosses a threshold, and the current value takes the color of its threshold.

```yaml
type: custom:sparkline-entities-card
title: Temperature
thresholds:
  - from: 0
    color: blue
  - from: 19
    color: green
  - from: 22
    color: orange
entities:
  - entity: sensor.living_room_temperature
  - entity: sensor.outdoor_temperature
    thresholds:          # own thresholds for this row
      - from: 0
        color: light-blue
      - from: 8
        color: amber
```

- `from` is a number, `color` a Home Assistant color name (`red`, `green`, `amber`, `primary`…) or any CSS color (`#ff9800`).
- Below the lowest threshold the graph uses the normal graph `color` and the value keeps the normal text color.
- An entity's own `thresholds` replace the card's for that row; an empty list uses the card's.
- Thresholds can be set in the visual editor too, for the whole card and inside each entity.
- The screenshots at the top of this page use the thresholds of this example.

## How it works

The card subscribes to Home Assistant's `history/stream` WebSocket command — the same mechanism used by the built-in history graphs. Home Assistant first sends the history of the selected period, then pushes every new value as it happens. There is a single subscription per card; it is closed when the card leaves the page and re-created automatically after a reconnection.

Graphs are drawn as lightweight inline SVG. Minimum and maximum are computed on the full data, not on the averaged points.

## Translations

The card follows the language set in your Home Assistant user profile.

| Language | Code | Status |
| -------- | ---- | ------ |
| English  | `en` | ✅ default, used when your language is not available |
| Italian  | `it` | ✅ |
| German   | `de` | 🔍 needs review by a native speaker |
| French   | `fr` | 🔍 needs review by a native speaker |
| Spanish  | `es` | 🔍 needs review by a native speaker |
| Dutch    | `nl` | 🔍 needs review by a native speaker |

Sensor values, relative times ("5 minutes ago") and numbers are formatted by Home Assistant and your browser, so they always follow your language. If your language is not translated yet, the common editor fields (title, hours, color, entities) still use Home Assistant's own translations.

### Adding or improving a language

All texts are in the `SPARKLINE_TRANSLATIONS` table near the top of `sparkline-entities-card.js`.

1. Copy the `en` block and name it with your language code as used by Home Assistant (for example `pt` or `pt-br`).
2. Translate the values. Keep `{entity}` and the YAML snippets (`'entities'`, `'- entity: sensor.xxx'`, `'hide_extremes: true'`) unchanged.
3. Open a pull request. The tests check that every language has all the keys.

Corrections to the existing translations are very welcome too.

## Compatibility

- Requires the `history` integration (enabled by default).
- The visual editor uses `getConfigForm` and the `object` selector with a list of items; a recent Home Assistant version is required.
- The layout uses CSS `subgrid` (Chrome/Edge 117+, Safari 16+, Firefox 71+); older browsers get a fallback layout.

## Development

The card is a single, dependency-free JavaScript file. Tests run in Node with jsdom against a simulated Home Assistant connection:

```bash
npm install --no-save jsdom@24
node tests/card.test.js sparkline-entities-card.js
```

## License

[MIT](LICENSE)
