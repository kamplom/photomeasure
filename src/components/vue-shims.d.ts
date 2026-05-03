import type { App } from 'vue';
import { createPinia } from 'pinia';

declare module '@astrojs/vue' {
  interface HookArgs {
    app: App;
  }
}

export default function piniaPlugin(app: App) {
  app.use(createPinia());
}