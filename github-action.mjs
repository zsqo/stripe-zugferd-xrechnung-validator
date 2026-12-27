#!/usr/bin/env node
/**
 * FakturaKit Zero-Dependency GitHub Action Runner (Node 20+)
 * Validates ZUGFeRD 2.3.2 / Factur-X 1.07 (ISO 19005-3 PDF/A-3b) and KoSIT XRechnung 3.0.2
 * (UN/CEFACT CII D16B & OASIS UBL 2.1) files in ~1-15ms with GitHub PR annotations & Step Summary.
 */

import { appendFileSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { inspectErechnungDocument } from './validate-erechnung.mjs';

function escapeCmdVal(s) {
  return String(s ?? '')
    .replace(/%/g, '%25')
    .replace(/\r/g, '%0D')
    .replace(/\n/g, '%0A');
}

function escapeCmdProp(s) {
  return escapeCmdVal(s).replace(/:/g, '%3A').replace(/,/g, '%2C');
}

function wildcardToRegex(pattern) {
  const escaped = pattern.replace(/[.+^$()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp('^' + escaped + '$', 'i');
}

function collectInvoiceFiles(rawInput, cwd) {
  const tokens = String(rawInput || '')
    .split(/[\r\n]+/)
    .flatMap((line) => {
      const trimmed = line.trim();
      if (!trimmed) return [];
      // Keep quoted paths intact, otherwise split by whitespace
      const matches = trimmed.match(/(?:"[^"]+"|'[^']+'|\S+)/g) || [];
      return matches.map((t) => t.replace(/^["']|["']$/g, '').trim()).filter(Boolean);
    });

  const found = [];
  const seen = new Set();

  function addFile(abs) {
    const ext = extname(abs).toLowerCase();
    if ((ext === '.pdf' || ext === '.xml') && !seen.has(abs)) {
      seen.add(abs);
      found.push(abs);
    }
  }

  function walkDir(dirAbs) {
    for (const ent of readdirSync(dirAbs, { withFileTypes: true })) {
      if (ent.name.startsWith('.') || ent.name === 'node_modules' || ent.name === 'kosit-reports') continue;
      const child = join(dirAbs, ent.name);
      if (ent.isDirectory()) walkDir(child);
      else if (ent.isFile()) addFile(child);
    }
  }

  for (const tok of tokens) {
    if (tok.includes('*') || tok.includes('?')) {
      const dirPart = tok.includes('/') || tok.includes('\\') ? dirname(tok) : '.';
      const basePat = basename(tok);
      const dirAbs = resolve(cwd, dirPart);
      if (existsSync(dirAbs) && statSync(dirAbs).isDirectory()) {
        const re = wildcardToRegex(basePat);
        for (const ent of readdirSync(dirAbs, { withFileTypes: true })) {
          if (ent.isFile() && re.test(ent.name)) addFile(join(dirAbs, ent.name));
        }
      }
      continue;
    }
    const abs = resolve(cwd, tok);
    if (!existsSync(abs)) {
      throw new Error(`Input path not found: ${tok}`);
    }
    const st = statSync(abs);
    if (st.isDirectory()) walkDir(abs);
    else if (st.isFile()) addFile(abs);
  }

  return found;
}

function writeOutput(key, value) {
  const outPath = process.env.GITHUB_OUTPUT;
  if (!outPath) return;
  const str = String(value ?? '');
  if (str.includes('\n')) {
    const delim = 'FK_EOF_' + Math.random().toString(36).slice(2, 10);
    appendFileSync(outPath, `${key}<<${delim}\n${str}\n${delim}\n`, 'utf8');
  } else {
    appendFileSync(outPath, `${key}=${str}\n`, 'utf8');
  }
}

async function run() {
  const cwd = process.env.GITHUB_WORKSPACE ? resolve(process.env.GITHUB_WORKSPACE) : process.cwd();
  const rawFiles = process.env.INPUT_FILES || process.argv.slice(2).join('\n');
  const failOnError = String(process.env['INPUT_FAIL-ON-ERROR'] ?? process.env.INPUT_FAIL_ON_ERROR ?? 'true').toLowerCase() !== 'false';

  if (!rawFiles || !rawFiles.trim()) {
    console.log('::error title=Missing files input::Provide at least one .pdf or .xml path in with.files');
    process.exit(1);
  }

  const files = collectInvoiceFiles(rawFiles, cwd);
  if (files.length === 0) {
    console.log(`::error title=No invoice files matched::No .pdf or .xml files found for input: ${escapeCmdVal(rawFiles)}`);
    process.exit(1);
  }

  let passed = 0;
  let failed = 0;
  const results = [];
  const tableRows = [];

  for (const abs of files) {
    const rel = relative(cwd, abs).replace(/\\/g, '/') || basename(abs);
    const t0 = performance.now();
    const bytes = new Uint8Array(readFileSync(abs));
    const rep = await inspectErechnungDocument(bytes, basename(abs));
    const elapsedMs = Number((performance.now() - t0).toFixed(1));

    if (rep.valid) {
      passed += 1;
      console.log(`[PASS] ${rel} (${rep.format} · ${rep.passedCount}/${rep.passedCount} rules · ${elapsedMs}ms)`);
    } else {
      failed += 1;
      console.log(`[FAIL] ${rel} (${rep.format} · ${rep.failedCount} failed · ${elapsedMs}ms)`);
      for (const chk of rep.checks.filter((c) => !c.ok)) {
        console.log(`::error file=${escapeCmdProp(rel)},title=${escapeCmdProp(chk.code + ' · ' + chk.label)}::${escapeCmdVal(chk.detail)}`);
      }
    }

    const failedCodes = rep.checks.filter((c) => !c.ok).map((c) => c.code);
    results.push({
      file: rel,
      valid: rep.valid,
      format: rep.format,
      passedCount: rep.passedCount,
      failedCount: rep.failedCount,
      failedRules: failedCodes,
      elapsedMs,
    });
    tableRows.push(
      `| \`${rel}\` | ${rep.valid ? '✅ PASS' : '❌ REJECTED'} | ${rep.format} | ${rep.passedCount}/${rep.passedCount + rep.failedCount} | ${elapsedMs} ms | ${failedCodes.length ? failedCodes.join(', ') : '—'} |`
    );
  }

  writeOutput('total', files.length);
  writeOutput('passed', passed);
  writeOutput('failed', failed);
  writeOutput('results-json', JSON.stringify(results));

  if (process.env.GITHUB_STEP_SUMMARY) {
    const md = [
      `### FakturaKit German E-Rechnung Audit (${passed}/${files.length} Passed)`,
      '',
      '| File | Status | Detected Format | Rules | Time | Failed Rules |',
      '| :--- | :---: | :--- | :---: | ---: | :--- |',
      ...tableRows,
      '',
      '> Powered by [FakturaKit](https://fakturakit.com/?ref=gh_action_summary) · [1-Click Live Stripe & DATEV Sandbox (No Email)](https://fakturakit.com/dashboard/?demo=1&ref=gh_action_sandbox) · [2.7 MB Air-Gapped Offline Reader](https://fakturakit.com/#desktop)',
      '',
    ].join('\n');
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, md, 'utf8');
  }

  if (failed > 0 && failOnError) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.log(`::error title=FakturaKit Action Error::${escapeCmdVal(err instanceof Error ? err.message : String(err))}`);
  process.exit(1);
});
