/// <reference types="vite/client" />

// Injected by `define` in vite.config.ts: the origin the dev proxy forwards
// to, so the UI never hardcodes a daemon port.
declare const __BACKEND_ORIGIN__: string;
