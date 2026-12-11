import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "net.pjdl.library",
  appName: "PJDL Library",
  webDir: "dist",
  server: {
    allowNavigation: [
      "pjdl.net",
      "www.pjdl.net",
      "nexusdirector.epicglobal.app",
    ],
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1200,
      backgroundColor: "#020617",
      showSpinner: false,
    },
    StatusBar: {
      backgroundColor: "#020617",
      style: "LIGHT",
      overlaysWebView: false,
    },
  },
};

export default config;