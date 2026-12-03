import fs from 'node:fs/promises';
import path from 'node:path';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '../config/env.js';
import { randomToken, sha256Hex, signHmac, verifyHmac } from './crypto.js';
import { AppError } from './errors.js';

const LOCAL_STORAGE_ROOT = path.resolve(process.cwd(), 'private_storage');
const SAFE_OBJECT_KEY_RE = /^(proofs|documents|imports)\/\d{4}-\d{2}-\d{2}\/[a-f0-9]{32}\.[a-z0-9]{1,8}$/;

export function assertSafeObjectKey(objectKey: string): void {
  if (!SAFE_OBJECT_KEY_RE.test(objectKey)) {
    throw new AppError(403, 'INVALID_OBJECT_KEY', 'Invalid or unsafe storage object key.');
  }
}

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

function getS3Client(): S3Client | null {
  if (!env.s3Endpoint && !env.awsAccessKeyId) return null;
  if (env.nodeEnv === 'development' && !env.s3Endpoint) return null;
  return new S3Client({
    region: env.s3Region,
    endpoint: env.s3Endpoint || undefined,
    forcePathStyle: env.s3ForcePathStyle,
    credentials:
      env.awsAccessKeyId && env.awsSecretAccessKey
        ? {
            accessKeyId: env.awsAccessKeyId,
            secretAccessKey: env.awsSecretAccessKey,
          }
        : undefined,
  });
}

export function validateUploadFile(contentType: string, sizeBytes: number, buffer?: Buffer): void {
  if (!ALLOWED_MIME_TYPES.has(contentType)) {
    throw new AppError(400, 'INVALID_FILE_TYPE', 'Only JPG, PNG, WEBP, or PDF files are allowed.');
  }
  if (sizeBytes <= 0 || sizeBytes > env.maxProofUploadBytes) {
    throw new AppError(
      400,
      'FILE_TOO_LARGE',
      `File size must be between 1 byte and ${env.maxProofUploadBytes} bytes.`
    );
  }
  if (buffer) {
    const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    const isPng = buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
    const isWebp =
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP';
    const isPdf = buffer.subarray(0, 4).toString('ascii') === '%PDF';

    if (
      (contentType === 'image/jpeg' && !isJpeg) ||
      (contentType === 'image/png' && !isPng) ||
      (contentType === 'image/webp' && !isWebp) ||
      (contentType === 'application/pdf' && !isPdf)
    ) {
      throw new AppError(400, 'FILE_SIGNATURE_MISMATCH', 'File content does not match its declared type.');
    }
  }
}

export function generatePrivateObjectKey(folder: 'proofs' | 'documents' | 'imports', ext: string): string {
  const safeExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin';
  return `${folder}/${new Date().toISOString().slice(0, 10)}/${randomToken(16)}.${safeExt}`;
}

export async function storePrivateObject(
  objectKey: string,
  buffer: Buffer,
  contentType: string
): Promise<{ sha256: string; storageMode: 's3' | 'local_private' }> {
  const sha256 = sha256Hex(buffer);
  const s3 = getS3Client();
  if (s3) {
    try {
      await s3.send(
        new PutObjectCommand({
          Bucket: env.s3Bucket,
          Key: objectKey,
          Body: buffer,
          ContentType: contentType,
        })
      );
      return { sha256, storageMode: 's3' };
    } catch {
      if (env.nodeEnv === 'production') {
        throw new AppError(502, 'STORAGE_UNAVAILABLE', 'Object storage upload failed.');
      }
    }
  }

  // Safe private local storage fallback for local dev/testing when MinIO/S3 is not running
  const fullPath = path.join(LOCAL_STORAGE_ROOT, objectKey);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, buffer);
  return { sha256, storageMode: 'local_private' };
}

export async function readPrivateObject(objectKey: string): Promise<Buffer> {
  assertSafeObjectKey(objectKey);
  const s3 = getS3Client();
  if (s3) {
    try {
      const res = await s3.send(
        new GetObjectCommand({
          Bucket: env.s3Bucket,
          Key: objectKey,
        })
      );
      const bytes = await res.Body?.transformToByteArray();
      if (bytes) return Buffer.from(bytes);
    } catch {
      // fall through to local private storage in dev
    }
  }

  const fullPath = path.join(LOCAL_STORAGE_ROOT, objectKey);
  const resolved = path.resolve(fullPath);
  if (!resolved.startsWith(LOCAL_STORAGE_ROOT)) {
    throw new AppError(403, 'FORBIDDEN', 'Invalid object path.');
  }
  return fs.readFile(resolved);
}

export async function createSignedDownloadUrl(
  objectKey: string,
  expiresInSeconds = 300
): Promise<string> {
  const s3 = getS3Client();
  if (s3) {
    try {
      return await getSignedUrl(
        s3,
        new GetObjectCommand({ Bucket: env.s3Bucket, Key: objectKey }),
        { expiresIn: expiresInSeconds }
      );
    } catch {
      // fall back to app-signed URL
    }
  }

  const exp = Math.floor(Date.now() / 1000) + expiresInSeconds;
  const payload = `${objectKey}:${exp}`;
  const sig = signHmac(payload);
  return `/api/v1/files/download?key=${encodeURIComponent(objectKey)}&exp=${exp}&sig=${sig}`;
}

export function verifySignedDownloadParams(objectKey: string, expStr: string, sig: string): void {
  assertSafeObjectKey(objectKey);
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) {
    throw new AppError(403, 'SIGNED_URL_EXPIRED', 'Download link has expired.');
  }
  if (!verifyHmac(`${objectKey}:${exp}`, sig)) {
    throw new AppError(403, 'INVALID_SIGNATURE', 'Invalid download signature.');
  }
}
