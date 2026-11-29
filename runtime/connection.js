import { classify, classifyWithRelay } from './providers.js';

// Test the same Decisions request used during a session, using public sample metadata.
export async function probeProvider(provider, key, send = fetch) {
  const evidence = {
    task: 'Researching Saturn for an astronomy assignment.',
    hostname: 'science.nasa.gov',
    title: 'Saturn Facts - NASA Science',
  };
  try {
    const signal = AbortSignal.timeout(15_000);
    if (key) await classify(provider, key, evidence, signal, send);
    else await classifyWithRelay(provider, evidence, signal);
    return { ok: true, verified: true, message: 'Test passed. The Decisions API returned an answer.' };
  } catch (error) {
    return { ok: true, verified: false, message: error.message };
  }
}
