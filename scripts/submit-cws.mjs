#!/usr/bin/env node
/**
 * Upload and publish a Chrome MV3 zip package via Chrome Web Store API v2.
 *
 * Required environment variables:
 *   CHROME_PUBLISHER_ID
 *   CHROME_EXTENSION_ID
 *   CHROME_CLIENT_ID
 *   CHROME_CLIENT_SECRET
 *   CHROME_REFRESH_TOKEN
 *
 * Usage:
 *   node scripts/submit-cws.mjs --zip .output/ai-attention-filter-pet-0.3.4-chrome.zip [--dry-run]
 */
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

function parseArgs(argv) {
  let zipPath = '';
  let dryRun = process.env.DRY_RUN === 'true';
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--zip' && argv[i + 1]) {
      zipPath = argv[++i];
    }
  }
  return { zipPath, dryRun };
}

async function getAccessToken({ clientId, clientSecret, refreshToken }) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    signal: AbortSignal.timeout(30_000),
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(`OAuth token exchange failed (${res.status}): ${JSON.stringify(data)}`);
  }
  return data.access_token;
}

async function fetchStatus({ publisherId, extensionId, accessToken }) {
  const url = `https://chromewebstore.googleapis.com/v2/publishers/${encodeURIComponent(publisherId)}/items/${encodeURIComponent(extensionId)}:fetchStatus`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(30_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`fetchStatus failed (${res.status}): ${JSON.stringify(data)}`);
  }
  return data;
}

async function uploadZip({ publisherId, extensionId, accessToken, zipBuffer }) {
  const url = `https://chromewebstore.googleapis.com/upload/v2/publishers/${encodeURIComponent(publisherId)}/items/${encodeURIComponent(extensionId)}:upload`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/zip',
    },
    signal: AbortSignal.timeout(90_000),
    body: zipBuffer,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Upload failed (${res.status}): ${JSON.stringify(data)}`);
  }
  return data;
}

async function publishItem({ publisherId, extensionId, accessToken }) {
  const url = `https://chromewebstore.googleapis.com/v2/publishers/${encodeURIComponent(publisherId)}/items/${encodeURIComponent(extensionId)}:publish`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    signal: AbortSignal.timeout(30_000),
    body: JSON.stringify({ publishType: 'DEFAULT_PUBLISH' }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Publish failed (${res.status}): ${JSON.stringify(data)}`);
  }
  return data;
}

async function waitForAsyncUpload({ publisherId, extensionId, accessToken }) {
  for (let attempt = 1; attempt <= 20; attempt++) {
    await new Promise((r) => setTimeout(r, 3000));
    const status = await fetchStatus({ publisherId, extensionId, accessToken });
    const state = status.lastAsyncUploadState;
    console.log(`[cws-v2] Async upload poll #${attempt}: ${state ?? 'UNKNOWN'}`);
    if (state === 'SUCCEEDED') return;
    if (state === 'FAILED') {
      throw new Error(`Async upload failed: ${JSON.stringify(status)}`);
    }
  }
  throw new Error('Timed out waiting for async upload to finish');
}

async function main() {
  const { zipPath, dryRun } = parseArgs(process.argv.slice(2));
  const publisherId = (process.env.CHROME_PUBLISHER_ID ?? '').trim();
  const extensionId = (process.env.CHROME_EXTENSION_ID ?? '').trim();
  const clientId = (process.env.CHROME_CLIENT_ID ?? '').trim();
  const clientSecret = (process.env.CHROME_CLIENT_SECRET ?? '').trim();
  const refreshToken = (process.env.CHROME_REFRESH_TOKEN ?? '').trim();

  if (!publisherId || !extensionId || !clientId || !clientSecret || !refreshToken) {
    throw new Error(
      'Missing required env vars: CHROME_PUBLISHER_ID, CHROME_EXTENSION_ID, CHROME_CLIENT_ID, CHROME_CLIENT_SECRET, CHROME_REFRESH_TOKEN',
    );
  }
  if (!zipPath) {
    throw new Error('Missing --zip <path> argument');
  }

  const zipBuffer = readFileSync(zipPath);
  console.log(`[cws-v2] Package: ${basename(zipPath)} (${(zipBuffer.byteLength / 1024 / 1024).toFixed(2)} MB)`);

  console.log('[cws-v2] Exchanging OAuth refresh token for access token...');
  const accessToken = await getAccessToken({ clientId, clientSecret, refreshToken });

  if (dryRun) {
    console.log('[cws-v2] Dry run: verifying API v2 credentials via :fetchStatus...');
    const status = await fetchStatus({ publisherId, extensionId, accessToken });
    console.log('[cws-v2] Dry run succeeded. Current item status:', JSON.stringify(status));
    return;
  }

  console.log('[cws-v2] Uploading package to Chrome Web Store API v2...');
  const uploadRes = await uploadZip({ publisherId, extensionId, accessToken, zipBuffer });
  console.log('[cws-v2] Upload response:', JSON.stringify(uploadRes));

  if (uploadRes.uploadState === 'FAILED') {
    throw new Error(`Upload rejected: ${JSON.stringify(uploadRes)}`);
  }
  if (uploadRes.uploadState === 'IN_PROGRESS') {
    await waitForAsyncUpload({ publisherId, extensionId, accessToken });
  }

  console.log('[cws-v2] Submitting package for review via :publish...');
  const pubRes = await publishItem({ publisherId, extensionId, accessToken });
  console.log('[cws-v2] Publish response:', JSON.stringify(pubRes));
  console.log('[cws-v2] Done!');
}

main().catch((err) => {
  console.error('[cws-v2] ERROR:', err instanceof Error ? err.message : err);
  process.exit(1);
});
