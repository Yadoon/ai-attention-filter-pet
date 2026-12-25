import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const pkgVersion: string =
  process.env.npm_package_version ||
  JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version ||
  '0.0.0';

function gitShortHash(): string {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
  } catch {
    return 'nogit';
  }
}

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: ({ command }) => ({
    // Fixed RSA public key so unpacked installs across multiple devices share the exact
    // same Chrome Extension ID (gpbbbfhdglcbbkeanhfbiickicmmeonl) and can use chrome.storage.sync.
    // Chrome Web Store rejects manifests containing `key`, so omit it when CWS=1.
    ...(process.env.CWS === '1'
      ? {}
      : {
          key: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA4tMrjs/nHgJeaHNco5TganPvNCzqF3m49S9z4vKLxO1iQdcaJe27hJh8A73Ju94MtMSUXP5DkIZtKblseKLpeFa0BIkscr8hQa6eENWZRIJe1QvLKBjcyo4/21pGlRXPhbeAybhnulXhC+MdFu1ots/NL0SquNum5PFePTaOXOMPKLNPFOFSckTzqdkRB7ZGRtR2mKh4RN5spbI/IkZWddQ3NGfV+5UzY6M7LfOWqTXgxCpZsfnXHJrCOxg0P6bB7Edr6PAdAW7leIzTmB0l/P0atgl5C8+lu43dxEuILmJt911iOOfCHvVEiWVfNqXgmyQ/J0KUdeZ7PSS+jAqyPwIDAQAB',
        }),
    name: command === 'serve' ? 'AT Pet (dev)' : 'AT Pet',
    version: pkgVersion,
    // Shown on chrome://extensions so a stale/foreign build is obvious at a glance.
    version_name: `${pkgVersion}+${gitShortHash()}`,
    description: '本地 AI 注意力过滤与伴生数字宠物（B 站 / 小红书 / 抖音网页版）',
    permissions: ['storage', 'offscreen'],
    host_permissions: [
      '*://*.bilibili.com/*',
      '*://*.hdslb.com/*',
      '*://*.bilivideo.com/*',
      '*://*.bilivideo.cn/*',
      '*://*.xiaohongshu.com/*',
      '*://*.xhscdn.com/*',
      '*://*.douyin.com/*',
      '*://*.douyinvod.com/*',
      '*://*.zjcdn.com/*',
      '*://*.snssdk.com/*',
      '*://*.byteimg.com/*',
      '*://*.ibytedtos.com/*',
      'https://huggingface.co/*',
      'https://*.huggingface.co/*',
      'https://*.hf.co/*',
      'https://hf-mirror.com/*',
      'https://*.hf-mirror.com/*',
      'https://bsbsb.top/*',
    ],
    content_security_policy: {
      extension_pages:
        "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';",
    },
    web_accessible_resources: [
      {
        resources: ['pets/*'],
        matches: ['*://*.bilibili.com/*', '*://*.xiaohongshu.com/*', '*://*.douyin.com/*'],
      },
    ],
  }),
});
