import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import {
  GasSimulatorEnvironment,
  type MockUpstreamHandler,
  type MockUpstreamRequest,
} from './runtime.ts';

const PORT = Number(process.env.GAS_SIM_PORT || 3001);

export function syncLiveHttpUpstream(req: MockUpstreamRequest) {
  const workerScript = `
    (async () => {
      const input = JSON.parse(process.argv[1]);
      const init = {
        method: input.method || 'GET',
        headers: input.headers || {},
        redirect: input.followRedirects ? 'follow' : 'manual',
        signal: AbortSignal.timeout(25000),
      };
      if (input.payloadBase64 && init.method !== 'GET' && init.method !== 'HEAD') {
        init.body = Buffer.from(input.payloadBase64, 'base64');
      }
      const res = await fetch(input.url, init);
      const buf = Buffer.from(await res.arrayBuffer());
      const headers = {};
      if (typeof res.headers.getSetCookie === 'function') {
        const sc = res.headers.getSetCookie();
        if (sc.length > 0) headers['Set-Cookie'] = sc;
      }
      res.headers.forEach((v, k) => {
        if (k.toLowerCase() !== 'set-cookie') headers[k] = v;
      });
      process.stdout.write(JSON.stringify({
        status: res.status,
        headers,
        bodyBase64: buf.toString('base64'),
      }));
    })().catch((e) => {
      process.stderr.write(String(e && e.stack ? e.stack : e));
      process.exit(1);
    });
  `;

  const payloadBase64 =
    typeof req.payload === 'string'
      ? Buffer.from(req.payload, 'utf8').toString('base64')
      : req.payload instanceof Uint8Array
        ? Buffer.from(req.payload).toString('base64')
        : Array.isArray(req.payload)
          ? Buffer.from(req.payload.map((b) => b & 0xff)).toString('base64')
          : undefined;

  const proc = spawnSync(
    process.execPath,
    [
      '-e',
      workerScript,
      JSON.stringify({
        url: req.url,
        method: req.method,
        headers: req.headers,
        payloadBase64,
        followRedirects: req.followRedirects,
      }),
    ],
    { maxBuffer: 32 * 1024 * 1024, timeout: 30000 },
  );

  if (proc.status !== 0) {
    throw new Error(proc.stderr?.toString('utf8') || 'Upstream live fetch failed');
  }

  const parsed = JSON.parse(proc.stdout.toString('utf8')) as {
    status: number;
    headers: Record<string, string | string[]>;
    bodyBase64: string;
  };
  return {
    status: parsed.status,
    headers: parsed.headers,
    body: Buffer.from(parsed.bodyBase64, 'base64'),
  };
}

const GAS_BRIDGE_CLIENT_SCRIPT = `
<script>
(function() {
  function createRunner(successCb, failureCb) {
    function callFn(name, args) {
      fetch('/__gas_rpc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fnName: name, args: args })
      })
      .then(function(r) { return r.json(); })
      .then(function(payload) {
        if (payload && payload.ok) {
          if (typeof successCb === 'function') successCb(payload.result);
        } else {
          if (typeof failureCb === 'function') failureCb(new Error((payload && payload.error) || 'GAS RPC error'));
        }
      })
      .catch(function(err) {
        if (typeof failureCb === 'function') failureCb(err);
      });
    }
    return new Proxy({}, {
      get: function(_target, prop) {
        if (prop === 'withSuccessHandler') {
          return function(cb) { return createRunner(cb, failureCb); };
        }
        if (prop === 'withFailureHandler') {
          return function(cb) { return createRunner(successCb, cb); };
        }
        return function() {
          callFn(String(prop), Array.prototype.slice.call(arguments));
        };
      }
    });
  }
  window.google = window.google || {};
  window.google.script = { run: createRunner(null, null) };
})();
</script>
`;

function buildGasQueryParams(query: express.Request['query']): {
  parameter: Record<string, string>;
  parameters: Record<string, string[]>;
} {
  const parameter: Record<string, string> = {};
  const parameters: Record<string, string[]> = {};
  for (const [k, rawVal] of Object.entries(query)) {
    if (Array.isArray(rawVal)) {
      const strs = rawVal.map((v) => String(v ?? ''));
      parameter[k] = strs[0] ?? '';
      parameters[k] = strs;
    } else if (rawVal !== undefined) {
      const s = String(rawVal);
      parameter[k] = s;
      parameters[k] = [s];
    }
  }
  return { parameter, parameters };
}

export function createGasSimApp(options?: {
  env?: GasSimulatorEnvironment;
  initialScriptProperties?: Record<string, string>;
  upstreamHandler?: MockUpstreamHandler;
}): { app: express.Express; env: GasSimulatorEnvironment } {
  const env =
    options?.env ??
    new GasSimulatorEnvironment({
      initialScriptProperties: options?.initialScriptProperties ?? {
        ...(process.env.APP_PASSWORD_HASH ? { APP_PASSWORD_HASH: process.env.APP_PASSWORD_HASH } : {}),
        ...(process.env.FLARESOLVERR_URL ? { FLARESOLVERR_URL: process.env.FLARESOLVERR_URL } : {}),
      },
      upstreamHandler: options?.upstreamHandler ?? syncLiveHttpUpstream,
    });

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(express.text({ type: 'text/*', limit: '10mb' }));

  app.get('/', (req, res) => {
    const { parameter, parameters } = buildGasQueryParams(req.query);
    const out = env.invoke<{
      getContent(): string;
      getMimeType?: () => string;
    }>('doGet', { parameter, parameters });

    const content = out.getContent();
    const mime = typeof out.getMimeType === 'function' ? out.getMimeType() : undefined;

    if (mime === 'JSON') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.send(content);
      return;
    }
    if (mime === 'TEXT') {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.send(content);
      return;
    }

    const html = /<head\b[^>]*>/i.test(content)
      ? content.replace(/<head\b[^>]*>/i, (matched) => `${matched}\n${GAS_BRIDGE_CLIENT_SCRIPT}`)
      : `${GAS_BRIDGE_CLIENT_SCRIPT}\n${content}`;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  });

  app.post('/__gas_rpc', (req, res) => {
    try {
      const parsedBody =
        typeof req.body === 'string'
          ? (JSON.parse(req.body || '{}') as { fnName?: string; args?: unknown[] })
          : ((req.body ?? {}) as { fnName?: string; args?: unknown[] });
      const { fnName, args } = parsedBody;
      const ALLOWED = new Set([
        'gasApiDispatch',
        'gasProxyImageBase64',
        'gasProxyImagesBatch',
        'gasHlsProxy',
        'gasFetchBinaryBase64',
      ]);
      if (!fnName || !ALLOWED.has(fnName)) {
        res.status(400).json({ ok: false, error: `Disallowed GAS RPC function: ${fnName}` });
        return;
      }
      const result = env.invokeRpc(fnName, ...(Array.isArray(args) ? args : []));
      res.json({ ok: true, result });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.post('/doPost', (req, res) => {
    const { parameter, parameters } = buildGasQueryParams(req.query);
    const contents =
      typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
    const out = env.invoke<{ getContent(): string }>('doPost', {
      parameter,
      parameters,
      postData: {
        contents,
        type: req.header('content-type') ?? 'application/json',
      },
    });
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.send(out.getContent());
  });

  return { app, env };
}

const isMainModule =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  const { app } = createGasSimApp();
  app.listen(PORT, '127.0.0.1', () => {
    console.log(`[gas-sim] Simulated Google Apps Script server listening on http://127.0.0.1:${PORT}`);
  });
}
