import fs from 'node:fs/promises';
import { runtime, readJSON } from './files.mjs';

export async function agentRequest(root, operation, payload, { timeout = 370000 } = {}) {
  const connection = await readJSON(runtime(root, 'server.json'));
  if (!connection) return { available: false };
  const url = new URL(connection.origin);
  if (
    connection.protocol !== 1 ||
    url.protocol !== 'http:' ||
    url.hostname !== '127.0.0.1' ||
    url.username ||
    url.password ||
    (await fs.realpath(root)) !== connection.root ||
    !/^[a-f0-9]{64}$/.test(connection.token)
  )
    throw new Error('Invalid project server connection. Restart Spequi in this project.');
  let response;
  try {
    response = await fetch(`${url.origin}/api/agent/${operation}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${connection.token}` },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw Object.assign(new Error('The project server is unavailable. Restart node .spequi/server.mjs; queued requests are saved.'), {
      retryable: true,
    });
  }
  // A restarting server answers with a new token or not at all for a moment; callers may retry these.
  const retryable = [401, 403, 502, 503, 504].includes(response.status);
  let result;
  try {
    result = await response.json();
  } catch {
    throw Object.assign(new Error('The project server sent an unreadable answer.'), { retryable: true });
  }
  if (!response.ok) throw Object.assign(new Error(result.error || 'Agent request failed'), { code: result.code, retryable });
  if (result.protocol !== 1 || result.root !== connection.root)
    throw new Error('Agent response belongs to another project or protocol. Restart this project server.');
  return { available: true, result };
}
