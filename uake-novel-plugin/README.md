# uake-novel-plugin

SillyTavern **server plugin** + small **user extension** that adds a “写小说 / Novel” writing window (continue / rewrite, notes, instructions, multi-file upload).

## Important

- This is **not** a standalone app. It must be installed into a SillyTavern instance.
- API keys are **not** stored in this repo. At runtime the plugin reads the key from the logged-in user’s SillyTavern `secrets.json` (custom API key linked to the “写小说” connection profile).
- Access is gated to a single ST handle (`OWNER` in `plugin/index.mjs`, default `yake`). Change that constant before using on your own server.

## Layout

```
plugin/          → copy to SillyTavern `plugins/uake-novel/`
  index.mjs
  novel.html
  package.json
extension/       → copy to the owner user’s extensions folder (see ST docs)
  index.js
  manifest.json
```

## Install (outline)

1. Copy `plugin/` to `<ST>/plugins/uake-novel/`.
2. Copy `extension/` into the owner user’s extension directory and enable it.
3. In SillyTavern, configure an API connection profile used for novel writing; keep the key in ST secrets (UI), not in files in this repo.
4. Restart SillyTavern / reload plugins. Open the novel window from the top bar (owner handle only).

## Not included

- `manuscript.json`, snapshots, or any user writing data
- `secrets.json` / API keys
- Private ops NOTES / backup paths

## License

MIT
