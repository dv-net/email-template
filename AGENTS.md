# Email templates

Do not change backend logic. This repository only ships `mustache/` and `i18n/`. Do not install dependencies.

## Files

- Template: `mustache/templates/<name>.mustache`
- Copy: key `<name>` in `i18n/ru.json`, `en.json`, `de.json`, `es.json`
- Do not duplicate shared parts: `{{> head}}`, `{{> header}}`, `{{> footer}}`, `{{> style}}`
- Preview: add the slug to `titles` and sample data in `scripts/preview.mjs`
- Run: `yarn preview` or `npm run preview`
- Letter URL: `http://127.0.0.1:4173/<name>/<locale>`

## Letter frame

1. `{{> head}}`
2. `body` and a full-width outer table, background `#F7F9FB`
3. Inner table, width `600`, with `{{> header}}`, the letter body, and `{{> footer}}`
4. Body wrapper: `padding: 24px 24px 60px; background-color: #F7F9FB;`
5. White content card

Header, body, and footer stay inside the `600` column. The `#F7F9FB` background fills the rest of the window.

Do not rebuild the header or footer, and do not change them unless asked.

## Markup

- Tables only: `border="0" cellpadding="0" cellspacing="0" role="presentation"`
- All styles inline. Use `<style>` only for `@media` inside that letter
- Letter image: `https://cdn.dv.net/img/emails/<name>.png`
- Icons: `https://cdn.dv.net/img/icons/<icon>.png`
- On `img`, set `width`, `height`, `display: block`, `border: 0`
- Text wrapping: wrap the whole word first. Break a word only if it does not fit. Use `overflow-wrap: anywhere`. Do not use `word-break: break-all`
- Long unbroken values: `table-layout: fixed`, `overflow-wrap: anywhere`
- Do not use flex, grid, external CSS, or JS

## Copy

- Templates contain Mustache keys only, no hardcoded phrases
- i18n keys are `snake_case` with no digit after `_`: `message_line_1` does not become `messageLine1`
- Placeholders inside strings are camelCase: `{{usdAmount}}`
- Keep one sentence in one key
- Do not add `<br>` unless the design requires that break
- Add translations for all 4 locales

Check the letter in preview for `ru` and `en`, including a long unbroken string.
