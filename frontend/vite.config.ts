import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
  ],

  server: {
    host: "127.0.0.1",
    port: 5173,
    open: false,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:4002",
        changeOrigin: true,
      },
      "/auth": {
        target: "http://127.0.0.1:4002",
        changeOrigin: true,
      },
      "/account": {
        target: "http://127.0.0.1:4002",
        changeOrigin: true,
      },
      "/follow": {
        target: "http://127.0.0.1:4002",
        changeOrigin: true,
      },
      "/posts": {
        target: "http://127.0.0.1:4002",
        changeOrigin: true,
      },
      "/chats": {
        target: "http://127.0.0.1:4002",
        changeOrigin: true,
      },
      "/ai": {
        target: "http://127.0.0.1:4002",
        changeOrigin: true,
      },
      "/uploads": {
        target: "http://127.0.0.1:4002",
        changeOrigin: true,
      },
      "/socket.io": {
        target: "http://127.0.0.1:4002",
        ws: true,
        changeOrigin: true,
      },
    },
  },

  preview: {
    host: "127.0.0.1",
    port: 4173,
  },

  resolve: {
    alias: {
      "@": "/src",
    },
  },
});
