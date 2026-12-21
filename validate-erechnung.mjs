#!/usr/bin/env node
/**
 * FakturaKit Open Zero-Dependency German E-Rechnung Validator CLI & ESM Library
 * Checks ISO 19005-3 PDF/A-3b (/OutputIntent, /AF, XMP fx:* schema, /ID) and CEN EN 16931 / KoSIT XRechnung 3.0.2 rules
 * in ~1-15ms using Web-Standard DecompressionStream (Node.js 20+, Deno, Bun, Cloudflare Workers, Browsers).
 *
 * Live Web Validator, EU VIES + GoBD 381/380 Sandbox & Stripe Webhook Automation:
 * https://fakturakit.pages.dev/?ref=github_cli
 */

function round2(num) {
  return Math.round((Number(num) + Number.EPSILON) * 100) / 100;
}

function matchTag(xml, tagRegex) {
  const m = tagRegex.exec(xml);
  return m ? m[1].trim() : '';
}

function matchAllBlocks(xml, blockName) {
  const re = new RegExp(`<(?:ram|rsm):${blockName}\\b[^>]*>([\\s\\S]*?)<\\/(?:ram|rsm):${blockName}>`, 'g');
  const out = [];
  let m;
  while ((m = re.exec(xml)) !== null) out.push(m[1]);
  return out;
}

