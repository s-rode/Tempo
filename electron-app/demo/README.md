# Browser demo

A version of Tempo that runs entirely in a web page, published with GitHub Pages at
[s-rode.github.io/Tempo](https://s-rode.github.io/Tempo/). It shows a small pretend Mac: a menu bar with
Tempo's notch timers, a dock, a few made-up apps, and the Tempo window.

The Tempo window is the real renderer (`src/renderer`), and the real tRPC routers and services from
`server/src` answer it inside the page. Only these parts are replaced, through aliases in `vite.config.ts`:

| In the app | In the demo |
| --- | --- |
| MongoDB through Mongoose | `src/backend/shims/mongoose.ts`, an in-memory store with the queries the server uses |
| The local language model | Rules in `src/world/activities.ts` (`demoClassifier.ts` takes the place of the model step) |
| Electron's main process and preload | `src/desktop/host.ts` and `src/app/main.tsx` |
| The native notch helper | `src/desktop/Notch.tsx`, driven by the same status payload |
| Node's `crypto`, `util` and `jsonwebtoken` | Small stand-ins in `src/backend/shims` |

`src/desktop/Guide.tsx` explains the app without steering the visitor: an introduction on arrival, captions that
answer what the visitor just did, and a list of things to try that ticks itself. A focus session is already running,
and the pull-back comes after 15 seconds instead of a minute (both set in `seed.ts`). Phones get `PhonePage.tsx`
instead of the desktop. `public/preview.png` is the picture shown when the link is shared.

Sample goals, plans and about two weeks of history are created on every page load (`src/backend/seed.ts`).
Nothing leaves the tab and nothing is kept after a reload.

```sh
bun run build:shared                 # once, the renderer imports shared/dist
cd electron-app
bun run demo:dev                     # http://localhost:5173
DEMO_BASE=/Tempo/ bun run demo:build # writes demo/dist
```

`.github/workflows/demo.yml` builds and deploys it on every push to `main`. GitHub Pages must be set to
deploy from GitHub Actions (Settings → Pages → Source).
