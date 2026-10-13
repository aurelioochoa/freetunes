import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The daemon port is configurable (`make dev PORT=8100`) because :8000 is a
// common collision with other local stacks. One var drives both the proxy
// target and the URL the UI shows/copies, so they can never drift apart.
const backendOrigin = `http://127.0.0.1:${process.env.BACKEND_PORT ?? 8000}`

export default defineConfig({
  plugins: [react()],
  define: {
    __BACKEND_ORIGIN__: JSON.stringify(backendOrigin)
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      // Every backend router prefix must be listed here, or the tab that
      // calls it gets a 404 from the dev server and renders empty.
      '/health': backendOrigin,
      '/devices': backendOrigin,
      '/apps': backendOrigin,
      '/library': backendOrigin,
      '/sync': backendOrigin,
      '/backup': backendOrigin,
      '/files': backendOrigin,
      '/photos': backendOrigin,
      '/storage': backendOrigin,
      '/diagnostics': backendOrigin,
      '/tools': backendOrigin,
      '/firmware': backendOrigin,
      '/flash': backendOrigin,
      '/screen': backendOrigin,
      '/native': backendOrigin
    }
  }
})
