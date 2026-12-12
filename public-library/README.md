# EpicGlobal Public Library

Normal visits to this static site display the existing public library at `https://nexusdirector.epicglobal.app/library` in a full-screen frame. The branded install experience is available at `/install/`; installing PJDL launches that experience from the Home Screen. The original library UI, reader, navigation, and API-backed features remain on the DigitalOcean NexusDirector deployment.

## Deploy through Nexus Code

1. Import the contents of this directory as a Nexus Code project named `Public Library`.
2. Select **Static Site** and deploy. The Vite build emits the normal browsing page at `dist/index.html` and the optional install experience at `dist/install/index.html`.
3. Use the EpicGlobal URL shown in deployment status as the public library address.

The NexusDirector `/library` route must remain available for the frame. Do not redirect that route to this static site, or it will create a loop.

## Deploy on push

The GitHub Actions workflow at `.github/workflows/deploy-pjdl.yml` builds this static site and uploads it to the existing EpicGlobal static project when changes under `public-library/` are pushed to `main`. It does not change PJDL.NET DNS or modify the NexusDirector library app.

Before enabling it, add these values in the GitHub repository under **Settings → Secrets and variables → Actions**:

- Repository variable `EPICGLOBAL_PROJECT_NAME`: the exact slug of the existing EpicGlobal static project that serves PJDL.NET.
- Repository secret `EPICGLOBAL_ORCHESTRATOR_API_KEY`: the EpicGlobal orchestrator API key.
- Optional repository variable `EPICGLOBAL_API_URL`: defaults to `https://api.epicglobal.app`.

The workflow refuses to deploy without the project slug and API key. The EpicGlobal upload replaces that project's static files, so confirm the slug is the PJDL.NET wrapper project before the first push. The custom domain must already point to that EpicGlobal project.

## Install on a phone or tablet

To install PJDL, click **Install PJDL** on the home page to open `/install/`, then use its **Install app** button. Android Chrome can show its native install prompt; when manual steps are needed, the page explains where to find **Install app** or **Add to Home screen** in Chrome's menu. On iPhone or iPad, it shows the Safari steps: open **Share**, then choose **Add to Home Screen**. The installed app launches `/install/` in standalone mode. Its service worker caches both pages, bundled assets, and icons; the library itself still needs an internet connection.

## Local development

```sh
npm install
npm run dev
```

The Vite server runs at `http://localhost:5173` by default.