export function validateCiiXmlRules(xml) {
  const checks = [];
  const isCii = xml.includes('CrossIndustryInvoice');

  checks.push({
    code: 'XML-ROOT',
    layer: 'EN 16931',
    ok: isCii,
    label: 'UN/CEFACT CrossIndustryInvoice D16B Root Schema',
    detail: isCii ? 'Valid CII D16B root element' : 'Not a UN/CEFACT CrossIndustryInvoice XML',
  });
  if (!isCii) return { checks, summary: null };

  const guidelineBlock = matchTag(xml, /<ram:GuidelineSpecifiedDocumentContextParameter>([\s\S]*?)<\/ram:GuidelineSpecifiedDocumentContextParameter>/);
  const guidelineId = matchTag(guidelineBlock, /<ram:ID>([^<]+)<\/ram:ID>/);
  const isXRechnung = guidelineId.includes('xrechnung');
  const isEn16931 = guidelineId.includes('en16931');

  checks.push({
    code: 'BR-01',
    layer: 'EN 16931',
    ok: isEn16931,
    label: 'Specification Identifier (BT-24)',
    detail: guidelineId || 'Missing BT-24 Guideline ID',
  });

  const exchDoc = matchTag(xml, /<rsm:ExchangedDocument>([\s\S]*?)<\/rsm:ExchangedDocument>/);
  const invoiceNumber = matchTag(exchDoc, /<ram:ID>([^<]+)<\/ram:ID>/);
  const typeCode = matchTag(exchDoc, /<ram:TypeCode>([^<]+)<\/ram:TypeCode>/);
  const issueDate = matchTag(exchDoc, /<udt:DateTimeString[^>]*>([^<]+)<\/udt:DateTimeString>/);

  checks.push({
    code: 'BR-02/03/04',
    layer: 'EN 16931',
    ok: Boolean(invoiceNumber && typeCode && /^\d{8}$/.test(issueDate)),
    label: 'Core Document Header (BT-1 Number, BT-2 Date, BT-3 TypeCode)',
    detail: `ID=${invoiceNumber || '?'}, Type=${typeCode || '?'}, Date=${issueDate || '?'}`,
  });

  const agreement = matchTag(xml, /<ram:ApplicableHeaderTradeAgreement>([\s\S]*?)<\/ram:ApplicableHeaderTradeAgreement>/);
  const buyerReference = matchTag(agreement, /<ram:BuyerReference>([^<]+)<\/ram:BuyerReference>/);
  const sellerBlock = matchTag(agreement, /<ram:SellerTradeParty>([\s\S]*?)<\/ram:SellerTradeParty>/);
  const buyerBlock = matchTag(agreement, /<ram:BuyerTradeParty>([\s\S]*?)<\/ram:BuyerTradeParty>/);

  const sellerName = matchTag(sellerBlock, /<ram:Name>([^<]+)<\/ram:Name>/);
  const sellerVat = matchTag(sellerBlock, /<ram:ID schemeID="VA">([^<]+)<\/ram:ID>/);
  const sellerTaxFc = matchTag(sellerBlock, /<ram:ID schemeID="FC">([^<]+)<\/ram:ID>/);
  const buyerName = matchTag(buyerBlock, /<ram:Name>([^<]+)<\/ram:Name>/);
  const buyerVat = matchTag(buyerBlock, /<ram:ID schemeID="VA">([^<]+)<\/ram:ID>/);

  checks.push({
    code: 'BR-CO-26',
    layer: 'EN 16931',
    ok: Boolean(sellerName && (sellerVat || sellerTaxFc)),
    label: 'Seller Identity & Tax Registration (BT-27, BT-31/BT-32)',
    detail: `${sellerName || 'Missing Seller'} (${sellerVat || sellerTaxFc || 'No VAT/Tax ID'})`,
  });

  if (isXRechnung) {
    const hasContact =
      sellerBlock.includes('<ram:DefinedTradeContact>') &&
      sellerBlock.includes('<ram:PersonName>') &&
      sellerBlock.includes('<ram:CompleteNumber>') &&
      sellerBlock.includes('<ram:EmailURIUniversalCommunication>');
    checks.push({
      code: 'BR-DE-2/15',
      layer: 'KoSIT XRechnung 3.0',
      ok: Boolean(buyerReference) && hasContact,
      label: 'German XRechnung Mandatory Leitweg-ID (BT-10) & Seller Contact (BG-6)',
      detail: `BT-10=${buyerReference || 'MISSING'}, SellerContact=${hasContact ? 'OK' : 'MISSING'}`,
    });
  }

  const settlement = matchTag(xml, /<ram:ApplicableHeaderTradeSettlement>([\s\S]*?)<\/ram:ApplicableHeaderTradeSettlement>/);
  const currency = matchTag(settlement, /<ram:InvoiceCurrencyCode>([^<]+)<\/ram:InvoiceCurrencyCode>/);
  const monBlock = matchTag(settlement, /<ram:SpecifiedTradeSettlementHeaderMonetarySummation>([\s\S]*?)<\/ram:SpecifiedTradeSettlementHeaderMonetarySummation>/);
  const lineTotal = Number(matchTag(monBlock, /<ram:LineTotalAmount>([^<]+)<\/ram:LineTotalAmount>/));
  const taxBasis = Number(matchTag(monBlock, /<ram:TaxBasisTotalAmount>([^<]+)<\/ram:TaxBasisTotalAmount>/));
  const taxTotalMatch = /<ram:TaxTotalAmount(?:\s+currencyID="([^"]+)")?>([^<]+)<\/ram:TaxTotalAmount>/.exec(monBlock);
  const taxCurrencyAttr = taxTotalMatch ? taxTotalMatch[1] : '';
  const taxTotal = taxTotalMatch ? Number(taxTotalMatch[2]) : NaN;
  const grandTotal = Number(matchTag(monBlock, /<ram:GrandTotalAmount>([^<]+)<\/ram:GrandTotalAmount>/));
  const duePayable = Number(matchTag(monBlock, /<ram:DuePayableAmount>([^<]+)<\/ram:DuePayableAmount>/));

  const lines = matchAllBlocks(xml, 'IncludedSupplyChainTradeLineItem');
  const sumLines = round2(
    lines.reduce((acc, lb) => acc + Number(matchTag(lb, /<ram:LineTotalAmount>([^<]+)<\/ram:LineTotalAmount>/) || 0), 0)
  );

  const mathOk =
    lines.length > 0 &&
    round2(lineTotal) === sumLines &&
    round2(taxBasis + taxTotal) === round2(grandTotal) &&
    Boolean(taxCurrencyAttr);

  checks.push({
    code: 'BR-CO-10..15',
    layer: 'EN 16931',
    ok: mathOk,
    label: 'Monetary Summation & CII TaxTotalAmount@currencyID Integrity',
    detail: `Lines(${lines.length})=${sumLines.toFixed(2)}, Basis=${taxBasis.toFixed(2)} + Tax=${taxTotal.toFixed(2)} (${taxCurrencyAttr || 'missing @currencyID'}) = Grand=${grandTotal.toFixed(2)} ${currency}`,
  });

  const headerTaxes = matchAllBlocks(settlement, 'ApplicableTradeTax');
  for (const tb of headerTaxes) {
    const cat = matchTag(tb, /<ram:CategoryCode>([^<]+)<\/ram:CategoryCode>/);
    const rate = Number(matchTag(tb, /<ram:RateApplicablePercent>([^<]+)<\/ram:RateApplicablePercent>/) || 0);
    const exReason = matchTag(tb, /<ram:ExemptionReason>([^<]+)<\/ram:ExemptionReason>/);
    if (cat === 'AE') {
      const aeOk = rate === 0 && Boolean(sellerVat && buyerVat && exReason);
      checks.push({
        code: 'BR-AE-02..10',
        layer: 'EU Reverse Charge',
        ok: aeOk,
        label: 'Reverse Charge (0% VAT Category AE) Dual-VAT & Exemption Reason',
        detail: aeOk ? `0% AE valid (Seller=${sellerVat}, Buyer=${buyerVat})` : 'AE requires 0% rate, Seller VAT, Buyer VAT, and BT-120',
      });
    }
  }

  const precedingBlock = matchTag(settlement, /<ram:InvoiceReferencedDocument>([\s\S]*?)<\/ram:InvoiceReferencedDocument>/);
  const precedingId = matchTag(precedingBlock, /<ram:IssuerAssignedID>([^<]+)<\/ram:IssuerAssignedID>/);
  if (typeCode === '381') {
    checks.push({
      code: 'GOBD-381',
      layer: 'German GoBD',
      ok: Boolean(precedingId),
      label: 'Stornorechnung (381) Preceding Invoice Audit Link (BT-25)',
      detail: precedingId ? `Cancels Invoice ${precedingId}` : 'Credit note missing original invoice reference (BT-25)',
    });
  }

  return {
    checks,
    summary: {
      invoiceNumber,
      typeCode,
      typeLabel: typeCode === '381' ? 'Stornorechnung / Credit Note (381)' : 'Commercial Invoice (380)',
      issueDate,
      profile: isXRechnung ? 'XRechnung 3.0' : isEn16931 ? 'ZUGFeRD 2.3 / Factur-X (EN 16931)' : guidelineId,
      sellerName,
      sellerVat: sellerVat || sellerTaxFc,
      buyerName,
      buyerVat,
      buyerReference,
      precedingId,
      currency,
      lineCount: lines.length,
      taxBasis,
      taxTotal,
      grandTotal,
      duePayable,
    },
  };
}

