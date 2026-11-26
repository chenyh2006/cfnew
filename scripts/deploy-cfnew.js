// GitHub Actions 内部署 cfnew 精简内核到 cf-huamian Worker
// 零依赖：仅用 Node.js 18+ 内置 fetch / FormData / Blob，Actions 用 node-version: 20
// 敏感项由 GitHub Secrets 注入，标识符由 workflow env 明文提供
const fs = require('fs');
const path = require('path');

const {
  CF_API_TOKEN,
  CF_ACCOUNT_ID,
  WORKER_NAME,
  CF_CFNEW_KV_NS,
  UUID,
} = process.env;

for (const [k, v] of Object.entries({ CF_API_TOKEN, CF_ACCOUNT_ID, WORKER_NAME, CF_CFNEW_KV_NS, UUID })) {
  if (!v) { console.error('缺少必需的环境变量:', k); process.exit(1); }
}

// 仓库根内核文件名为 _worker.js；该 Worker 线上入口模块名为 worker.js（历史命名）
const workerPath = path.join(__dirname, '..', '_worker.js');
let code = fs.readFileSync(workerPath);
// 剥离 UTF-8 BOM，避免 Workers 模块入口异常
if (code[0] === 0xef && code[1] === 0xbb && code[2] === 0xbf) {
  code = code.subarray(3);
  console.log('已剥离 UTF-8 BOM');
}

const metadata = {
  main_module: 'worker.js',
  compatibility_date: '2026-01-20',
  bindings: [
    { type: 'plain_text', name: 'u', text: UUID },
    { type: 'kv_namespace', name: 'C', namespace_id: CF_CFNEW_KV_NS },
  ],
};

const form = new FormData();
form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
// 第三个参数 filename 必须与 main_module 一致（worker.js），否则 CF 报 No such module
form.append('worker.js', new Blob([code], { type: 'application/javascript+module' }), 'worker.js');

const url = `https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT_ID}/workers/scripts/${WORKER_NAME}`;

(async () => {
  console.log('部署目标:', url);
  console.log('代码大小:', (code.length / 1024).toFixed(1), 'KB | 绑定: u(plain_text) + C(kv', CF_CFNEW_KV_NS.slice(0, 6) + '…)');
  const res = await fetch(url, {
    method: 'PUT',
    headers: { Authorization: 'Bearer ' + CF_API_TOKEN },
    body: form,
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { console.log(text); }
  if (json) {
    console.log('HTTP', res.status, '| success=', json.success,
      '| deployment_id=', json.result && json.result.deployment_id,
      '| etag=', json.result && json.result.etag);
    if (json.errors && json.errors.length) console.log('errors:', JSON.stringify(json.errors));
  }
  if (!res.ok || (json && json.success === false)) process.exit(1);
  console.log('✅ cf-huamian 部署成功');
})().catch((e) => { console.error('部署失败:', e); process.exit(1); });
