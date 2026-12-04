import { createApp } from './app.js';
import { loadConfig } from './config/env.js';

const config = loadConfig();
const app = createApp({ config });

if (!process.env.VERCEL) {
  app.listen(config.port, () => {
    console.log(`Truck Monitoring API listening on http://localhost:${config.port}`);
  });
}

export default app;
