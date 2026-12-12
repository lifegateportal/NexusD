# EpicGlobal Public Library

This is the separately hosted PJDL public website. It renders its own responsive library pages and loads published books, videos, answers, shorts, and appearance settings from the NexusDirector public API. The server remains the single source of truth, so server-side publishing and logo changes appear on PJDL without rebuilding this static site. PJDL does not embed or link to the server's library pages.

## Deploy through Nexus Code

1. Import the contents of this directory as a Nexus Code project named `Public Library`.
2. Select **Static Site** and deploy. The project includes `package.json`, `package-lock.json`, and a Vite build that emits the static `dist/index.html`.
3. Use the EpicGlobal URL shown in deployment status as the public library address.

The public API allows browser requests from `pjdl.net`, `www.pjdl.net`, and `library.epicglobal.app` by default. Add any additional frontend origins to the NexusDirector environment as a comma-separated `PJDL_PUBLIC_ORIGINS` value. The optional `VITE_LIBRARY_API_BASE` build variable changes the HTTPS origin used to request the public library API.

## Deploy on push

The GitHub Actions workflow at `.github/workflows/deploy-pjdl.yml` builds this static site and uploads it to the existing EpicGlobal static project when changes under `public-library/` are pushed to `main`. It does not change PJDL.NET DNS or modify the NexusDirector library app.

Before enabling it, add these values in the GitHub repository under **Settings → Secrets and variables → Actions**:

- Repository variable `EPICGLOBAL_PROJECT_NAME`: the exact slug of the existing EpicGlobal static project that serves PJDL.NET.
- Repository secret `EPICGLOBAL_ORCHESTRATOR_API_KEY`: the EpicGlobal orchestrator API key.
- Optional repository variable `EPICGLOBAL_API_URL`: defaults to `https://api.epicglobal.app`.

The workflow refuses to deploy without the project slug and API key. The EpicGlobal upload replaces that project's static files, so confirm the slug is the PJDL.NET project before the first push. The custom domain must already point to that EpicGlobal project.

## Install on a phone or tablet

The `Install app` button prompts installation in browsers that support it. On iPhone or iPad, it shows the Safari steps: open **Share**, then choose **Add to Home Screen**. The installed app opens the PJDL site in standalone mode. Its service worker caches the app shell, bundled assets, and icons; live library content still needs an internet connection.

## Local development

```sh
npm install
npm run dev
```

The Vite server runs at `http://localhost:5173` by default.