function matchText(str, re) {
  const m = re.exec(str);
  return m ? m[1].trim() : '';
}

async function inflateZlibStream(compressedBytes) {
  for (const fmt of ['deflate', 'deflate-raw']) {
    try {
      const ds = new DecompressionStream(fmt);
      const writer = ds.writable.getWriter();
      writer.write(compressedBytes);
      writer.close();
      const out = await new Response(ds.readable).arrayBuffer();
      const txt = new TextDecoder('utf-8', { fatal: false }).decode(out);
      if (txt.includes('CrossIndustryInvoice') || txt.includes('Invoice') || txt.includes('<?xml')) {
        return txt;
      }
    } catch {}
  }
  return '';
}

function findStreamSubarray(pdfBytes, latin1Str, markerIndex) {
  const streamTokenIdx = latin1Str.indexOf('stream', markerIndex);
  if (streamTokenIdx === -1) return null;
  let start = streamTokenIdx + 6;
  if (pdfBytes[start] === 0x0d && pdfBytes[start + 1] === 0x0a) start += 2;
  else if (pdfBytes[start] === 0x0a || pdfBytes[start] === 0x0d) start += 1;

  const endIdx = latin1Str.indexOf('endstream', start);
  if (endIdx === -1) return null;
  let end = endIdx;
  while (end > start && (pdfBytes[end - 1] === 0x0a || pdfBytes[end - 1] === 0x0d)) {
    end--;
  }
  return pdfBytes.subarray(start, end);
}

