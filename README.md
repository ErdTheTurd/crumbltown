# Crumbltown

An **original** browser game: you are a hole moving through a charming little city. Anything smaller than your opening tips over the rim and falls in; swallowing grows the hole. Bigger props wobble until you are large enough. Rival holes with personalities compete on a timed round.

## Play

- Live site (GitHub Pages): enable **Settings → Pages → Source: GitHub Actions**, then visit the Pages URL after the workflow runs.
- Local: `npm install && npm run dev`

## Controls

- **Mouse:** move toward the pointer
- **Touch:** drag anywhere (virtual stick)
- Portrait and landscape supported

## Stack

Static Vite + Canvas 2D. No servers, analytics, or personal data (nickname stays in `localStorage` only). Simulation is structured so peer-to-peer WebRTC multiplayer could plug into input commands later.

## License

Game code and original art generation in this repo are yours to use with the project. Fonts: [Shantell Sans](https://github.com/googlefonts/shantell-sans) and [Fredoka](https://fonts.google.com/specimen/Fredoka) (SIL Open Font License).
