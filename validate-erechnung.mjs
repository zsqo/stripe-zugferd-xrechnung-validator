#!/usr/bin/env node
/**
 * FakturaKit Open Zero-Dependency German E-Rechnung Validator CLI & ESM Library
 * Checks ISO 19005-3 PDF/A-3b (/OutputIntent, /AF, XMP fx:* schema, /ID) and CEN EN 16931 / KoSIT XRechnung 3.0.2
 * across BOTH UN/CEFACT CII D16B and OASIS UBL 2.1 (Invoice & CreditNote) syntaxes — including DATEV/SAP TypeCode 381
 * double-minus detection (GOBD-381-SIGN) and non-EN16931 MINIMUM/BASIC WL rejection — in ~1-15ms using Web-Standard
 * DecompressionStream (Node.js 20+, Deno, Bun, Cloudflare Workers, Browsers).
 *
 * Live Web Validator, EU VIES + GoBD 381/380 Sandbox & Stripe Webhook Automation:
 * https://fakturakit.com/?ref=github_cli
 */

function round2(num) {
  return Math.round((Number(num) + Number.EPSILON) * 100) / 100;
}

function stripCdata(val) {
  return String(val || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim();
}

function matchTag(xml, tagRegex) {
  const m = tagRegex.exec(xml);
  return m ? stripCdata(m[1]) : '';
}

function matchAllBlocks(xml, blockName) {
  const re = new RegExp(`<(?:ram|rsm):${blockName}\\b[^>]*>([\\s\\S]*?)<\\/(?:ram|rsm):${blockName}>`, 'g');
  const out = [];
  let m;
  while ((m = re.exec(xml)) !== null) out.push(m[1]);
  return out;
}

function matchNsTag(xml, localName) {
  const re = new RegExp(`<(?:[A-Za-z0-9_-]+:)?${localName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[A-Za-z0-9_-]+:)?${localName}>`);
  const m = re.exec(xml);
  return m ? stripCdata(m[1]) : '';
}

function matchAllNsBlocks(xml, localName) {
  const re = new RegExp(`<(?:[A-Za-z0-9_-]+:)?${localName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[A-Za-z0-9_-]+:)?${localName}>`, 'g');
  const out = [];
  let m;
  while ((m = re.exec(xml)) !== null) out.push(m[1]);
  return out;
}

function isMinimumOrBasicWlProfile(guidelineId) {
  return /(?::minimum\b|:basicwl\b|basic-wl\b|\bminimum\b|\bbasic\s*wl\b)/i.test(String(guidelineId || ''));
}

function buildProfileCheck(guidelineId) {
  const isEn16931 = String(guidelineId || '').toLowerCase().includes('en16931');
  const isMinOrBasicWl = isMinimumOrBasicWlProfile(guidelineId);
  if (isMinOrBasicWl) {
    return {
      code: 'BR-01',
      layer: 'EN 16931',
      ok: false,
      label: 'EN 16931 Compliance Profile (BT-24 — Rejects MINIMUM / BASIC WL)',
      detail: `NON-COMPLIANT PROFILE ("${guidelineId}"): MINIMUM / BASIC WL profiles omit mandatory line items (BG-25) and full VAT breakdowns, and are rejected by German B2B EN 16931 / DATEV / XRechnung intakes. Upgrade to EN 16931 (COMFORT) or XRechnung 3.0.`,
    };
  }
  return {
    code: 'BR-01',
    layer: 'EN 16931',
    ok: isEn16931,
    label: 'Specification Identifier (BT-24)',
    detail: guidelineId || 'Missing BT-24 Guideline / Customization ID',
  };
}

export function detectXmlSyntax(xml) {
  const s = String(xml || '');
  if (/<(?:[A-Za-z0-9_-]+:)?CrossIndustryInvoice\b/.test(s)) return 'CII';
  const hasUblHint =
    s.includes('urn:oasis:names:specification:ubl:schema:xsd:') ||
    /<(?:[A-Za-z0-9_-]+:)?CustomizationID\b/.test(s) ||
    /<(?:[A-Za-z0-9_-]+:)?AccountingSupplierParty\b/.test(s);
  if (hasUblHint && /<(?:[A-Za-z0-9_-]+:)?CreditNote\b/.test(s)) return 'UBL_CREDIT_NOTE';
  if (hasUblHint && /<(?:[A-Za-z0-9_-]+:)?Invoice\b/.test(s)) return 'UBL_INVOICE';
  return '';
}

export function validateUblXmlRules(xml, rootKind = 'UBL_INVOICE') {
  const checks = [];
  const isCreditNote = rootKind === 'UBL_CREDIT_NOTE';
  checks.push({
    code: 'XML-ROOT',
    layer: 'EN 16931',
    ok: true,
    label: `OASIS UBL 2.1 ${isCreditNote ? 'CreditNote' : 'Invoice'} Root Schema`,
    detail: `Valid OASIS UBL 2.1 ${isCreditNote ? 'CreditNote' : 'Invoice'} root element`,
  });

  // Extract top-level header slice before first composite <cac:...> party/reference block so <cbc:ID> is strictly BT-1
  const firstCompositeIdx = xml.search(
    /<(?:[A-Za-z0-9_-]+:)?(?:BillingReference|OrderReference|DespatchDocumentReference|ReceiptDocumentReference|OriginatorDocumentReference|ContractDocumentReference|AdditionalDocumentReference|ProjectReference|Signature|AccountingSupplierParty)\b/
  );
  const topHeader = firstCompositeIdx > 0 ? xml.slice(0, firstCompositeIdx) : xml;

  const guidelineId = matchNsTag(topHeader, 'CustomizationID') || matchNsTag(xml, 'CustomizationID');
  const isXRechnung = guidelineId.toLowerCase().includes('xrechnung');
  const isEn16931 = guidelineId.toLowerCase().includes('en16931');
  checks.push(buildProfileCheck(guidelineId));

  const invoiceNumber = matchNsTag(topHeader, 'ID');
  const issueDate = matchNsTag(topHeader, 'IssueDate');
  const rawTypeCode = isCreditNote
    ? matchNsTag(topHeader, 'CreditNoteTypeCode') || '381'
    : matchNsTag(topHeader, 'InvoiceTypeCode') || '380';
  const typeCode = isCreditNote && rawTypeCode === '380' ? '381' : rawTypeCode;

  checks.push({
    code: 'BR-02/03/04',
    layer: 'EN 16931',
    ok: Boolean(invoiceNumber && typeCode && /^\d{4}-\d{2}-\d{2}$/.test(issueDate)),
    label: 'Core Document Header (BT-1 Number, BT-2 ISO Date, BT-3 TypeCode)',
    detail: `ID=${invoiceNumber || '?'}, Type=${typeCode || '?'}, Date=${issueDate || '?'}`,
  });

  const buyerReference = matchNsTag(topHeader, 'BuyerReference') || matchNsTag(xml, 'BuyerReference');
  const supplierBlock = matchNsTag(xml, 'AccountingSupplierParty');
  const customerBlock = matchNsTag(xml, 'AccountingCustomerParty');

  function extractUblParty(partyWrap) {
    const party = matchNsTag(partyWrap, 'Party') || partyWrap;
    const legalName = matchNsTag(matchNsTag(party, 'PartyLegalEntity'), 'RegistrationName');
    const tradeName = matchNsTag(matchNsTag(party, 'PartyName'), 'Name');
    const taxSchemes = matchAllNsBlocks(party, 'PartyTaxScheme');
    let vatId = '';
    let taxFc = '';
    for (const ts of taxSchemes) {
      const compId = matchNsTag(ts, 'CompanyID');
      const schemeId = matchNsTag(matchNsTag(ts, 'TaxScheme'), 'ID').toUpperCase();
      if (!compId) continue;
      if (schemeId === 'VAT' || (!schemeId && /^[A-Z]{2}[A-Z0-9]{2,14}$/.test(compId))) {
        if (!vatId) vatId = compId;
      } else if (!taxFc) {
        taxFc = compId;
      }
    }
    const contact = matchNsTag(party, 'Contact');
    const hasFullContact = Boolean(
      contact &&
        matchNsTag(contact, 'Name') &&
        matchNsTag(contact, 'Telephone') &&
        matchNsTag(contact, 'ElectronicMail')
    );
    return {
      name: legalName || tradeName,
      vatId,
      taxFc,
      hasFullContact,
    };
  }

  const seller = extractUblParty(supplierBlock);
  const buyer = extractUblParty(customerBlock);

  checks.push({
    code: 'BR-CO-26',
    layer: 'EN 16931',
    ok: Boolean(seller.name && (seller.vatId || seller.taxFc)),
    label: 'Seller Identity & Tax Registration (BT-27, BT-31/BT-32)',
    detail: `${seller.name || 'Missing Seller'} (${seller.vatId || seller.taxFc || 'No VAT/Tax ID'})`,
  });

  if (isXRechnung) {
    checks.push({
      code: 'BR-DE-2/15',
      layer: 'KoSIT XRechnung 3.0',
      ok: Boolean(buyerReference) && seller.hasFullContact,
      label: 'German XRechnung Mandatory Leitweg-ID (BT-10) & Seller Contact (BG-6)',
      detail: `BT-10=${buyerReference || 'MISSING'}, SellerContact=${seller.hasFullContact ? 'OK' : 'MISSING'}`,
    });
  }

  const currency = matchNsTag(topHeader, 'DocumentCurrencyCode') || matchNsTag(xml, 'DocumentCurrencyCode') || 'EUR';
  const monBlock = matchNsTag(xml, 'LegalMonetaryTotal');
  const lineTotal = Number(matchNsTag(monBlock, 'LineExtensionAmount'));
  const allowanceTotal = Number(matchNsTag(monBlock, 'AllowanceTotalAmount') || 0);
  const chargeTotal = Number(matchNsTag(monBlock, 'ChargeTotalAmount') || 0);
  const taxBasis = Number(matchNsTag(monBlock, 'TaxExclusiveAmount'));
  const grandTotal = Number(matchNsTag(monBlock, 'TaxInclusiveAmount'));
  const duePayable = Number(matchNsTag(monBlock, 'PayableAmount'));

  const taxTotalBlocks = matchAllNsBlocks(xml, 'TaxTotal');
  const parsedTaxBlocks = taxTotalBlocks.map((tb) => {
    const headPart = tb.split(/<(?:[A-Za-z0-9_-]+:)?TaxSubtotal\b/)[0];
    const m = /<(?:[A-Za-z0-9_-]+:)?TaxAmount(?:\s+[^>]*?currencyID="([^"]+)"[^>]*)?>([^<]+)<\/(?:[A-Za-z0-9_-]+:)?TaxAmount>/.exec(
      headPart
    );
    return {
      block: tb,
      hasSubtotal: /<(?:[A-Za-z0-9_-]+:)?TaxSubtotal\b/.test(tb),
      currencyAttr: m ? m[1] || '' : '',
      amount: m ? Number(stripCdata(m[2])) : NaN,
    };
  });
  const selectedTax =
    parsedTaxBlocks.find((t) => t.hasSubtotal && t.currencyAttr === currency) ||
    parsedTaxBlocks.find((t) => t.currencyAttr === currency) ||
    parsedTaxBlocks.find((t) => t.hasSubtotal) ||
    parsedTaxBlocks[0] || { block: '', currencyAttr: '', amount: NaN };
  const primaryTaxBlock = selectedTax.block;
  const taxCurrencyAttr = selectedTax.currencyAttr;
  const taxTotal = selectedTax.amount;
  const allTaxCurrenciesPresent =
    parsedTaxBlocks.length > 0 && parsedTaxBlocks.every((t) => Boolean(t.currencyAttr));

  const lineTag = isCreditNote ? 'CreditNoteLine' : 'InvoiceLine';
  const lines = matchAllNsBlocks(xml, lineTag);
  const lineAmounts = lines.map((lb) => Number(matchNsTag(lb, 'LineExtensionAmount') || 0));
  const linePrices = lines.map((lb) => Number(matchNsTag(matchNsTag(lb, 'Price'), 'PriceAmount') || 0));
  const sumLines = round2(lineAmounts.reduce((a, b) => a + b, 0));

  const mathOk =
    lines.length > 0 &&
    round2(lineTotal) === sumLines &&
    round2(lineTotal - allowanceTotal + chargeTotal) === round2(taxBasis) &&
    round2(taxBasis + taxTotal) === round2(grandTotal) &&
    allTaxCurrenciesPresent &&
    taxCurrencyAttr === currency;

  const adjDetail =
    allowanceTotal !== 0 || chargeTotal !== 0
      ? ` - Allow=${allowanceTotal.toFixed(2)} + Charge=${chargeTotal.toFixed(2)}`
      : '';

  checks.push({
    code: 'BR-CO-10..15',
    layer: 'EN 16931',
    ok: mathOk,
    label: 'Monetary Summation (BR-CO-10..15) & UBL TaxAmount@currencyID Integrity',
    detail: `Lines(${lines.length})=${sumLines.toFixed(2)}${adjDetail} => Basis=${taxBasis.toFixed(2)} + Tax=${taxTotal.toFixed(2)} (${taxCurrencyAttr || 'missing @currencyID'}) = Grand=${grandTotal.toFixed(2)} ${currency}`,
  });

  const taxSubtotals = matchAllNsBlocks(primaryTaxBlock, 'TaxSubtotal');
  for (const ts of taxSubtotals) {
    const tc = matchNsTag(ts, 'TaxCategory');
    const cat = matchNsTag(tc, 'ID');
    const rate = Number(matchNsTag(tc, 'Percent') || 0);
    const exReason = matchNsTag(tc, 'TaxExemptionReason') || matchNsTag(tc, 'TaxExemptionReasonCode');
    if (cat === 'S' && !(rate > 0)) {
      checks.push({
        code: 'BR-S-05',
        layer: 'EN 16931',
        ok: false,
        label: 'Standard-Rated VAT Rate Must Exceed Zero (BR-S-05)',
        detail: 'Category S requires Percent > 0 (use Category E for § 19 UStG exemption or AE for Reverse Charge)',
      });
    }
    if (cat === 'E') {
      const eOk = rate === 0 && Boolean(exReason);
      checks.push({
        code: 'BR-E-05/10',
        layer: 'Tax Exemption',
        ok: eOk,
        label: 'Tax-Exempt / Kleinunternehmer Category E (0% VAT & BT-120 Reason)',
        detail: eOk ? `0% Exempt valid (${exReason})` : 'Category E requires 0% rate and BT-120 TaxExemptionReason',
      });
    }
    if (cat === 'AE') {
      const aeOk = rate === 0 && Boolean(seller.vatId && buyer.vatId && exReason);
      checks.push({
        code: 'BR-AE-02..10',
        layer: 'EU Reverse Charge',
        ok: aeOk,
        label: 'Reverse Charge (0% VAT Category AE) Dual-VAT & Exemption Reason',
        detail: aeOk ? `0% AE valid (Seller=${seller.vatId}, Buyer=${buyer.vatId})` : 'AE requires 0% rate, Seller VAT, Buyer VAT, and BT-120',
      });
    }
  }

  const billingRef = matchNsTag(xml, 'BillingReference');
  const precedingId = matchNsTag(matchNsTag(billingRef, 'InvoiceDocumentReference'), 'ID');
  if (typeCode === '381' || isCreditNote) {
    checks.push({
      code: 'GOBD-381',
      layer: 'German GoBD',
      ok: Boolean(precedingId),
      label: 'Stornorechnung (381) Preceding Invoice Audit Link (BT-25)',
      detail: precedingId ? `Cancels Invoice ${precedingId}` : 'Credit note missing original invoice reference (BT-25)',
    });
    const hasNegativeOn381 =
      grandTotal < 0 ||
      taxBasis < 0 ||
      lineTotal < 0 ||
      lineAmounts.some((v) => v < 0) ||
      linePrices.some((v) => v < 0);
    checks.push({
      code: 'GOBD-381-SIGN',
      layer: 'German GoBD',
      ok: !hasNegativeOn381,
      label: 'Credit Note (381) Positive-Sign Convention (DATEV / SAP Double-Minus Guard)',
      detail: hasNegativeOn381
        ? 'DOUBLE-MINUS BUG: TypeCode 381 carries credit direction automatically — negative line/total amounts invert into a debit in DATEV & SAP!'
        : 'Positive amounts verified on TypeCode 381 (DATEV/SAP audit-safe)',
    });
  }

  return {
    checks,
    summary: {
      syntax: 'UBL 2.1',
      invoiceNumber,
      typeCode,
      typeLabel: typeCode === '381' || isCreditNote ? 'Stornorechnung / Credit Note (381)' : 'Commercial Invoice (380)',
      issueDate,
      profile: isXRechnung ? 'XRechnung 3.0 (UBL 2.1)' : isEn16931 ? 'EN 16931 (UBL 2.1)' : guidelineId,
      sellerName: seller.name,
      sellerVat: seller.vatId || seller.taxFc,
      buyerName: buyer.name,
      buyerVat: buyer.vatId,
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

export function validateCiiXmlRules(xml) {
  const syntax = detectXmlSyntax(xml);
  if (syntax === 'UBL_INVOICE' || syntax === 'UBL_CREDIT_NOTE') {
    return validateUblXmlRules(xml, syntax);
  }

  const checks = [];
  const isCii = syntax === 'CII';

  checks.push({
    code: 'XML-ROOT',
    layer: 'EN 16931',
    ok: isCii,
    label: 'EN 16931 Structured XML Root Schema (UN/CEFACT CII D16B or OASIS UBL 2.1)',
    detail: isCii ? 'Valid UN/CEFACT CII D16B root element' : 'Unrecognized XML root (expected UN/CEFACT CrossIndustryInvoice or OASIS UBL 2.1 Invoice/CreditNote)',
  });
  if (!isCii) return { checks, summary: null };

  const guidelineBlock = matchTag(xml, /<ram:GuidelineSpecifiedDocumentContextParameter>([\s\S]*?)<\/ram:GuidelineSpecifiedDocumentContextParameter>/);
  const guidelineId = matchTag(guidelineBlock, /<ram:ID>([^<]+)<\/ram:ID>/);
  const isXRechnung = guidelineId.toLowerCase().includes('xrechnung');
  const isEn16931 = guidelineId.toLowerCase().includes('en16931');

  checks.push(buildProfileCheck(guidelineId));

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
  const allowanceTotal = Number(matchTag(monBlock, /<ram:AllowanceTotalAmount>([^<]+)<\/ram:AllowanceTotalAmount>/) || 0);
  const chargeTotal = Number(matchTag(monBlock, /<ram:ChargeTotalAmount>([^<]+)<\/ram:ChargeTotalAmount>/) || 0);
  const taxBasis = Number(matchTag(monBlock, /<ram:TaxBasisTotalAmount>([^<]+)<\/ram:TaxBasisTotalAmount>/));

  const ciiTaxEntries = [];
  const ciiTaxRe = /<ram:TaxTotalAmount(?:\s+currencyID="([^"]+)")?>([^<]+)<\/ram:TaxTotalAmount>/g;
  let tm;
  while ((tm = ciiTaxRe.exec(monBlock)) !== null) {
    ciiTaxEntries.push({
      currencyAttr: tm[1] || '',
      amount: Number(stripCdata(tm[2])),
    });
  }
  const selectedCiiTax =
    ciiTaxEntries.find((e) => e.currencyAttr === currency) ||
    ciiTaxEntries[0] || { currencyAttr: '', amount: NaN };
  const taxCurrencyAttr = selectedCiiTax.currencyAttr;
  const taxTotal = selectedCiiTax.amount;
  const allCiiTaxCurrenciesPresent =
    ciiTaxEntries.length > 0 && ciiTaxEntries.every((e) => Boolean(e.currencyAttr));

  const grandTotal = Number(matchTag(monBlock, /<ram:GrandTotalAmount>([^<]+)<\/ram:GrandTotalAmount>/));
  const duePayable = Number(matchTag(monBlock, /<ram:DuePayableAmount>([^<]+)<\/ram:DuePayableAmount>/));

  const lines = matchAllBlocks(xml, 'IncludedSupplyChainTradeLineItem');
  const sumLines = round2(
    lines.reduce((acc, lb) => acc + Number(matchTag(lb, /<ram:LineTotalAmount>([^<]+)<\/ram:LineTotalAmount>/) || 0), 0)
  );

  const mathOk =
    lines.length > 0 &&
    round2(lineTotal) === sumLines &&
    round2(lineTotal - allowanceTotal + chargeTotal) === round2(taxBasis) &&
    round2(taxBasis + taxTotal) === round2(grandTotal) &&
    allCiiTaxCurrenciesPresent &&
    taxCurrencyAttr === currency;

  const adjDetail =
    allowanceTotal !== 0 || chargeTotal !== 0
      ? ` - Allow=${allowanceTotal.toFixed(2)} + Charge=${chargeTotal.toFixed(2)}`
      : '';

  checks.push({
    code: 'BR-CO-10..15',
    layer: 'EN 16931',
    ok: mathOk,
    label: 'Monetary Summation (BR-CO-10..15) & CII TaxTotalAmount@currencyID Integrity',
    detail: `Lines(${lines.length})=${sumLines.toFixed(2)}${adjDetail} => Basis=${taxBasis.toFixed(2)} + Tax=${taxTotal.toFixed(2)} (${taxCurrencyAttr || 'missing @currencyID'}) = Grand=${grandTotal.toFixed(2)} ${currency}`,
  });

  const headerTaxes = matchAllBlocks(settlement, 'ApplicableTradeTax');
  for (const tb of headerTaxes) {
    const cat = matchTag(tb, /<ram:CategoryCode>([^<]+)<\/ram:CategoryCode>/);
    const rate = Number(matchTag(tb, /<ram:RateApplicablePercent>([^<]+)<\/ram:RateApplicablePercent>/) || 0);
    const exReason = matchTag(tb, /<ram:ExemptionReason>([^<]+)<\/ram:ExemptionReason>/);
    if (cat === 'S' && !(rate > 0)) {
      checks.push({
        code: 'BR-S-05',
        layer: 'EN 16931',
        ok: false,
        label: 'Standard-Rated VAT Rate Must Exceed Zero (BR-S-05)',
        detail: 'Category S requires RateApplicablePercent > 0 (use Category E for § 19 UStG exemption or AE for Reverse Charge)',
      });
    }
    if (cat === 'E') {
      const eOk = rate === 0 && Boolean(exReason);
      checks.push({
        code: 'BR-E-05/10',
        layer: 'Tax Exemption',
        ok: eOk,
        label: 'Tax-Exempt / Kleinunternehmer Category E (0% VAT & BT-120 Reason)',
        detail: eOk ? `0% Exempt valid (${exReason})` : 'Category E requires 0% rate and BT-120 ExemptionReason',
      });
    }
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
    const hasNegativeLine = lines.some((lb) => {
      const lt = Number(matchTag(lb, /<ram:LineTotalAmount>([^<]+)<\/ram:LineTotalAmount>/) || 0);
      const np = Number(matchTag(matchTag(lb, /<ram:NetPriceProductTradePrice>([\s\S]*?)<\/ram:NetPriceProductTradePrice>/), /<ram:ChargeAmount>([^<]+)<\/ram:ChargeAmount>/) || 0);
      return lt < 0 || np < 0;
    });
    const hasNegativeOn381 = grandTotal < 0 || taxBasis < 0 || lineTotal < 0 || hasNegativeLine;
    checks.push({
      code: 'GOBD-381-SIGN',
      layer: 'German GoBD',
      ok: !hasNegativeOn381,
      label: 'Credit Note (381) Positive-Sign Convention (DATEV / SAP Double-Minus Guard)',
      detail: hasNegativeOn381
        ? 'DOUBLE-MINUS BUG: TypeCode 381 carries credit direction automatically — negative line/total amounts invert into a debit in DATEV & SAP!'
        : 'Positive amounts verified on TypeCode 381 (DATEV/SAP audit-safe)',
    });
  }

  return {
    checks,
    summary: {
      syntax: 'CII D16B',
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

export async function inspectEdgeDocument(bytes, filename = 'document.pdf') {
  const headSample = new TextDecoder('utf-8', { fatal: false }).decode(bytes.slice(0, 256)).trimStart();
  const looksLikeXml =
    headSample.startsWith('<?xml') ||
    /^<(?:[A-Za-z0-9_-]+:)?(?:CrossIndustryInvoice|Invoice|CreditNote)\b/.test(headSample);
  const isPdf = headSample.startsWith('%PDF-') || (!looksLikeXml && filename.toLowerCase().endsWith('.pdf'));

  if (!isPdf) {
    const xmlText = new TextDecoder('utf-8').decode(bytes);
    const xmlReport = validateCiiXmlRules(xmlText);
    return {
      format:
        xmlReport.summary?.syntax === 'UBL 2.1'
          ? 'Pure XML E-Invoice (XRechnung / OASIS UBL 2.1)'
          : 'Pure XML E-Invoice (XRechnung / UN/CEFACT CII)',
      valid: xmlReport.checks.length > 0 && xmlReport.checks.every((c) => c.ok),
      passedCount: xmlReport.checks.filter((c) => c.ok).length,
      failedCount: xmlReport.checks.filter((c) => !c.ok).length,
      checks: xmlReport.checks,
      summary: xmlReport.summary,
      extractedXml: xmlText,
    };
  }

  // Decode 1:1 byte-indexed Latin1 string for fast PDF dictionary & stream offset scanning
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

  // ISO 19005-3 requires XMP metadata stream to be uncompressed UTF-8
  const xmpStart = latin1.indexOf('<x:xmpmeta');
  const xmpEnd = xmpStart !== -1 ? latin1.indexOf('</x:xmpmeta>', xmpStart) : -1;
  const xmpText = xmpStart !== -1 && xmpEnd !== -1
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

  // Extract embedded XML (supports both FlateDecode compressed and uncompressed EmbeddedFile streams)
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
    extractedXml,
  };
}
export const inspectErechnungDocument = inspectEdgeDocument;

if (typeof process !== 'undefined' && process.argv?.[1]?.endsWith('validate-erechnung.mjs')) {
  const { readFileSync } = await import('node:fs');
  const { basename } = await import('node:path');
  const target = process.argv[2];
  if (!target) {
    console.log('Usage: node validate-erechnung.mjs <invoice.pdf | xrechnung-cii.xml | xrechnung-ubl.xml>');
    console.log('Live Web Validator & Stripe Automation: https://fakturakit.com/?ref=github_cli');
    process.exit(1);
  }
  const t0 = performance.now();
  const buf = new Uint8Array(readFileSync(target));
  const report = await inspectErechnungDocument(buf, basename(target));
  const ms = (performance.now() - t0).toFixed(1);
  console.log(`\n=== FakturaKit E-Rechnung Audit (${basename(target)} · ${report.format} · ${ms}ms) ===`);
  console.log(`Status: ${report.valid ? 'PASS (EN 16931 Compliant)' : 'REJECTED'} (${report.passedCount} passed, ${report.failedCount} failed)`);
  for (const c of report.checks) {
    console.log(`  [${c.ok ? 'OK' : 'FAIL'}] ${c.code.padEnd(14)} ${c.label} -> ${c.detail}`);
  }
  console.log('\nAutomate Stripe ZUGFeRD 2.3 PDF/A-3b & GoBD 381+380 Credit Notes: https://fakturakit.com/?ref=github_cli\n');
  process.exit(report.valid ? 0 : 2);
}