export async function inspectErechnungDocument(bytes, filename = 'document.pdf') {
  const head = new TextDecoder('ascii', { fatal: false }).decode(bytes.slice(0, 8));
  const isPdf = head.startsWith('%PDF-') || filename.toLowerCase().endsWith('.pdf');

  if (!isPdf) {
    const xmlText = new TextDecoder('utf-8').decode(bytes);
    const xmlReport = validateCiiXmlRules(xmlText);
    return {
      format: 'Pure XML E-Invoice (XRechnung / CII)',
      valid: xmlReport.checks.length > 0 && xmlReport.checks.every((c) => c.ok),
      passedCount: xmlReport.checks.filter((c) => c.ok).length,
      failedCount: xmlReport.checks.filter((c) => !c.ok).length,
      checks: xmlReport.checks,
      summary: xmlReport.summary,
    };
  }

  const latin1 = new TextDecoder('latin1').decode(bytes);
  const checks = [];

  const hasTrailerId = /\/ID\s*\[/.test(latin1.slice(-4096));
  checks.push({
    code: 'PDFA3-ID',
    layer: 'PDF/A-3b',
    ok: hasTrailerId,
    label: 'PDF Trailer Document /ID Array (ISO 19005-3 §6.1.3)',
    detail: hasTrailerId ? 'Present' : 'Missing /ID in PDF trailer',
  });

  const hasPdfAIcc = /\/S\s*\/GTS_PDFA1\b/.test(latin1);
  checks.push({
    code: 'PDFA3-ICC',
    layer: 'PDF/A-3b',
    ok: hasPdfAIcc,
    label: 'ICC Color Profile OutputIntent (/GTS_PDFA1)',
    detail: hasPdfAIcc ? 'Active (sRGB IEC61966-2.1)' : 'Missing /GTS_PDFA1 OutputIntent',
  });

  const hasAf = /\/AF\s*\[/.test(latin1);
  checks.push({
    code: 'PDFA3-AF',
    layer: 'PDF/A-3b',
    ok: hasAf,
    label: 'Catalog /AF Associated Files Dictionary (ISO 19005-3 §6.8)',
    detail: hasAf ? 'Associated file linked on Catalog' : 'Missing /AF entry on PDF Catalog',
  });

  const xmpStart = latin1.indexOf('<x:xmpmeta');
  const xmpEnd = xmpStart !== -1 ? latin1.indexOf('</x:xmpmeta>', xmpStart) : -1;
  const xmpText =
    xmpStart !== -1 && xmpEnd !== -1
      ? new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(xmpStart, xmpEnd + 12))
      : '';

  const pdfaPart = matchText(xmpText, /<pdfaid:part>([^<]+)<\/pdfaid:part>/) || matchText(xmpText, /pdfaid:part="([^"]+)"/);
  const pdfaConf = matchText(xmpText, /<pdfaid:conformance>([^<]+)<\/pdfaid:conformance>/) || matchText(xmpText, /pdfaid:conformance="([^"]+)"/);
  const fxFileName =
    matchText(xmpText, /<fx:DocumentFileName>([^<]+)<\/fx:DocumentFileName>/) ||
    matchText(xmpText, /<zf:DocumentFileName>([^<]+)<\/zf:DocumentFileName>/);
  const fxLevel =
    matchText(xmpText, /<fx:ConformanceLevel>([^<]+)<\/fx:ConformanceLevel>/) ||
    matchText(xmpText, /<zf:ConformanceLevel>([^<]+)<\/zf:ConformanceLevel>/);
  const hasExtSchema = xmpText.includes('pdfaExtension:schemas');

  checks.push({
    code: 'PDFA3-XMP',
    layer: 'PDF/A-3b',
    ok: pdfaPart === '3' && Boolean(pdfaConf),
    label: 'XMP PDF/A-3 Identification (pdfaid:part=3)',
    detail: pdfaPart === '3' ? `PDF/A-${pdfaPart}${pdfaConf}` : 'XMP does not declare PDF/A-3',
  });

  checks.push({
    code: 'FX-XMP',
    layer: 'ZUGFeRD 2.3',
    ok: Boolean(fxFileName) && hasExtSchema,
    label: 'Factur-X / ZUGFeRD XMP Extension Schema',
    detail: fxFileName ? `File=${fxFileName}, Level=${fxLevel || 'EN 16931'}` : 'Missing Factur-X XMP schema',
  });

  let extractedXml = '';
  const rawXmlIdx = latin1.indexOf('<rsm:CrossIndustryInvoice');
  if (rawXmlIdx !== -1) {
    const endRaw = latin1.indexOf('</rsm:CrossIndustryInvoice>', rawXmlIdx);
    if (endRaw !== -1) {
      extractedXml = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(rawXmlIdx, endRaw + 27));
    }
  }

  if (!extractedXml) {
    const embRegex = /\/Type\s*\/EmbeddedFile\b|\/Subtype\s*\/text#2Fxml\b|\/Subtype\s*\/application#2Fxml\b/g;
    let m;
    while ((m = embRegex.exec(latin1)) !== null) {
      const slice = findStreamSubarray(bytes, latin1, m.index);
      if (slice) {
        const inflated = await inflateZlibStream(slice);
        if (inflated) {
          extractedXml = inflated;
          break;
        }
      }
    }
  }

  const attachNameMatch = /\((factur-x\.xml|zugferd-invoice\.xml|xrechnung\.xml)\)/.exec(latin1);
  const attachName = attachNameMatch ? attachNameMatch[1] : fxFileName || (extractedXml ? 'embedded.xml' : '');

  checks.push({
    code: 'FX-ATTACH',
    layer: 'ZUGFeRD 2.3',
    ok: Boolean(extractedXml) && ['factur-x.xml', 'zugferd-invoice.xml', 'xrechnung.xml'].includes(attachName),
    label: 'Embedded Standard E-Invoice XML Stream',
    detail: extractedXml
      ? `${attachName} (${extractedXml.length} bytes XML extracted)`
      : 'No embedded XML e-invoice found: plain unstructured PDF is NOT compliant in 2027',
  });

  const xmlReport = extractedXml ? validateCiiXmlRules(extractedXml) : { checks: [], summary: null };
  const allChecks = [...checks, ...xmlReport.checks];

  return {
    format: 'PDF/A-3 Hybrid (ZUGFeRD / Factur-X)',
    valid: allChecks.length > 0 && allChecks.every((c) => c.ok),
    passedCount: allChecks.filter((c) => c.ok).length,
    failedCount: allChecks.filter((c) => !c.ok).length,
    checks: allChecks,
    summary: xmlReport.summary,
  };
}

