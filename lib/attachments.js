import crypto from 'node:crypto';
import { RouterError } from './util.js';

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
export const MAX_ATTACHMENTS = 10;
export const MAX_TOTAL_ATTACHMENT_BYTES = 50 * 1024 * 1024;

const EXT_BY_MIME = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'text/markdown': 'md',
  'text/csv': 'csv',
  'application/json': 'json',
};

const MIME_BY_EXT = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  js: 'text/plain',
  ts: 'text/plain',
  py: 'text/plain',
  html: 'text/plain',
  css: 'text/plain',
};

function extensionForMime(mime) {
  return EXT_BY_MIME[mime] || 'bin';
}

function mimeForFilename(name) {
  const extension = String(name || '').split('.').pop()?.toLowerCase();
  return MIME_BY_EXT[extension] || '';
}

function isPrintableText(bytes) {
  const sample = bytes.subarray(0, Math.min(bytes.length, 4096));
  if (!sample.length) return false;
  let printable = 0;
  for (const byte of sample) {
    if (byte === 9 || byte === 10 || byte === 13 || (byte >= 32 && byte <= 126)) printable += 1;
    else if (byte >= 128) printable += 1;
  }
  return printable / sample.length > 0.92;
}

function sniffMime(bytes, hint) {
  const normalized = String(hint || '').split(';')[0].trim().toLowerCase();
  if (
    normalized &&
    normalized !== 'application/octet-stream' &&
    normalized !== 'binary/octet-stream'
  ) {
    return normalized;
  }

  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (bytes.length >= 4 && bytes.subarray(0, 4).toString('ascii') === 'GIF8') {
    return 'image/gif';
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (bytes.length >= 5 && bytes.subarray(0, 5).toString('ascii') === '%PDF-') {
    return 'application/pdf';
  }
  if (isPrintableText(bytes)) return 'text/plain';
  return normalized || 'application/octet-stream';
}

function parseDataUrl(value) {
  const match = /^data:([^;,]*)((?:;charset=[^;,]+)?)(;base64)?,(.*)$/s.exec(String(value || ''));
  if (!match) return null;
  const mime = (match[1] || '').trim().toLowerCase();
  const bytes = match[3] ? Buffer.from(match[4], 'base64') : Buffer.from(decodeURIComponent(match[4]), 'utf8');
  if (!bytes.length) return null;
  return { bytes, mime };
}

function cleanBase64(value) {
  const text = String(value || '').trim();
  const data = text.startsWith('data:') ? text.split(',')[1] || '' : text;
  const bytes = Buffer.from(data.replace(/\s+/g, ''), 'base64');
  return bytes.length ? bytes : null;
}

function filenameFromDisposition(header) {
  const text = String(header || '');
  const encoded = /filename\*=(?:UTF-8'')?([^;]+)/i.exec(text);
  if (encoded) {
    try {
      return decodeURIComponent(encoded[1].trim().replace(/^"|"$/g, ''));
    } catch {
      return encoded[1].trim().replace(/^"|"$/g, '');
    }
  }
  const simple = /filename="?([^";]+)"?/i.exec(text);
  return simple ? simple[1].trim() : '';
}

function filenameFromUrl(value) {
  try {
    const url = new URL(value);
    const name = decodeURIComponent(url.pathname.split('/').pop() || '');
    return name || '';
  } catch {
    return '';
  }
}

function pushRef(list, ref) {
  if (!ref) return;
  if (ref.url || ref.data || ref.fileId || ref.fileData) list.push(ref);
}

function refsFromContentPart(part) {
  const refs = [];
  if (!part || typeof part !== 'object') return refs;
  const type = String(part.type || '');

  if (type === 'image_url' || type === 'input_image' || type.includes('image')) {
    const url =
      (typeof part.image_url === 'string' && part.image_url) ||
      part.image_url?.url ||
      part.url ||
      part.source?.url ||
      '';
    if (url) {
      pushRef(refs, { url, name: part.filename || part.name || '', mime: part.media_type || part.mime_type || '' });
      return refs;
    }
    if (part.source?.type === 'base64' && part.source.data) {
      pushRef(refs, {
        data: part.source.data,
        mime: part.source.media_type || part.mime_type || 'image/png',
        name: part.filename || part.name || '',
      });
      return refs;
    }
    if (part.data) {
      pushRef(refs, {
        data: part.data,
        mime: part.media_type || part.mime_type || 'image/png',
        name: part.filename || part.name || '',
      });
    }
    return refs;
  }

  if (type === 'input_file' || type === 'file' || type.includes('file') || type.includes('document')) {
    const file = part.file && typeof part.file === 'object' ? part.file : part;
    const name = file.filename || file.name || part.filename || part.name || '';
    const url = file.file_url || file.url || part.file_url || part.url || '';
    const data =
      file.file_data ||
      file.data ||
      part.file_data ||
      part.data ||
      '';
    if (url) refs.push({ url, name, mime: file.mime_type || part.mime_type || '' });
    else if (data) {
      const looksLikeDataUrl = String(data).startsWith('data:');
      const compact = String(data).replace(/\s+/g, '');
      const looksBase64 =
        compact.length > 0 &&
        compact.length % 4 === 0 &&
        /^[A-Za-z0-9+/=]+$/.test(compact);
      refs.push({
        data: looksLikeDataUrl || looksBase64 ? data : Buffer.from(String(data)).toString('base64'),
        mime: file.mime_type || part.mime_type || '',
        name,
        text: !looksLikeDataUrl && !looksBase64,
      });
    } else if (file.file_id || part.file_id) {
      refs.push({ fileId: file.file_id || part.file_id, name, mime: part.mime_type || '' });
    }
  }

  return refs;
}

