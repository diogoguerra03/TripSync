# TripSync frontend

Expo (React Native + Expo Router) app for Android, iOS and web. See `AGENTS.md` for the conventions.

## Web deployment (Vercel)

The web build is a single-page app (`web.output: "single"` in `app.json`): `npx expo export --platform web` writes one `dist/index.html` plus `dist/_expo` and `dist/assets`. Routes such as `/trips/<id>` and `/trips/<id>/edit` do not exist as files, so the host must answer every other path with `index.html`, or a direct visit or a refresh ends in a 404.

- Set the Vercel project's Root Directory to `frontend/`. `vercel.json` there sets the build command, the output directory (`dist`) and the rewrite.
- The rewrite only applies to paths that are not files (Vercel serves static files first) and leaves `/_expo/` and `/assets/` alone, so a missing bundle or asset is a real 404 instead of an HTML page.
- Set the `EXPO_PUBLIC_*` variables from `.env.example` in the Vercel project settings: they are read at build time and end up in the bundle, so they must never hold secrets.
