import { json } from './_http.js';

export const config = { runtime: 'edge' };

export default async function handler() {
  const accounts = Boolean(process.env.DATABASE_URL || process.env.POSTGRES_URL);
  return json({
    ok: true,
    service: 'SmartMedicineLM',
    version: '0.3.0',
    accounts,
    localStore: process.env.SM_LOCAL_STORE === '1',
    dataDir: process.env.SM_DATA_DIR_LABEL || undefined,
    loginRequired: accounts && process.env.REQUIRE_LOGIN !== 'false',
    time: new Date().toISOString(),
  });
}
