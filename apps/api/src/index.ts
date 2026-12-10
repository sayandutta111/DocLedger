import { createApp } from './app';
import { loadConfig } from './config';

const config = loadConfig();
const { app } = createApp(config);

app.listen(config.port, () => {
  console.log(`ViralLens API listening on http://localhost:${config.port}`);
  if (!config.geminiApiKey) {
    console.warn('[Warning] GEMINI_API_KEY is not set. Add it to .env to enable Gemini embeddings and grounded Q&A.');
  }
});
