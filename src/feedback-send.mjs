import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { feedbackEndpoint as endpoint, emailDomain } from './edition.mjs';

const types = ['idea', 'bug', 'praise'];
const run = promisify(execFile);

export async function sendFeedback(root, payload = {}) {
  if (!endpoint) throw new Error('Feedback goes to GitHub issues in this edition.');
  const type = types.includes(payload.type) ? payload.type : 'idea';
  const message = typeof payload.message === 'string' ? payload.message.trim() : '';
  if (!message) throw new Error('Write a message before sending.');
  if (message.length > 4000) throw new Error('Keep the message under 4000 characters.');
  let email = typeof payload.email === 'string' ? payload.email.trim() : '';
  if (email && !email.includes('@') && emailDomain) email = `${email}@${emailDomain}`;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email address.');
  const git = await run('git', ['config', 'user.name'], { cwd: root, timeout: 1000 }).catch(() => null);
  const body = {
    type,
    message,
    email: email || null,
    project_name: path.basename(root),
    git_user_name: git?.stdout.trim() || null,
    occurred_at: new Date().toISOString(),
  };
  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new Error('Could not reach the feedback service. Try again later.');
  }
  void response.body?.cancel().catch(() => {});
  if (!response.ok) throw new Error(`The feedback service returned ${response.status}. Try again later.`);
  return { sent: true };
}
