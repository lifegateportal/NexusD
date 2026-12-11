# PJDL Library Mobile App

An isolated Capacitor app shell for iOS and Android. It loads the live library route directly so it does not nest the separate PJDL.NET installable wrapper inside the native app. The app adds native sharing, an external-browser action, connection recovery, and a safe-area-aware mobile shell.

## Local development

```sh
npm install
npm run dev
```

Set `VITE_PJDL_URL` in `.env.local` only if the live library route changes. The default is `https://nexusdirector.epicglobal.app/library`.

## Native projects

```sh
npm run build
npx cap add android
npx cap add ios
npx cap sync
npm run cap:android
npm run cap:ios
```

Android builds require Android Studio, the Android SDK, and a supported JDK. iOS builds require macOS and Xcode. Use the same `net.pjdl.library` app identifier in the store listings.

## Store readiness

This first version hosts the existing library and adds basic native actions. It is not ready for store submission yet: add and test a substantial app-specific feature, preferably offline book reading, then complete device QA, privacy disclosures, app icons, screenshots, and store review. A website wrapper alone can be rejected under Apple's minimum-functionality guideline.

Offline book caching is not implemented. The deployed `/api/library/books` endpoint currently returns `401` without a session, and this app does not have a supported public catalog URL. Offline reading therefore needs an approved read-only catalog/manifest path or a native authentication flow; this project does not change PJDL.NET or its backend.