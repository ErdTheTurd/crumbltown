# Crumbltown

An **original** browser game: you are a hole moving through a charming little city. Anything smaller than your opening tips over the rim and falls in; swallowing grows the hole. Bigger props wobble until you are large enough. Rival holes with personalities compete on a timed round.

## Play

- Live site (GitHub Pages): enable **Settings → Pages → Source: GitHub Actions**, then visit the Pages URL after the workflow runs.
- Local: `npm install && npm run dev`

## Controls

- **Mouse:** the hole tracks the pointer directly (light smoothing, capped speed)
- **Touch:** drag — the hole follows your finger the same way
- Portrait and landscape supported

## Stack

Static Vite + Canvas 2D with a foreshortened **2.5D** camera (Y tilt, extruded building sprites, depth-sorted draw, hole as a clipped opening). No servers, analytics, or personal data (nickname stays in `localStorage` only). Simulation stays command-driven so peer-to-peer multiplayer / teams can plug in later.

## Preview

```bash
npm run build:preview
# then open preview/index.html, or rawcdn against the commit SHA
```

## License

Game code and original art generation in this repo are yours to use with the project. Fonts: [Shantell Sans](https://github.com/googlefonts/shantell-sans) and [Fredoka](https://fonts.google.com/specimen/Fredoka) (SIL Open Font License).
