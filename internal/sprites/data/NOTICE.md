# Artwork notice

The files in this directory (`*.json`) are frames converted from the
**Clawd Stickers** "dev-life" GIFs by alwinecor and contributors:
https://github.com/alwinecor/clawd-stickers (commit `3afca7984c8bf71079be5893bd051d12a2316132`).

- Original artwork © 2026 alwinecor and contributors, licensed under
  **CC BY-NC-SA 4.0** (see `LICENSE-ART`, copied verbatim).
- Changes made: each 288×288 GIF was resampled to its 24×24 logical pixel
  grid, the background was made transparent, and the frames were cropped
  to 23×24 and stored as palette-indexed text (`tools/spriteconv`).
- These converted frames are therefore distributed under the same licence,
  **CC BY-NC-SA 4.0**. **No commercial use.**

| Animation | Source sticker |
|---|---|
| idle | `dev-life/gif/coffee.gif` |
| working | `dev-life/gif/todo.gif` |
| thinking | `dev-life/gif/thinking.gif` |
| waiting | `dev-life/gif/proceed.gif` |
| sleeping | `dev-life/gif/sleep.gif` |
| error | `dev-life/gif/error.gif` |
| delegating | `dev-life/gif/subagents.gif` |

`moments/*.json` are all 40 stickers of `dev-life/gif/`, converted the same
way (`go generate`, `spriteconv -all`); the web office plays them as random
"moments". Same licence: CC BY-NC-SA 4.0.

The Clawd character belongs to Anthropic. This project is an unofficial fan
work, not affiliated with or endorsed by Anthropic, and neither licence
grants any rights in the character.

The licence of the rest of clawd-office (the Go code) is set separately
in the repository root and does not apply to this directory.
