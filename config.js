// ============================================================
//  Asset QR – platform settings
//  1) Paste your Firebase web config (Firebase console > Project
//     settings > Your apps > Web app > "firebaseConfig").
//     While apiKey is empty, the app runs in DEMO MODE: data is kept
//     only in this browser, with sample companies and users.
//  2) publicUrl = your Netlify address, e.g. "https://assets-qr.hassanbat33.workers.dev".
//     All QR codes point there. Leave "" to use the current address.
// ============================================================
export const CONFIG = {
  appName: "Asset QR",
  brandName: "Lass",          // your platform brand (logo: icons/lass-logo.svg)
  publicUrl: "https://assets-qr.hassanbat33.workers.dev",
  firebase: {
    apiKey: "AIzaSyA_t_-UWnUHW-BZzhRY3qcRozQsZYuzEUY",
    authDomain: "lass-assets.firebaseapp.com",
    projectId: "lass-assets",
    storageBucket: "lass-assets.firebasestorage.app",
    messagingSenderId: "787980434803",
    appId: "1:787980434803:web:af101e0714bca91efcd906"
  }
};
