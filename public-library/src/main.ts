import "./style.css";
import { createIcons, RotateCw, Share2 } from "lucide";

const frame = document.querySelector<HTMLIFrameElement>("#public-library");
const loading = document.querySelector<HTMLElement>("#loading");
const loadingMessage = document.querySelector<HTMLElement>("#loading-message");
const installButton = document.querySelector<HTMLButtonElement>("#install-app");
const installHelp = document.querySelector<HTMLElement>("#install-help");
const installInstructions = document.querySelector<HTMLElement>("#install-instructions");
const closeInstallHelp = document.querySelector<HTMLButtonElement>("#close-install-help");
const reloadButton = document.querySelector<HTMLButtonElement>("#reload-library");
const shareButton = document.querySelector<HTMLButtonElement>("#share-library");
const actionStatus = document.querySelector<HTMLElement>("#action-status");

const installRoute = window.location.pathname.replace(/\/+$/, "") === "/install";
document.body.classList.toggle("install-mode", installRoute);

if (
  !frame || !loading || !loadingMessage || !installButton
  || !installHelp || !installInstructions || !closeInstallHelp || !reloadButton || !shareButton || !actionStatus
) {
  throw new Error("The public library preview shell is incomplete.");
}

const loadingElement = loading!;
const loadingMessageElement = loadingMessage!;
const installButtonElement = installButton!;
const installHelpElement = installHelp!;
const installInstructionsElement = installInstructions!;
const closeInstallHelpButton = closeInstallHelp!;

createIcons({ icons: { RotateCw, Share2 } });

const libraryUrl = import.meta.env.DEV
  ? "/library"
  : "https://nexusdirector.epicglobal.app/library";

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

let deferredInstallPrompt: InstallPromptEvent | null = null;
let libraryLoaded = false;

function closeInstallDialog() {
  installHelpElement.hidden = true;
}

function showInstallInstructions() {
  const userAgent = navigator.userAgent;
  const isAppleTouchDevice = /iPhone|iPad|iPod/i.test(userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isAndroidChrome = /Android/i.test(userAgent)
    && /Chrome\/\d+/i.test(userAgent)
    && !/(EdgA|OPR|SamsungBrowser)/i.test(userAgent);
  const isAndroid = /Android/i.test(userAgent);
  let instructions = "Open your browser menu and choose Install app or Add to Home Screen.";
  if (isAppleTouchDevice) {
    instructions = "In Safari, tap Share, then choose Add to Home Screen.";
  } else if (isAndroidChrome) {
    instructions = "In Google Chrome, tap ⋮, then choose Install app. If that option isn't available, choose Add to Home screen.";
  } else if (isAndroid) {
    instructions = "Open your browser menu (⋮) and choose Install app or Add to Home screen.";
  }
  installInstructionsElement.textContent = instructions;
  installHelpElement.hidden = false;
  closeInstallHelpButton.focus();
}

function updateConnectionState() {
  if (!navigator.onLine) {
    loadingMessageElement.textContent = "You are offline. Reconnect to load the library.";
    loadingElement.hidden = false;
    return;
  }
  if (!libraryLoaded) {
    loadingMessageElement.textContent = "Connecting to PJDL Library...";
    loadingElement.hidden = false;
  }
}

function hideInstallButtonWhenStandalone() {
  const standaloneNavigator = navigator as Navigator & { standalone?: boolean };
  if (window.matchMedia("(display-mode: standalone)").matches || standaloneNavigator.standalone) {
    installButtonElement.hidden = true;
  }
}

window.addEventListener("beforeinstallprompt", (event: Event) => {
  event.preventDefault();
  deferredInstallPrompt = event as InstallPromptEvent;
});

window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  installButtonElement.hidden = true;
});

installButtonElement.addEventListener("click", async () => {
  if (!deferredInstallPrompt) {
    showInstallInstructions();
    return;
  }

  const prompt = deferredInstallPrompt;
  deferredInstallPrompt = null;
  try {
    await prompt.prompt();
    const choice = await prompt.userChoice;
    if (choice.outcome === "accepted") installButtonElement.hidden = true;
  } catch {
    showInstallInstructions();
  }
});

closeInstallHelpButton.addEventListener("click", closeInstallDialog);
installHelpElement.addEventListener("click", (event) => {
  if ((event.target as HTMLElement).hasAttribute("data-close-install")) closeInstallDialog();
});
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !installHelpElement.hidden) closeInstallDialog();
});

reloadButton.addEventListener("click", () => {
  libraryLoaded = false;
  updateConnectionState();
  frame.src = libraryUrl;
});

shareButton.addEventListener("click", async () => {
  try {
    if (navigator.share) {
      await navigator.share({ title: "PJDL Public Library", url: window.location.origin });
    } else {
      await navigator.clipboard.writeText(window.location.origin);
      actionStatus.textContent = "Library link copied.";
    }
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "AbortError")) {
      actionStatus.textContent = "Could not share the library link.";
    }
  }
});

frame.addEventListener("load", () => {
  if (navigator.onLine) {
    libraryLoaded = true;
    loadingElement.hidden = true;
  }
});

window.addEventListener("offline", updateConnectionState);
window.addEventListener("online", () => {
  libraryLoaded = false;
  updateConnectionState();
  frame.src = libraryUrl;
});

hideInstallButtonWhenStandalone();

if ("serviceWorker" in navigator && !import.meta.env.DEV) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js").catch(() => {
      actionStatus.textContent = "Home-screen install is unavailable in this browser.";
    });
  });
}

frame.src = libraryUrl;