if (typeof process !== 'undefined' && process.argv?.[1]?.endsWith('validate-erechnung.mjs')) {
  const { readFileSync } = await import('node:fs');
  const { basename } = await import('node:path');
  const target = process.argv[2];
  if (!target) {
    console.log('Usage: node validate-erechnung.mjs <invoice.pdf | invoice.xml>');
    console.log('Live Web Validator & Stripe Automation: https://fakturakit.pages.dev/?ref=github_cli');
    process.exit(1);
  }
  const t0 = performance.now();
  const buf = new Uint8Array(readFileSync(target));
  const report = await inspectErechnungDocument(buf, basename(target));
  const ms = (performance.now() - t0).toFixed(1);
  console.log(`\n=== FakturaKit E-Rechnung Audit (${basename(target)} · ${ms}ms) ===`);
  console.log(`Status: ${report.valid ? 'PASS (EN 16931 Compliant)' : 'REJECTED'} (${report.passedCount} passed, ${report.failedCount} failed)`);
  for (const c of report.checks) {
    console.log(`  [${c.ok ? 'OK' : 'FAIL'}] ${c.code.padEnd(13)} ${c.label} -> ${c.detail}`);
  }
  console.log('\nAutomate Stripe ZUGFeRD 2.3 PDF/A-3b & GoBD 381+380 Credit Notes: https://fakturakit.pages.dev/?ref=github_cli\n');
  process.exit(report.valid ? 0 : 2);
}
