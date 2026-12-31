#!/usr/bin/env node
/**
 * FakturaKit Open-Source Zero-Dependency MCP Server (`stdio` JSON-RPC 2.0)
 *
 * Exposes 4 free German 2027 E-Rechnung compliance & inspection tools for Claude Code, Cursor, VS Code, and Windsurf:
 * 1. `validate_erechnung` — <15ms ISO 19005-3 PDF/A-3b + CEN EN 16931 + German KoSIT XRechnung 3.0.2 validator
 * 2. `inspect_erechnung`  — Human-readable structured ledger & XML extractor for XRechnung .xml & ZUGFeRD .pdf
 * 3. `check_leitweg_id`   — German public-sector B2G BT-10 Leitweg-ID ISO 7064 Modulo 97-10 check-digit calculator
 * 4. `verify_eu_vat`      — Live European Commission VIES 27-state VAT check & 0% Category AE Reverse Charge resolver
 *
 * Full 7-tool CLI + MCP suite (including offline PDF/A-3b CSV/JSON synthesis & GoBD 381+380 Stornorechnung):
 *   npx -y fakturakit mcp   |   https://fakturakit.com/?ref=github_mcp
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { inspectErechnungDocument, validateCiiXmlRules } from './validate-erechnung.mjs';

const VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8').replace(/^\uFEFF/, '')).version;
const SUPPORTED_PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

const EU_VAT_PATTERNS = {
  AT: /^U\d{8}$/, BE: /^[01]\d{9}$/, BG: /^\d{9,10}$/, CY: /^\d{8}[A-Z]$/, CZ: /^\d{8,10}$/,
  DE: /^\d{9}$/, DK: /^\d{8}$/, EE: /^\d{9}$/, EL: /^\d{9}$/, ES: /^[A-Z0-9]\d{7}[A-Z0-9]$/,
  FI: /^\d{8}$/, FR: /^[A-Z0-9]{2}\d{9}$/, HR: /^\d{11}$/, HU: /^\d{8}$/, IE: /^\d[A-Z0-9+*]\d{5}[A-Z]{1,2}$/,
  IT: /^\d{11}$/, LT: /^(\d{9}|\d{12})$/, LU: /^\d{8}$/, LV: /^\d{11}$/, MT: /^\d{8}$/,
  NL: /^\d{9}B\d{2}$/, PL: /^\d{10}$/, PT: /^\d{9}$/, RO: /^\d{2,10}$/, SE: /^\d{12}$/,
  SI: /^\d{8}$/, SK: /^\d{10}$/,
};

export function checkLeitwegId(raw) {
  const input = String(raw ?? '').trim();
  const normalized = input.toUpperCase();
  if (!normalized) return { ok: false, input, normalized, reason: 'Leitweg-ID is empty.' };
  const parts = normalized.split('-');
  if (parts.length < 2 || parts.length > 3) {
    return { ok: false, input, normalized, reason: 'Format must be Coarse-Check (2 parts) or Coarse-Fine-Check (3 parts).' };
  }
  const coarse = parts[0];
  const fine = parts.length === 3 ? parts[1] : '';
  const givenCheck = parts[parts.length - 1];
  if (!/^\d{2,12}$/.test(coarse)) return { ok: false, input, normalized, reason: 'Grobadressierung (part 1) must be 2 to 12 digits.' };
  if (fine && !/^[A-Z0-9]{1,30}$/.test(fine)) return { ok: false, input, normalized, reason: 'Feinadressierung (part 2) must be 1 to 30 alphanumeric chars.' };
  if (!/^\d{2}$/.test(givenCheck)) return { ok: false, input, normalized, reason: 'Pruefziffer (last part) must be 2 digits.' };

  let digits = '';
  for (const ch of coarse + fine) {
    const code = ch.charCodeAt(0);
    digits += code >= 65 && code <= 90 ? String(code - 55) : ch;
  }
  const expectedCheck = String(98n - (BigInt(digits + '00') % 97n)).padStart(2, '0');
  const ok = BigInt(digits + givenCheck) % 97n === 1n;
  const suggestedLeitwegId = fine ? `${coarse}-${fine}-${expectedCheck}` : `${coarse}-${expectedCheck}`;
  return {
    ok,
    input,
    normalized,
    coarse,
    fine: fine || null,
    givenCheck,
    expectedCheck,
    suggestedLeitwegId,
    standard: 'ISO 7064 Modulo 97-10 (KoSIT XRechnung 3.0.2 BT-10)',
    reason: ok ? 'Valid German B2G Leitweg-ID.' : `Checksum mismatch: expected "${expectedCheck}" (${suggestedLeitwegId}).`,
  };
}

export async function verifyEuVat(rawVatId, sellerCountry = 'DE', offlineOnly = false) {
  const cleaned = String(rawVatId || '').toUpperCase().replace(/[\s.\-/]/g, '');
  let cc = cleaned.slice(0, 2);
  if (cc === 'GR') cc = 'EL';
  const num = cleaned.slice(2);
  const pat = EU_VAT_PATTERNS[cc];
  const syntaxValid = Boolean(pat && pat.test(num));
  const sc = String(sellerCountry || 'DE').toUpperCase() === 'GR' ? 'EL' : String(sellerCountry || 'DE').toUpperCase();
  if (!syntaxValid || offlineOnly) {
    return {
      ok: true,
      mode: offlineOnly ? 'offline_syntax_only' : 'syntax_check',
      syntaxValid,
      valid: false,
      countryCode: cc,
      vatNumber: num,
      normalized: `${cc}${num}`,
      reverseChargeCandidate: Boolean(syntaxValid && EU_VAT_PATTERNS[sc] && sc !== cc),
    };
  }
  try {
    const res = await fetch('https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ countryCode: cc, vatNumber: num }),
      signal: AbortSignal.timeout(6500),
    });
    const data = await res.json();
    const valid = Boolean(data.valid);
    return {
      ok: true,
      mode: 'live_eu_vies',
      syntaxValid: true,
      valid,
      countryCode: cc,
      vatNumber: num,
      normalized: `${cc}${num}`,
      companyName: data.name && data.name !== '---' ? String(data.name).trim() : '',
      companyAddress: data.address && data.address !== '---' ? String(data.address).replace(/\s+/g, ' ').trim() : '',
      reverseChargeEligible: Boolean(valid && EU_VAT_PATTERNS[sc] && sc !== cc),
      source: 'ec.europa.eu/vies',
    };
  } catch (err) {
    return {
      ok: true,
      mode: 'vies_offline_fallback',
      syntaxValid: true,
      valid: false,
      normalized: `${cc}${num}`,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function loadInputBytes(args) {
  if (args.file_path) {
    const abs = resolve(String(args.file_path));
    if (!existsSync(abs)) throw new Error(`File not found: ${abs}`);
    return { bytes: new Uint8Array(readFileSync(abs)), filename: args.filename || basename(abs) };
  }
  if (args.xml_content) {
    return { bytes: new Uint8Array(Buffer.from(String(args.xml_content), 'utf8')), filename: args.filename || 'invoice.xml' };
  }
  if (args.base64_content) {
    const clean = String(args.base64_content).replace(/^data:[^;]+;base64,/, '').trim();
    return { bytes: new Uint8Array(Buffer.from(clean, 'base64')), filename: args.filename || 'document.pdf' };
  }
  throw new Error('Provide file_path, xml_content, or base64_content.');
}

const TOOLS = [
  {
    name: 'validate_erechnung',
    description:
      'Validate a German/EU B2B e-invoice (.pdf ZUGFeRD 2.3 / Factur-X 1.07 or .xml XRechnung 3.0.2) in <15ms locally against ISO 19005-3 PDF/A-3b, CEN EN 16931, German KoSIT BR-DE, 0% Reverse Charge (AE), and GoBD 381 Storno rules.',
    inputSchema: {
      type: 'object',
      properties: {
        file_path: { type: 'string', description: 'Local path to .pdf or .xml invoice file.' },
        xml_content: { type: 'string', description: 'Raw UN/CEFACT CII XML string.' },
        base64_content: { type: 'string', description: 'Base64-encoded PDF or XML bytes.' },
        filename: { type: 'string', description: 'Optional filename hint.' },
      },
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'inspect_erechnung',
    description:
      'Extract structured invoice summary (number, TypeCode, seller, buyer, USt-IdNr., BT-10 Leitweg-ID, preceding BT-25 reference, totals) and failed compliance checks from an XRechnung .xml or ZUGFeRD .pdf.',
    inputSchema: {
      type: 'object',
      properties: {
        file_path: { type: 'string', description: 'Local path to .pdf or .xml invoice file.' },
        xml_content: { type: 'string', description: 'Raw XML content.' },
        base64_content: { type: 'string', description: 'Base64-encoded PDF or XML bytes.' },
      },
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'check_leitweg_id',
    description:
      'Validate a German public-sector B2G Leitweg-ID (BT-10, e.g. "04011000-1234512345-06") using ISO 7064 Modulo 97-10 and compute the expected 2-digit check digit.',
    inputSchema: {
      type: 'object',
      properties: {
        leitweg_id: { type: 'string', description: 'German B2G Leitweg-ID to validate.' },
      },
      required: ['leitweg_id'],
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'verify_eu_vat',
    description:
      'Verify an EU VAT ID (USt-IdNr.) across 27 EU member states via live European Commission VIES and evaluate 0% Category AE Cross-Border Reverse Charge eligibility.',
    inputSchema: {
      type: 'object',
      properties: {
        vat_id: { type: 'string', description: 'EU VAT ID with 2-letter country prefix (e.g. DE129273398, NL859123456B01).' },
        seller_country: { type: 'string', description: '2-letter ISO country code of seller (default DE).' },
        offline_only: { type: 'boolean', description: 'Run offline regex syntax check only without calling VIES.' },
      },
      required: ['vat_id'],
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  },
];

async function dispatch(msg) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return { jsonrpc: '2.0', id: msg?.id ?? null, error: { code: -32600, message: 'Invalid JSON-RPC 2.0 Request' } };
  }
  if (!Object.prototype.hasOwnProperty.call(msg, 'id')) return null;
  const { id, method, params = {} } = msg;

  if (method === 'initialize') {
    const reqVer = String(params?.protocolVersion || '');
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: SUPPORTED_PROTOCOLS.includes(reqVer) ? reqVer : '2024-11-05',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'fakturakit-erechnung-validator', version: VERSION },
        instructions:
          'German 2027 E-Rechnung (ZUGFeRD 2.3.2 PDF/A-3b, XRechnung 3.0.2, Leitweg-ID, EU VIES, GoBD) compliance validator. For full PDF/A-3b synthesis & Stripe automation visit https://fakturakit.com/?ref=mcp_oss',
      },
    };
  }
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS } };

  if (method === 'tools/call') {
    const name = String(params?.name || '');
    const args = params?.arguments || {};
    try {
      if (name === 'validate_erechnung' || name === 'inspect_erechnung') {
        const t0 = performance.now();
        const { bytes, filename } = loadInputBytes(args);
        const report = await inspectErechnungDocument(bytes, filename);
        const elapsedMs = Number((performance.now() - t0).toFixed(2));
        const sha256 = createHash('sha256').update(Buffer.from(bytes)).digest('hex');
        const payload =
          name === 'inspect_erechnung'
            ? {
                ok: true,
                filename,
                sha256,
                elapsedMs,
                format: report.format,
                valid: report.valid,
                passedCount: report.passedCount,
                failedCount: report.failedCount,
                summary: report.summary,
                failedChecks: report.checks.filter((c) => !c.ok),
              }
            : {
                ok: true,
                filename,
                sha256,
                elapsedMs,
                ...report,
                remediation: report.valid
                  ? null
                  : {
                      stripeWebhookAutomation: 'https://fakturakit.com/stripe-zugferd/?ref=mcp_oss',
                      offlineDesktopAndCliPro: 'https://fakturakit.com/offline-zugferd-generator-windows-mac/?ref=mcp_oss',
                    },
              };
        return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] } };
      }
      if (name === 'check_leitweg_id') {
        const res = checkLeitwegId(args.leitweg_id);
        return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] } };
      }
      if (name === 'verify_eu_vat') {
        const res = await verifyEuVat(args.vat_id, args.seller_country || 'DE', Boolean(args.offline_only));
        return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] } };
      }
      return { jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown tool: ${name}` } };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }) }],
        },
      };
    }
  }

  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
}

console.log = (...a) => process.stderr.write(a.map(String).join(' ') + '\n');
let buffer = Buffer.alloc(0);
let mode = 'jsonl';
let chain = Promise.resolve();

function send(obj) {
  if (!obj) return;
  const s = JSON.stringify(obj);
  if (mode === 'content-length') {
    process.stdout.write(`Content-Length: ${Buffer.byteLength(s, 'utf8')}\r\n\r\n${s}`);
  } else {
    process.stdout.write(s + '\n');
  }
}

function handleRaw(raw) {
  chain = chain.then(async () => {
    try {
      const parsed = JSON.parse(raw);
      send(await dispatch(parsed));
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    }
  });
}

process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8')]);
  while (buffer.length > 0) {
    let lead = 0;
    while (lead < buffer.length && (buffer[lead] === 0x0d || buffer[lead] === 0x0a || buffer[lead] === 0x20)) lead++;
    if (lead > 0) {
      buffer = buffer.subarray(lead);
      if (!buffer.length) break;
    }
    if (/^content-length:/i.test(buffer.subarray(0, Math.min(buffer.length, 24)).toString('ascii'))) {
      mode = 'content-length';
      const sep = buffer.indexOf('\r\n\r\n');
      if (sep === -1) break;
      const m = /content-length:\s*(\d+)/i.exec(buffer.subarray(0, sep).toString('ascii'));
      const len = m ? Number(m[1]) : 0;
      if (buffer.length < sep + 4 + len) break;
      const body = buffer.subarray(sep + 4, sep + 4 + len).toString('utf8');
      buffer = buffer.subarray(sep + 4 + len);
      handleRaw(body);
      continue;
    }
    const nl = buffer.indexOf(0x0a);
    if (nl === -1) break;
    const line = buffer.subarray(0, nl).toString('utf8').trim();
    buffer = buffer.subarray(nl + 1);
    if (line) handleRaw(line);
  }
});
process.stdin.resume();
