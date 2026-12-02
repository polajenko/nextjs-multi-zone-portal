import { warnIfOpen } from './lib/auth-provider.js';

// Runs once when the portal starts (Next.js instrumentation hook): says loudly
// when AUTH_PROVIDER=open lets anyone in.
export function register() {
  warnIfOpen();
}
