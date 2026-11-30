export async function fetchOfficialJson(url, { request = fetch, attempts = 2, delayMs = 1000 } = {}) {
  const endpoint = new URL(url).pathname;
  for (let attempt = 0; attempt < attempts; attempt++) {
    let retry = true;
    try {
      const response = await request(url, { signal: AbortSignal.timeout(20000), headers: { Accept: "application/json" } });
      if (!response.ok) {
        retry = response.status === 429 || response.status >= 500;
        throw new Error(`HTTP ${response.status}`);
      }
      return await response.json();
    } catch (error) {
      if (!retry || attempt === attempts - 1) throw new Error(`${endpoint}: ${error.message}`, { cause: error });
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}
