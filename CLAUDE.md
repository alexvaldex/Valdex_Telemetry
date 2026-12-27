# VX Telemetry engineering rules

React 19 + TypeScript + Vite front end in `src/`, Tauri 2 + Rust desktop shell in `src-tauri/`.

## Product limits
- Never add flight authorization, automated flight control, or safety or certification claims.
- Never lose, reorder or invent recorded data. Missing values stay missing.
- Capture, recovery, export and access to original data must work offline with no account.
- Do not claim a device is supported unless a repeatable test proves it.

## How to work
- One ticket per branch, one pull request per branch. No unrelated rewrites.
- Add a fixture or test before changing behavior.
- `src/App.tsx` is very large. Only one branch at a time may edit it.
- Before opening a pull request, run:
  - `npm test`
  - `npx tsc --noEmit`
  - `npm run build`
- These checks do not compile the Rust code. If you change `src-tauri/`, also run `cargo check` there.
- In the pull request, state what you tested and what you did not.

## Never, unless the ticket says so
- Edit `.github/`, signing config, licenses or release settings.
- Merge, push to `main`, push a tag or publish a release. The founder does these.
- Put real flight data, coordinates or secrets in fixtures, logs or commits. This repository is public.
