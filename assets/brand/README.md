# War Room brand: Ops Board, black and white

Sharp and confident. Black, white, two grays, and one red dot. Red only ever means "conflict".

## Files

| File | Use |
|---|---|
| `warroom-logo-dark.svg` | Mark and wordmark for dark backgrounds |
| `warroom-logo-light.svg` | Mark and wordmark for light backgrounds |
| `warroom-mark-*.svg` | Mark only (32px and up) |
| `favicon.svg` | Browser tab. Self-contained black tile, so it works on any tab color |
| `avatar-512.png` | GitHub org or Discord avatar |
| `social-preview.png` | GitHub social preview, 1280×640. GitHub doesn't read it from the repo: upload it under Settings → General → Social preview |

The wordmark is converted to outlines, so the SVGs need no fonts installed.

## Colors

| Role | Hex | Use |
|---|---|---|
| Black | `#0A0A0A` | Page background (dark), text (light) |
| Surface | `#111111` | Cards and code blocks on dark |
| Line | `#262626` | Borders on dark (`#E5E5E5` on light) |
| Muted | `#A1A1A1` | Secondary text on dark (`#666666` on light) |
| White | `#FAFAFA` | Text (dark), background (light) |
| Conflict | `#FF4D4D` on dark, `#E5484D` on light | Conflict alerts only. Never for buttons, links or decoration |

## Type

- Headings and wordmark: **Space Grotesk** 700 (500 for big taglines)
- Body: **Inter** 400 / 500
- Logs, ids, commands: **JetBrains Mono** 400 / 500

## Mark

A round table seen from above: four seats around one shared brain, with crosshair ticks for the edge. Below 32px, use the favicon. It keeps only the ring and the center.

## README header

The top of the main `README.md` uses this:

```html
<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/warroom-logo-dark.svg">
    <img alt="War Room" src="assets/brand/warroom-logo-light.svg" height="64">
  </picture>
</h1>
<p align="center">
  Decisions, owners, blockers and conflicts, shared across every teammate's Claude Code.
</p>
<p align="center">
  <code>/plugin marketplace add JadElayan/warroom-ai</code>
</p>
```
