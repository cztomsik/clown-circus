export const log = (m: any) => console.log(`[${new Date().toISOString()}] ${m}`);
export const logWarn = (m: any) => console.warn(`[${new Date().toISOString()}] ${m}`);
export const logErr = (m: any, err: any) => console.error(`[${new Date().toISOString()}] ${m}`, err);
