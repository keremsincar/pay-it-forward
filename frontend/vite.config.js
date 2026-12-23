import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { networkInterfaces } from 'node:os'

function localNetworkAddress() {
  const interfaces = networkInterfaces()
  const candidates = Object.entries(interfaces).flatMap(([name, addresses]) =>
    (addresses || []).filter(address => address.family === 'IPv4' && !address.internal &&
      /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address.address)).map(address => ({ name, address: address.address })))
  return (candidates.find(item => /^(en0|wlan\d*|wi-?fi)$/i.test(item.name)) || candidates[0])?.address
}

function qrOrigin(request) {
  if (process.env.ASKIDA_QR_ORIGIN) return new URL(process.env.ASKIDA_QR_ORIGIN).origin
  const protocol = request.socket.encrypted || request.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'
  const origin = new URL(`${protocol}://${request.headers.host}`)
  if (origin.hostname === 'localhost' || origin.hostname === '[::1]' || origin.hostname.startsWith('127.')) {
    const address = localNetworkAddress()
    if (address) origin.hostname = address
  }
  return origin.origin
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  test: { environment: 'jsdom' },
  server: { proxy: { '/api': {
    target: process.env.ASKIDA_API_TARGET || 'http://127.0.0.1:5000',
    // Keep the application host so generated meal-pass QR links open the frontend.
    changeOrigin: false,
    configure(proxy) {
      proxy.on('proxyReq', (proxyRequest, request) => {
        // A desktop localhost address is unreachable from a phone on the same Wi-Fi.
        proxyRequest.setHeader('X-Pay-It-Forward-Origin', qrOrigin(request))
      })
    },
  } } },
})
