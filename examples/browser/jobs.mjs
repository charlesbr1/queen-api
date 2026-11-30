const JOB_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const DIGEST = /^[a-f0-9]{64}$/;
const TOKEN = /^[!-~]{32,256}$/;
const MAX_HTTP_ARCHIVE_BYTES = 128 * 1024 * 1024;

export function createJobClient(address, token) {
  const base = new URL(address);
  if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1' || base.username || base.password ||
      base.pathname !== '/' || base.search || base.hash) {
    throw new Error('Enter an HTTP address on 127.0.0.1.');
  }
  if (!TOKEN.test(token)) throw new Error('Enter the private bearer token from your local service.');

  function jobPath(id) {
    if (!JOB_ID.test(id)) throw new Error('The local service returned an invalid job ID.');
    return `/jobs/${id}`;
  }

  async function request(route, options = {}) {
    const headers = new Headers(options.headers);
    headers.set('Authorization', `Bearer ${token}`);
    const response = await fetch(new URL(route, base), {
      ...options,
      headers,
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      const detail = await response.json().catch(() => null);
      throw new Error(detail?.error?.message ?? `The local service returned HTTP ${response.status}.`);
    }
    return response;
  }

  return {
    async submit(photo) {
      const response = await request('/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ photo }),
      });
      const job = await response.json();
      jobPath(job.id);
      return job;
    },
    async status(id) { return (await request(jobPath(id))).json(); },
    async cancel(id) { return (await request(jobPath(id), { method: 'DELETE' })).json(); },
    async download(job) {
      const { bytes: size, sha256 } = job.output ?? {};
      if (job.status !== 'diagnostic' || !Number.isSafeInteger(size) || size <= 0 ||
          size > MAX_HTTP_ARCHIVE_BYTES || !DIGEST.test(sha256)) {
        throw new Error('The job has no verified portrait archive.');
      }
      const response = await request(`${jobPath(job.id)}/queen`);
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength !== size) throw new Error('The download length does not match the job result.');
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      const hex = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
      if (hex !== sha256) throw new Error('The download checksum does not match the job result.');
      return bytes;
    },
  };
}
