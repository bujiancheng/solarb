import 'dotenv/config';
import app from './app.js';

if (!process.env.VERCEL) {
  const PORT = Number(process.env.PORT || 3003);
  app.listen(PORT, () => {
    console.log(`SolArb listening on http://localhost:${PORT}`);
  });
}

export default app;
