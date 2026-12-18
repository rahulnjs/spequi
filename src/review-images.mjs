import fs from 'node:fs/promises';
import { randomUUID, createHash } from 'node:crypto';
import { within, safeID, readJSON, writeJSON, withLock } from './files.mjs';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const imageID = (id) => /^[a-f0-9-]{36}\.[a-z0-9]{1,12}$/.test(id || '');
const imagePath = (scope, id) => `.spequi/reviews/${scopeID(scope)}/images/${id}`;
const scopeID = (scope) => safeID(String(scope).replace(/^draft-/, ''));
const draftScope = (scope) => /^draft-/.test(String(scope));

export async function readReviewImage(root, scope, id, requested = scope) {
  if (!imageID(id)) throw new Error('Invalid attachment reference');
  const file = imagePath(scope, id);
  const metadata = await readJSON(await within(root, file + '.json'));
  if (!metadata) throw new Error('Attachment not found');
  const bytes = await fs.readFile(await within(root, file));
  if (digest(bytes) !== metadata.hash) throw new Error('Attachment changed since upload');
  return {
    ...metadata,
    type: { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' }[id.split('.').at(-1)] || 'application/octet-stream',
    id,
    file,
    url: `${draftScope(requested) ? '/api/drafts/' + scopeID(requested) : '/api/reviews/' + requested}/images/${id}`,
    bytes,
  };
}

export async function saveReviewImage(root, scope, { name, data }) {
  const stored = scopeID(scope);
  safeID(scope);
  if (typeof data !== 'string' || data.length > 7 * 1024 * 1024 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data))
    throw new Error('Choose a file up to 5 MiB');
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length > 5 * 1024 * 1024) throw new Error('Choose a file up to 5 MiB');
  const png =
    bytes.length >= 24 &&
    bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
    bytes.toString('ascii', 12, 16) === 'IHDR';
  const jpg = bytes.length > 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  const webp = bytes.length >= 16 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  name =
    String(name || 'Attachment')
      .replace(/[\x00-\x1f\x7f]/g, '')
      .split(/[\\/]/)
      .at(-1)
      .slice(0, 160) || 'Attachment';
  let extension = name.split('.').length > 1 ? name.split('.').at(-1).toLowerCase() : 'bin';
  if (!/^[a-z0-9]{1,12}$/.test(extension) || ['png', 'jpg', 'jpeg', 'webp'].includes(extension)) extension = 'bin';
  const format = png
    ? ['image/png', 'png']
    : jpg
      ? ['image/jpeg', 'jpg']
      : webp
        ? ['image/webp', 'webp']
        : ['application/octet-stream', extension];
  if (png && (!bytes.readUInt32BE(16) || !bytes.readUInt32BE(20) || bytes.readUInt32BE(16) * bytes.readUInt32BE(20) > 40000000))
    throw new Error('Choose an image smaller than 40 megapixels');
  return withLock(await within(root, `.spequi/reviews/${stored}/images.lock`), async () => {
    const directory = await within(root, `.spequi/reviews/${stored}/images`);
    await fs.mkdir(directory, { recursive: true });
    let size = 0;
    for (const file of await fs.readdir(directory))
      if (imageID(file)) size += (await fs.stat(await within(root, imagePath(stored, file)))).size;
    if (size + bytes.length > 100 * 1024 * 1024) throw new Error('This review has reached its 100 MiB attachment limit');
    const id = `${randomUUID()}.${format[1]}`,
      file = imagePath(stored, id);
    const metadata = { name, type: format[0], size: bytes.length, hash: digest(bytes) };
    await fs.writeFile(await within(root, file), bytes, { flag: 'wx', mode: 0o600 });
    await writeJSON(await within(root, file + '.json'), metadata);
    return { ...metadata, id, file, url: (draftScope(scope) ? `/api/drafts/${stored}` : `/api/reviews/${scope}`) + `/images/${id}` };
  });
}

async function owningScope(root, id) {
  const base = await within(root, '.spequi/reviews');
  for (const name of await fs.readdir(base).catch(() => [])) {
    if (!(await readJSON(await within(root, `.spequi/reviews/${name}/images/${id}.json`)))) continue;
    const reviewed =
      (await readJSON(await within(root, `.spequi/reviews/${name}/scope.json`))) ||
      (await readJSON(await within(root, `.spequi/jobs/${name}.json`)));
    return reviewed ? name : `draft-${name}`;
  }
  return null;
}

export async function commentImages(root, scope, value = []) {
  let ids;
  try {
    ids = typeof value === 'string' ? JSON.parse(value) : value;
  } catch {
    throw new Error('Invalid attachment references');
  }
  if (!Array.isArray(ids) || ids.length > 4 || new Set(ids).size !== ids.length) throw new Error('Attach up to four files');
  return Promise.all(
    ids.map(async (id) => {
      const resolve = async (requested) => {
        const { bytes, ...image } = await readReviewImage(root, requested, id, requested);
        return image;
      };
      try {
        return await resolve(scope);
      } catch (error) {
        if (error.message !== 'Attachment not found') throw error;
        // An upload can land in a different scope than the form later reports; attachment ids are unique, so use the owner.
        const owner = await owningScope(root, id);
        if (!owner) throw error;
        return resolve(owner);
      }
    }),
  );
}
