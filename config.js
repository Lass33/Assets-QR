// ============================================================
//  Asset QR – platform settings
//  1) Paste your Firebase web config (Firebase console > Project
//     settings > Your apps > Web app > "firebaseConfig").
//     While apiKey is empty, the app runs in DEMO MODE: data is kept
//     only in this browser, with sample companies and users.
//  2) publicUrl = your Netlify address, e.g. "https://asset-qr.netlify.app".
//     All QR codes point there. Leave "" to use the current address.
// ============================================================
export const CONFIG = {
  appName: "Asset QR",
  brandName: "Lass",          // your platform brand (logo: icons/lass-logo.svg)
  publicUrl: "https://assets-qr.hassanbat33.workers.dev",
  firebase: {
    apiKey: "",
    authDomain: "",
    projectId: "",
    storageBucket: "",
    messagingSenderId: "",
    appId: ""
  }
};