export function collectAttachmentRefs(messages) {
  const refs = [];
  for (const message of Array.isArray(messages) ? messages : []) {
    if (!message || typeof message !== 'object') continue;
    if (Array.isArray(message.content)) {
      for (const part of message.content) refs.push(...refsFromContentPart(part));
    }
    if (Array.isArray(message.attachments)) {
      for (const attachment of message.attachments) {
        if (!attachment || typeof attachment !== 'object') continue;
        const url = attachment.url || attachment.file_url || '';
        const data = attachment.data || attachment.file_data || '';
        const name = attachment.name || attachment.filename || '';
        const mime = attachment.mime_type || attachment.mime || '';
        if (url) refs.push({ url, name, mime });
        else if (data) refs.push({ data, name, mime, text: attachment.text === true });
      }
    }
  }
  return refs;
}

async function resolveRef(ref, signal) {
  if (ref.fileId) {
    throw new RouterError(
      `Attachment file_id "${ref.fileId}" cannot be fetched. Send file_data or file_url instead.`,
      { status: 400, code: 'unsupported_attachment' },
    );
  }

  if (ref.data) {
    const bytes = ref.text ? Buffer.from(String(ref.data), 'utf8') : cleanBase64(ref.data);
    if (!bytes) {
      throw new RouterError('Attachment data is empty or not valid base64.', {
        status: 400,
        code: 'bad_attachment',
      });
    }
    const mime = sniffMime(bytes, ref.mime || mimeForFilename(ref.name));
    return {
      kind: mime.startsWith('image/') ? 'image' : 'file',
      name: ref.name || `attachment.${extensionForMime(mime)}`,
      mime,
      bytes,
    };
  }

  if (String(ref.url).startsWith('data:')) {
    const parsed = parseDataUrl(ref.url);
    if (!parsed) {
      throw new RouterError('Attachment data URL is invalid.', {
        status: 400,
        code: 'bad_attachment',
      });
    }
    const mime = sniffMime(parsed.bytes, parsed.mime || mimeForFilename(ref.name));
    return {
      kind: mime.startsWith('image/') ? 'image' : 'file',
      name: ref.name || `attachment.${extensionForMime(mime)}`,
      mime,
      bytes: parsed.bytes,
    };
  }

  if (/^https?:\/\//i.test(ref.url)) {
    const fetchSignal = signal
      ? typeof AbortSignal.any === 'function'
        ? AbortSignal.any([signal, AbortSignal.timeout(30_000)])
        : signal
      : AbortSignal.timeout(30_000);

    let response;
    try {
      response = await fetch(ref.url, {
        signal: fetchSignal,
        redirect: 'follow',
        headers: { accept: '*/*' },
      });
    } catch (error) {
      throw new RouterError(`Could not download attachment: ${error.message}`, {
        status: 502,
        code: 'attachment_fetch',
      });
    }
    if (!response.ok) {
      throw new RouterError(`Attachment download returned HTTP ${response.status}.`, {
        status: 502,
        code: 'attachment_fetch',
      });
    }
    const contentLength = Number(response.headers.get('content-length')) || 0;
    if (contentLength > MAX_ATTACHMENT_BYTES) {
      throw new RouterError('Attachment is larger than 20MB.', {
        status: 413,
        code: 'attachment_too_large',
      });
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length) {
      throw new RouterError('Attachment download was empty.', {
        status: 502,
        code: 'attachment_fetch',
      });
    }
    const headerMime = String(response.headers.get('content-type') || '').split(';')[0].trim();
    const mime = sniffMime(bytes, ref.mime || headerMime || mimeForFilename(ref.name));
    const name =
      ref.name ||
      filenameFromDisposition(response.headers.get('content-disposition')) ||
      filenameFromUrl(ref.url) ||
      `attachment.${extensionForMime(mime)}`;
    return {
      kind: mime.startsWith('image/') ? 'image' : 'file',
      name,
      mime,
      bytes,
    };
  }

  throw new RouterError('Unsupported attachment reference.', {
    status: 400,
    code: 'unsupported_attachment',
  });
}

export async function resolveAttachments(refs, options = {}) {
  const { signal } = options;
  if (!Array.isArray(refs) || refs.length === 0) return [];
  if (refs.length > MAX_ATTACHMENTS) {
    throw new RouterError(`Send at most ${MAX_ATTACHMENTS} attachments per request.`, {
      status: 400,
      code: 'too_many_attachments',
    });
  }

  const resolved = await Promise.all(refs.map((ref) => resolveRef(ref, signal)));
  const seen = new Set();
  const output = [];
  let total = 0;

  for (const attachment of resolved) {
    if (attachment.bytes.length > MAX_ATTACHMENT_BYTES) {
      throw new RouterError(`Attachment "${attachment.name}" is larger than 20MB.`, {
        status: 413,
        code: 'attachment_too_large',
      });
    }
    const sha = crypto.createHash('sha256').update(attachment.bytes).digest('hex');
    if (seen.has(sha)) continue;
    seen.add(sha);
    total += attachment.bytes.length;
    if (total > MAX_TOTAL_ATTACHMENT_BYTES) {
      throw new RouterError('Attachments are larger than 50MB in total.', {
        status: 413,
        code: 'attachment_too_large',
      });
    }
    output.push({ ...attachment, sha });
  }

  return output;
}

export function hasImageAttachments(attachments) {
  return (attachments || []).some((attachment) => attachment.kind === 'image');
}

export function attachmentFilename(attachment) {
  const name = String(attachment?.name || '').trim();
  if (name) return name.slice(0, 180);
  return `attachment.${extensionForMime(attachment?.mime)}`;
}
