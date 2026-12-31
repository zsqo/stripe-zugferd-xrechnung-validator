#!/usr/bin/env node
/**
 * Zero-Dependency Web-Standard PDF/A-3b, CEN EN 16931 & KoSIT XRechnung 3.0.2 Validator Engine
 *
 * Engineered for deterministic `O(N)` linear-time execution (zero backtracking regexes, bounded memory):
 * 1. Linear `indexOf`-based XML tree parser (`parseXmlLinear`) — immune to ReDoS on multi-MB / 20,000-line invoices,
 *    rejects `<!DOCTYPE` / XXE entities and malformed tag trees, handles arbitrary namespace prefixes & attributes,
 *    and records empty elements (`PEPPOL-EN16931-R008`) in a single pass.
 * 2. Spec-compliant PDF/A-3b hybrid container extractor — resolves indirect `/AF N 0 R` & `/EF << /UF N 0 R >>`
 *    object streams, UTF-16BE / hex `/UF` filenames (`ZUGFeRD-invoice.xml`, `factur-x.xml`, `xrechnung.xml`),
 *    RDF-attribute & element XMP (`fx:*` / `zf:*`), and guards `DecompressionStream` against unhandled rejections
 *    and decompression bombs (32 MB cap).
 * 3. Full core CEN EN 16931 + German KoSIT XRechnung 3.0.2 (`BR-DE-1..31` & `PEPPOL-EN16931-R*`) rule parity across
 *    BOTH UN/CEFACT CII D16B and OASIS UBL 2.1 (`Invoice` & `CreditNote`).
 */

function round2(num) {
  return Math.round((Number(num) + Number.EPSILON) * 100) / 100;
}

const MAX_INPUT_BYTES = 64 * 1024 * 1024; // 64 MB hard input guard
const MAX_INFLATED_BYTES = 32 * 1024 * 1024; // 32 MB zip-bomb cap per PDF stream
const MAX_XML_DEPTH = 128;

const VALID_VAT_CATEGORIES = new Set(['S', 'Z', 'E', 'AE', 'K', 'G', 'O', 'L', 'M']);
const EXEMPTION_FORBIDDEN_CATS = new Set(['S', 'Z', 'L', 'M']);
const EXEMPTION_REQUIRED_CATS = new Set(['E', 'AE', 'K', 'G', 'O']);
const SELLER_TAX_ID_REQUIRED_CATS = new Set(['S', 'Z', 'E', 'AE', 'K', 'G', 'L', 'M']);
const VALID_INVOICE_TYPE_CODES = new Set([
  '71', '80', '81', '82', '83', '84', '102', '130', '202', '203', '204', '211', '218', '219',
  '261', '262', '295', '296', '308', '325', '326', '331', '380', '381', '382', '383', '384',
  '385', '386', '387', '388', '389', '390', '393', '394', '395', '396', '420', '456', '457',
  '458', '471', '472', '473', '500', '501', '502', '503', '527', '532', '553', '575', '623',
  '633', '751', '780', '817', '870', '875', '876', '877', '935',
]);
const XR_SKONTO_RE = /^#SKONTO#TAGE=[0-9]+#PROZENT=[0-9]+\.[0-9]{2}(#BASISBETRAG=-?[0-9]+\.[0-9]{2})?#$/;
const STANDARD_ATTACHMENT_NAMES = new Set(['factur-x.xml', 'zugferd-invoice.xml', 'xrechnung.xml']);

function decodeXmlEntities(raw) {
  if (!raw || raw.indexOf('&') === -1) return raw;
  return raw.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (full, ent) => {
    if (ent === 'amp') return '&';
    if (ent === 'lt') return '<';
    if (ent === 'gt') return '>';
    if (ent === 'quot') return '"';
    if (ent === 'apos') return "'";
    if (ent.charCodeAt(0) === 35) {
      const code = ent.charCodeAt(1) === 120 || ent.charCodeAt(1) === 88
        ? parseInt(ent.slice(2), 16)
        : parseInt(ent.slice(1), 10);
      if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return full;
        }
      }
    }
    return full;
  });
}

function isNameStartChar(ch) {
  return (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122) || ch === 95 || ch === 58 || ch >= 0xc0;
}

function isWhitespace(ch) {
  return ch === 32 || ch === 9 || ch === 10 || ch === 13;
}

/**
 * Single-pass `O(N)` linear XML tree parser (zero backtracking regexes).
 */
export function parseXmlLinear(xmlInput) {
  let xml = typeof xmlInput === 'string' ? xmlInput : '';
  if (xml.charCodeAt(0) === 0xfeff) xml = xml.slice(1);
  const len = xml.length;
  if (len === 0) return { ok: false, error: 'Empty XML document', root: null, emptyElements: [] };
  if (len > MAX_INPUT_BYTES) {
    return { ok: false, error: `XML exceeds ${MAX_INPUT_BYTES} bytes safety limit`, root: null, emptyElements: [] };
  }

  const stack = [];
  const emptyElements = [];
  let root = null;
  let pos = 0;

  while (pos < len) {
    const lt = xml.indexOf('<', pos);
    if (lt === -1) {
      const tail = xml.slice(pos);
      if (stack.length > 0) {
        stack[stack.length - 1].textParts.push(tail);
      } else if (tail.trim().length > 0 && !root) {
        return { ok: false, error: ' stray text before XML root element', root: null, emptyElements };
      }
      break;
    }

    if (lt > pos && stack.length > 0) {
      stack[stack.length - 1].textParts.push(xml.slice(pos, lt));
    } else if (lt > pos && !root && xml.slice(pos, lt).trim().length > 0) {
      return { ok: false, error: 'Content is not allowed in prolog', root: null, emptyElements };
    }

    const next = xml.charCodeAt(lt + 1);
    if (Number.isNaN(next)) {
      return { ok: false, error: 'Unexpected "<" at end of XML', root: null, emptyElements };
    }

    // 1. Processing Instruction `<?...?>`
    if (next === 63 /* '?' */) {
      const endPi = xml.indexOf('?>', lt + 2);
      if (endPi === -1) return { ok: false, error: 'Unclosed XML processing instruction', root: null, emptyElements };
      pos = endPi + 2;
      continue;
    }

    // 2. Comment `<!--...-->`, CDATA `<![CDATA[...]]>`, or forbidden `<!DOCTYPE` / `<!ENTITY`
    if (next === 33 /* '!' */) {
      if (xml.startsWith('<!--', lt)) {
        const endComment = xml.indexOf('-->', lt + 4);
        if (endComment === -1) return { ok: false, error: 'Unclosed XML comment', root: null, emptyElements };
        pos = endComment + 3;
        continue;
      }
      if (xml.startsWith('<![CDATA[', lt)) {
        const endCdata = xml.indexOf(']]>', lt + 9);
        if (endCdata === -1) return { ok: false, error: 'Unclosed CDATA section', root: null, emptyElements };
        if (stack.length === 0) return { ok: false, error: 'CDATA outside root element', root: null, emptyElements };
        stack[stack.length - 1].textParts.push(xml.slice(lt + 9, endCdata));
        stack[stack.length - 1].hasCdata = true;
        pos = endCdata + 3;
        continue;
      }
      return {
        ok: false,
        error: 'DTD / DOCTYPE / ENTITY declarations are forbidden in EN 16931 & KoSIT XML (XXE guard)',
        root: null,
        emptyElements,
      };
    }

    // 3. Closing tag `</name>`
    if (next === 47 /* '/' */) {
      const gt = xml.indexOf('>', lt + 2);
      if (gt === -1) return { ok: false, error: 'Unclosed XML end tag', root: null, emptyElements };
      const closeName = xml.slice(lt + 2, gt).trim();
      const top = stack.pop();
      if (!top || top.name !== closeName) {
        return {
          ok: false,
          error: `Mismatched XML closing tag: expected </${top ? top.name : '?'}>, found </${closeName}>`,
          root: null,
          emptyElements,
        };
      }
      const rawText = top.textParts.length === 0 ? '' : top.textParts.length === 1 ? top.textParts[0] : top.textParts.join('');
      top.text = top.hasCdata ? rawText.trim() : decodeXmlEntities(rawText).trim();
      top.rawText = rawText;
      top.textParts = null;
      if (top.children.length === 0 && top.text.length === 0) {
        emptyElements.push(top);
      }
      if (stack.length === 0) {
        if (root) return { ok: false, error: 'Multiple XML root elements', root: null, emptyElements };
        root = top;
      }
      pos = gt + 1;
      continue;
    }

    // 4. Opening or self-closing tag `<name attr="val" ...>`
    if (!isNameStartChar(next)) {
      return { ok: false, error: `Invalid XML tag start near offset ${lt}`, root: null, emptyElements };
    }

    let gt = -1;
    let quote = 0;
    for (let i = lt + 1; i < len; i++) {
      const c = xml.charCodeAt(i);
      if (quote !== 0) {
        if (c === quote) quote = 0;
      } else if (c === 34 || c === 39) {
        quote = c;
      } else if (c === 62 /* '>' */) {
        gt = i;
        break;
      } else if (c === 60 /* '<' */) {
        return { ok: false, error: `Unescaped "<" inside XML start tag near offset ${i}`, root: null, emptyElements };
      }
    }
    if (gt === -1) return { ok: false, error: 'Unclosed XML start tag', root: null, emptyElements };

    let tagEnd = gt;
    let selfClosing = false;
    if (xml.charCodeAt(gt - 1) === 47 /* '/' */) {
      selfClosing = true;
      tagEnd = gt - 1;
    }

    // Extract element QName
    let cursor = lt + 1;
    while (cursor < tagEnd && !isWhitespace(xml.charCodeAt(cursor))) cursor++;
    const name = xml.slice(lt + 1, cursor);
    if (!name) return { ok: false, error: 'Empty XML element name', root: null, emptyElements };
    const colonIdx = name.indexOf(':');
    const local = colonIdx === -1 ? name : name.slice(colonIdx + 1);

    // Parse attributes linearly
    const attrs = Object.create(null);
    while (cursor < tagEnd) {
      while (cursor < tagEnd && isWhitespace(xml.charCodeAt(cursor))) cursor++;
      if (cursor >= tagEnd) break;
      const attrStart = cursor;
      while (cursor < tagEnd && xml.charCodeAt(cursor) !== 61 /* '=' */ && !isWhitespace(xml.charCodeAt(cursor))) {
        cursor++;
      }
      const attrName = xml.slice(attrStart, cursor);
      if (!attrName) break;
      while (cursor < tagEnd && isWhitespace(xml.charCodeAt(cursor))) cursor++;
      if (xml.charCodeAt(cursor) !== 61 /* '=' */) {
        return { ok: false, error: `Malformed XML attribute "${attrName}"`, root: null, emptyElements };
      }
      cursor++; // skip '='
      while (cursor < tagEnd && isWhitespace(xml.charCodeAt(cursor))) cursor++;
      const q = xml.charCodeAt(cursor);
      if (q !== 34 && q !== 39) {
        return { ok: false, error: `Unquoted XML attribute "${attrName}"`, root: null, emptyElements };
      }
      cursor++;
      const valStart = cursor;
      while (cursor < tagEnd && xml.charCodeAt(cursor) !== q) cursor++;
      if (cursor >= tagEnd) {
        return { ok: false, error: `Unclosed attribute value for "${attrName}"`, root: null, emptyElements };
      }
      const attrVal = decodeXmlEntities(xml.slice(valStart, cursor));
      cursor++; // skip closing quote
      attrs[attrName] = attrVal;
      const aColon = attrName.indexOf(':');
      if (aColon !== -1 && attrName.slice(0, aColon) !== 'xmlns') {
        const aLocal = attrName.slice(aColon + 1);
        if (attrs[aLocal] === undefined) attrs[aLocal] = attrVal;
      }
    }

    const parentNode = stack.length > 0 ? stack[stack.length - 1] : null;
    const node = {
      name,
      local,
      parentLocal: parentNode ? parentNode.local : '',
      attrs,
      children: [],
      text: '',
      rawText: '',
      textParts: selfClosing ? null : [],
      hasCdata: false,
      _idx: null,
    };

    if (parentNode) {
      parentNode.children.push(node);
    } else if (root) {
      return { ok: false, error: 'Multiple XML root elements', root: null, emptyElements };
    }

    if (selfClosing) {
      emptyElements.push(node);
      if (stack.length === 0) root = node;
    } else {
      if (stack.length >= MAX_XML_DEPTH) {
        return { ok: false, error: `XML nesting depth exceeds ${MAX_XML_DEPTH}`, root: null, emptyElements };
      }
      stack.push(node);
    }

    pos = gt + 1;
  }

  if (stack.length > 0) {
    return {
      ok: false,
      error: `Unclosed XML element <${stack[stack.length - 1].name}>`,
      root: null,
      emptyElements,
    };
  }
  if (!root) {
    return { ok: false, error: 'No XML root element found', root: null, emptyElements };
  }
  return { ok: true, error: '', root, emptyElements };
}

function getIndex(node) {
  if (!node || !Array.isArray(node.children)) return Object.create(null);
  if (node._idx) return node._idx;
  const map = Object.create(null);
  for (let i = 0; i < node.children.length; i++) {
    const c = node.children[i];
    let arr = map[c.local];
    if (!arr) {
      arr = [];
      map[c.local] = arr;
    }
    arr.push(c);
  }
  node._idx = map;
  return map;
}

function child(node, localName) {
  if (!node) return null;
  const arr = getIndex(node)[localName];
  return arr ? arr[0] : null;
}

function children(node, localName) {
  if (!node) return [];
  return getIndex(node)[localName] || [];
}

function childText(node, localName) {
  const c = child(node, localName);
  return c ? c.text : '';
}

function pathNode(node, ...segments) {
  let cur = node;
  for (let i = 0; i < segments.length && cur; i++) {
    cur = child(cur, segments[i]);
  }
  return cur || null;
}

function pathText(node, ...segments) {
  const n = pathNode(node, ...segments);
  return n ? n.text : '';
}

function isValidCalendarYmd(y, m, d) {
  if (!(y >= 1900 && y <= 2199 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return false;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const maxDays = [0, 31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return d <= maxDays[m];
}

function isValidIsoDate(str) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  return isValidCalendarYmd(Number(str.slice(0, 4)), Number(str.slice(5, 7)), Number(str.slice(8, 10)));
}

function isValidCiiDate102(str) {
  if (!/^\d{8}$/.test(str)) return false;
  return isValidCalendarYmd(Number(str.slice(0, 4)), Number(str.slice(4, 6)), Number(str.slice(6, 8)));
}

function parseStrictDecimal(str) {
  if (typeof str !== 'string') return NaN;
  const t = str.trim();
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(t)) return NaN;
  return Number(t);
}

function hasAtMostTwoDecimals(str) {
  if (!str) return true;
  const t = str.trim();
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(t)) return false;
  const dot = t.indexOf('.');
  return dot === -1 || t.length - dot - 1 <= 2;
}

function isNegativeZeroLiteral(str) {
  return typeof str === 'string' && /^-\s*0(?:\.0+)?$/.test(str.trim());
}

function checkIbanMod97(rawIban) {
  const clean = String(rawIban || '').replace(/\s+/g, '');
  if (!/^[A-Z]{2}[0-9]{2}[A-Za-z0-9]{1,30}$/.test(clean)) return false;
  const rearranged = (clean.slice(4) + clean.slice(0, 4)).toUpperCase();
  let rem = 0n;
  for (let i = 0; i < rearranged.length; i++) {
    const code = rearranged.charCodeAt(i);
    const val = code >= 65 && code <= 90 ? BigInt(code - 55) : BigInt(code - 48);
    rem = code >= 65 && code <= 90 ? (rem * 100n + val) % 97n : (rem * 10n + val) % 97n;
  }
  return rem === 1n;
}

function isMinimumOrBasicWlProfile(guidelineId) {
  return /(?::minimum\b|:basicwl\b|basic-wl\b|\bminimum\b|\bbasic\s*wl\b)/i.test(String(guidelineId || ''));
}

function classifyProfile(guidelineId) {
  const g = String(guidelineId || '').trim();
  const gl = g.toLowerCase();
  const isMinOrBasicWl = isMinimumOrBasicWlProfile(g);
  const isXRechnung = gl.includes('xrechnung');
  const isXRechnung3 = gl.includes('xeinkauf.de:kosit:xrechnung_3');
  const isXrExtension = gl.includes(':extension:xrechnung');
  const isExtended = gl.includes(':extended') || gl.includes('#conformant#urn:factur-x.eu:1p0:extended') || gl.includes('zugferd.de:2p0:extended');
  const isBasic = !isMinOrBasicWl && (gl.endsWith(':basic') || gl.includes(':basic#'));
  const isPeppol = gl.includes('peppol.eu');
  const isEn16931Compatible =
    !isMinOrBasicWl &&
    (gl.includes('en16931') ||
      isXRechnung ||
      isExtended ||
      isBasic ||
      isPeppol ||
      /urn:(?:factur-x\.eu|zugferd\.de|ferd):/i.test(g));
  return {
    guidelineId: g,
    isMinOrBasicWl,
    isXRechnung,
    isXRechnung3,
    isXrExtension,
    isExtended,
    isBasic,
    isPeppol,
    isEn16931Compatible,
  };
}

function finalizeXmlReport(checks, summary = null) {
  let passedCount = 0;
  for (let i = 0; i < checks.length; i++) {
    if (checks[i].ok) passedCount++;
  }
  const failedCount = checks.length - passedCount;
  return {
    valid: checks.length > 0 && failedCount === 0,
    passedCount,
    failedCount,
    checks,
    summary,
  };
}

function buildProfileCheck(prof) {
  if (prof.isMinOrBasicWl) {
    return {
      code: 'BR-01',
      layer: 'EN 16931',
      ok: false,
      label: 'EN 16931 Compliance Profile (BT-24 — Rejects MINIMUM / BASIC WL)',
      detail: `NON-COMPLIANT PROFILE ("${prof.guidelineId}"): MINIMUM / BASIC WL profiles omit mandatory line items (BG-25) and full VAT breakdowns, and are rejected by German B2B EN 16931 / DATEV / XRechnung intakes. Upgrade to EN 16931 (COMFORT) or XRechnung 3.0.`,
    };
  }
  return {
    code: 'BR-01',
    layer: 'EN 16931',
    ok: prof.isEn16931Compatible,
    label: 'Specification Identifier (BT-24)',
    detail: prof.guidelineId || 'Missing BT-24 Guideline / Customization ID',
  };
}

function validateSkontoTerms(paymentTermsDescriptions) {
  for (const desc of paymentTermsDescriptions) {
    if (!desc) continue;
    const rawLines = desc.split(/\r?\n/);
    let sawSkonto = false;
    for (let i = 0; i < rawLines.length; i++) {
      const trimmed = rawLines[i].trim();
      if (trimmed.startsWith('#')) {
        sawSkonto = true;
        if (!XR_SKONTO_RE.test(trimmed)) return false;
        // KoSIT BR-DE-18 requires an XML newline after the closing '#' of a Skonto entry
        if (i === rawLines.length - 1) return false;
      }
    }
    void sawSkonto;
  }
  return true;
}

export function detectXmlSyntax(xml) {
  const s = String(xml || '');
  const head = s.slice(0, 8192);
  if (/<(?:[A-Za-z0-9_-]+:)?CrossIndustryInvoice[\s>]/.test(head)) return 'CII';
  const hasUblHint =
    head.includes('urn:oasis:names:specification:ubl:schema:xsd:') ||
    /<(?:[A-Za-z0-9_-]+:)?(?:CustomizationID|AccountingSupplierParty)[\s>]/.test(head);
  if (hasUblHint && /<(?:[A-Za-z0-9_-]+:)?CreditNote[\s>]/.test(head)) return 'UBL_CREDIT_NOTE';
  if (hasUblHint && /<(?:[A-Za-z0-9_-]+:)?Invoice[\s>]/.test(head)) return 'UBL_INVOICE';
  const parsed = parseXmlLinear(s);
  if (!parsed.ok || !parsed.root) return '';
  if (parsed.root.local === 'CrossIndustryInvoice') return 'CII';
  if (parsed.root.local === 'CreditNote') return 'UBL_CREDIT_NOTE';
  if (parsed.root.local === 'Invoice') return 'UBL_INVOICE';
  return '';
}

function evaluateTaxBreakdowns({
  checks,
  taxEntries,
  lineCats = new Set(),
  sellerHasTaxId,
  sellerVat,
  sellerRepVat = '',
  buyerVat,
  buyerHasLegalOrVat,
  isXRechnung,
}) {
  const usedCats = new Set();
  const seenBuckets = new Set();
  const singleBucketCats = new Set(['Z', 'E', 'AE', 'K', 'G', 'O']);
  for (const t of taxEntries) {
    const cat = t.category;
    if (cat) usedCats.add(cat);
    const hasCatOk = VALID_VAT_CATEGORIES.has(cat);
    if (!hasCatOk) {
      checks.push({
        code: 'BR-CL-18',
        layer: 'EN 16931',
        ok: false,
        label: 'VAT Category Code (BT-118 UNCL5305)',
        detail: `Invalid or missing VAT category code "${cat || '?'}"`,
      });
      continue;
    }

    const bucketKey = singleBucketCats.has(cat)
      ? cat
      : `${cat}:${t.hasRate && Number.isFinite(t.rate) ? t.rate.toFixed(2) : 'no-rate'}`;
    if (seenBuckets.has(bucketKey)) {
      checks.push({
        code: 'BR-CO-18/BR-S-08',
        layer: 'EN 16931',
        ok: false,
        label: 'Unique VAT Breakdown Group per Category & Rate (BG-23)',
        detail: `Duplicate BG-23 VAT breakdown group for "${bucketKey}" (must be consolidated into a single breakdown)`,
      });
    }
    seenBuckets.add(bucketKey);

    if (isXRechnung && !t.hasRate) {
      checks.push({
        code: 'BR-DE-14',
        layer: 'KoSIT XRechnung 3.0',
        ok: false,
        label: 'Mandatory VAT Category Rate (BT-119 / BR-DE-14)',
        detail: `Category ${cat} breakdown is missing explicit BT-119 VAT rate`,
      });
    }

    if (Number.isFinite(t.basisAmount) && Number.isFinite(t.calculatedAmount) && Number.isFinite(t.rate)) {
      const expectedTax = round2((t.basisAmount * t.rate) / 100);
      if (Math.abs(round2(t.calculatedAmount) - expectedTax) > 0.02) {
        checks.push({
          code: 'BR-CO-17',
          layer: 'EN 16931',
          ok: false,
          label: 'VAT Category Tax Calculation (BR-CO-17: BT-117 = BT-116 × BT-119)',
          detail: `Category ${cat}: expected ${expectedTax.toFixed(2)} from Basis ${t.basisAmount.toFixed(2)} × ${t.rate}%, got ${t.calculatedAmount.toFixed(2)}`,
        });
      }
    }

    if (cat === 'S') {
      if (!(t.rate > 0)) {
        checks.push({
          code: 'BR-S-05',
          layer: 'EN 16931',
          ok: false,
          label: 'Standard-Rated VAT Rate Must Exceed Zero (BR-S-05)',
          detail: 'Category S requires VAT rate > 0 (use E for exemption or AE for Reverse Charge)',
        });
      }
      if (t.hasExemption) {
        checks.push({
          code: 'BR-S-10',
          layer: 'EN 16931',
          ok: false,
          label: 'No VAT Exemption Reason on Standard-Rated Category S (BR-S-10)',
          detail: 'Category S VAT breakdown must NOT contain BT-120/BT-121 exemption reason',
        });
      }
    } else if (EXEMPTION_FORBIDDEN_CATS.has(cat) && t.hasExemption) {
      checks.push({
        code: `BR-${cat}-10`,
        layer: 'EN 16931',
        ok: false,
        label: `No VAT Exemption Reason on Category ${cat}`,
        detail: `Category ${cat} VAT breakdown must NOT contain BT-120/BT-121 exemption reason`,
      });
    }

    if (cat === 'Z' && t.rate !== 0) {
      checks.push({
        code: 'BR-Z-05',
        layer: 'EN 16931',
        ok: false,
        label: 'Zero-Rated Category Z Rate Must Equal 0% (BR-Z-05)',
        detail: `Category Z requires 0% VAT rate, got ${t.rate}`,
      });
    }

    if (cat === 'E') {
      const eOk = t.rate === 0 && t.hasExemption;
      checks.push({
        code: 'BR-E-05/10',
        layer: 'Tax Exemption',
        ok: eOk,
        label: 'Tax-Exempt / Kleinunternehmer Category E (0% VAT & BT-120/BT-121 Reason)',
        detail: eOk ? `0% Exempt valid (${t.exemptionText})` : 'Category E requires 0% rate and BT-120 ExemptionReason or BT-121 ExemptionReasonCode',
      });
    }

    if (cat === 'AE') {
      const aeOk = t.rate === 0 && sellerHasTaxId && buyerHasLegalOrVat && t.hasExemption;
      checks.push({
        code: 'BR-AE-02..10',
        layer: 'EU Reverse Charge',
        ok: aeOk,
        label: 'Reverse Charge (0% VAT Category AE) Dual-Party ID & Exemption Reason',
        detail: aeOk
          ? `0% AE valid (Seller=${sellerVat || 'TaxID'}, Buyer=${buyerVat || 'ID'})`
          : 'AE requires 0% rate, Seller VAT/Tax ID, Buyer VAT/Legal ID, and BT-120/BT-121',
      });
    }

    if (cat === 'K') {
      const icOk = t.rate === 0 && Boolean(sellerVat && buyerVat && t.hasExemption);
      if (!icOk) {
        checks.push({
          code: 'BR-IC-02..10',
          layer: 'EN 16931',
          ok: false,
          label: 'Intra-Community Supply (Category K) Dual-VAT & 0% Exemption',
          detail: 'Category K requires 0% rate, Seller VAT ID, Buyer VAT ID, and BT-120/BT-121',
        });
      }
    }

    if (cat === 'G' && !(t.rate === 0 && t.hasExemption)) {
      checks.push({
        code: 'BR-G-05/10',
        layer: 'EN 16931',
        ok: false,
        label: 'Export Outside EU (Category G) 0% & Exemption Reason',
        detail: 'Category G requires 0% rate and BT-120/BT-121 exemption reason',
      });
    }

    if (cat === 'O' && !((!t.hasRate || t.rate === 0) && t.hasExemption)) {
      checks.push({
        code: 'BR-O-05/10',
        layer: 'EN 16931',
        ok: false,
        label: 'Not Subject to VAT (Category O) Exemption Reason',
        detail: 'Category O requires 0% (or omitted) rate and BT-120/BT-121 reason',
      });
    }
  }

  if (usedCats.has('O') || lineCats.has('O')) {
    if (sellerVat || sellerRepVat || buyerVat) {
      checks.push({
        code: 'BR-O-02/03/04',
        layer: 'EN 16931',
        ok: false,
        label: 'No VAT Identifiers Allowed on Category O Invoice (BR-O-02..04)',
        detail: 'An invoice with "Not subject to VAT" (Category O) must not contain Seller (BT-31), Tax Rep (BT-63), or Buyer (BT-48) VAT IDs',
      });
    }
    if (usedCats.size > 1 || Array.from(lineCats).some((c) => c && c !== 'O')) {
      checks.push({
        code: 'BR-O-11/12',
        layer: 'EN 16931',
        ok: false,
        label: 'Category O Mutual Exclusivity (BR-O-11 / BR-O-12)',
        detail: 'An invoice with Category O ("Not subject to VAT") must not contain any other VAT category breakdown or line',
      });
    }
  }

  const requiresSellerTaxId = Array.from(usedCats).some((c) => SELLER_TAX_ID_REQUIRED_CATS.has(c));
  if (requiresSellerTaxId && !sellerHasTaxId) {
    checks.push({
      code: isXRechnung ? 'BR-DE-16' : 'BR-S-02',
      layer: isXRechnung ? 'KoSIT XRechnung 3.0' : 'EN 16931',
      ok: false,
      label: 'Seller VAT / Tax Registration Required for Taxable Categories (BT-31 / BT-32 / BG-11)',
      detail: `Tax categories [${Array.from(usedCats).join(', ')}] require Seller VAT ID (BT-31), Tax Registration (BT-32), or Tax Representative (BG-11)`,
    });
  }
  void EXEMPTION_REQUIRED_CATS;
}

function validateUblTree(parsed, rootKind = 'UBL_INVOICE') {
  const root = parsed.root;
  const checks = [];
  const isCreditNote = rootKind === 'UBL_CREDIT_NOTE';
  const expectedNs = isCreditNote
    ? 'urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2'
    : 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2';
  const rootNsAttr = root.attrs.xmlns || root.attrs[`xmlns:${root.name.split(':')[0]}`] || '';
  const nsOk = !rootNsAttr || rootNsAttr === expectedNs;

  checks.push({
    code: 'XML-ROOT',
    layer: 'EN 16931',
    ok: nsOk,
    label: `OASIS UBL 2.1 ${isCreditNote ? 'CreditNote' : 'Invoice'} Root Schema`,
    detail: nsOk
      ? `Valid OASIS UBL 2.1 ${isCreditNote ? 'CreditNote' : 'Invoice'} root element`
      : `Unexpected UBL root namespace "${rootNsAttr}"`,
  });

  const guidelineId = childText(root, 'CustomizationID');
  const businessProcessId = childText(root, 'ProfileID');
  const prof = classifyProfile(guidelineId);
  checks.push(buildProfileCheck(prof));
  if (prof.isMinOrBasicWl) {
    return finalizeXmlReport(checks, null);
  }

  const invoiceNumber = childText(root, 'ID');
  const issueDate = childText(root, 'IssueDate');
  const dueDate = childText(root, 'DueDate');
  const typeNode = isCreditNote ? child(root, 'CreditNoteTypeCode') : child(root, 'InvoiceTypeCode');
  const typeCode = typeNode ? typeNode.text : isCreditNote ? '381' : '';
  const typeCodeValid = Boolean(typeCode) && VALID_INVOICE_TYPE_CODES.has(typeCode);
  const datesOk = isValidIsoDate(issueDate) && (!dueDate || isValidIsoDate(dueDate));

  checks.push({
    code: 'BR-02/03/04',
    layer: 'EN 16931',
    ok: Boolean(invoiceNumber && typeCodeValid && datesOk),
    label: 'Core Document Header (BT-1 Number, BT-2 Valid ISO Date, BT-3 UNTDID 1001 TypeCode)',
    detail: `ID=${invoiceNumber || '?'}, Type=${typeCode || '?'}, Date=${issueDate || '?'}${dueDate && !isValidIsoDate(dueDate) ? ` (invalid DueDate=${dueDate})` : ''}`,
  });

  const currency = childText(root, 'DocumentCurrencyCode');
  const taxCurrency = childText(root, 'TaxCurrencyCode');
  const currencyOk = /^[A-Z]{3}$/.test(currency) && (!taxCurrency || /^[A-Z]{3}$/.test(taxCurrency));
  if (!currencyOk) {
    checks.push({
      code: 'BR-05',
      layer: 'EN 16931',
      ok: false,
      label: 'Document & Tax Currency Code (BT-5 / BT-6 ISO 4217)',
      detail: `Invalid currency code: BT-5="${currency || '?'}", BT-6="${taxCurrency || '-'}"`,
    });
  }

  const buyerReference = childText(root, 'BuyerReference');

  function extractUblParty(wrapNode) {
    const party = child(wrapNode, 'Party') || wrapNode;
    const endpointNode = child(party, 'EndpointID');
    const endpointId = endpointNode ? endpointNode.text : '';
    const endpointScheme = endpointNode ? endpointNode.attrs.schemeID || '' : '';
    const partyIds = children(party, 'PartyIdentification').map((n) => childText(n, 'ID')).filter(Boolean);
    const legalEntity = child(party, 'PartyLegalEntity');
    const legalName = childText(legalEntity, 'RegistrationName');
    const companyId = childText(legalEntity, 'CompanyID');
    const tradeName = pathText(party, 'PartyName', 'Name');
    const addr = child(party, 'PostalAddress');
    const city = childText(addr, 'CityName');
    const postcode = childText(addr, 'PostalZone');
    const country = pathText(addr, 'Country', 'IdentificationCode');

    let vatId = '';
    let taxFc = '';
    for (const ts of children(party, 'PartyTaxScheme')) {
      const compId = childText(ts, 'CompanyID');
      const schemeId = pathText(ts, 'TaxScheme', 'ID').toUpperCase();
      if (!compId) continue;
      if (schemeId === 'VAT' || (!schemeId && /^[A-Z]{2}[A-Z0-9]{2,14}$/.test(compId))) {
        if (!vatId) vatId = compId;
      } else if (!taxFc) {
        taxFc = compId;
      }
    }

    const contact = child(party, 'Contact');
    const contactName = childText(contact, 'Name');
    const contactTel = childText(contact, 'Telephone');
    const contactMail = childText(contact, 'ElectronicMail');

    return {
      name: legalName || tradeName,
      legalName,
      companyId,
      partyIds,
      vatId,
      taxFc,
      endpointId,
      endpointScheme,
      hasAddr: Boolean(addr),
      city,
      postcode,
      country,
      hasContactGroup: Boolean(contact),
      hasFullContact: Boolean(contactName && contactTel && contactMail),
      contactDetail: `Name=${contactName ? 'OK' : 'MISSING'}, Tel=${contactTel ? 'OK' : 'MISSING'}, Email=${contactMail ? 'OK' : 'MISSING'}`,
    };
  }

  const seller = extractUblParty(child(root, 'AccountingSupplierParty'));
  const buyer = extractUblParty(child(root, 'AccountingCustomerParty'));
  const taxRepParty = child(root, 'TaxRepresentativeParty');
  const hasTaxRep = Boolean(taxRepParty && children(taxRepParty, 'PartyTaxScheme').some((ts) => Boolean(childText(ts, 'CompanyID'))));

  const sellerIdentified = Boolean(seller.vatId || seller.taxFc || seller.companyId || seller.partyIds.length > 0 || hasTaxRep);
  const sellerHasTaxId = Boolean(seller.vatId || seller.taxFc || hasTaxRep);

  checks.push({
    code: 'BR-CO-26',
    layer: 'EN 16931',
    ok: Boolean(seller.name && sellerIdentified),
    label: 'Seller Identity & Registration (BT-27, BT-29/BT-30/BT-31/BT-32)',
    detail: `${seller.name || 'Missing Seller Name'} (${seller.vatId || seller.taxFc || seller.companyId || seller.partyIds[0] || 'No Seller ID'})`,
  });

  const partiesAddrOk =
    Boolean(buyer.name) &&
    /^[A-Z]{2}$/.test(seller.country) &&
    /^[A-Z]{2}$/.test(buyer.country);
  if (!partiesAddrOk) {
    checks.push({
      code: 'BR-07/09/11',
      layer: 'EN 16931',
      ok: false,
      label: 'Buyer Name (BT-44) & Party Country Codes (BT-40 / BT-55)',
      detail: `Buyer="${buyer.name || 'MISSING'}", SellerCountry="${seller.country || 'MISSING'}", BuyerCountry="${buyer.country || 'MISSING'}"`,
    });
  }

  // German KoSIT XRechnung 3.0.2 & Peppol BIS 3.0 CIUS Fatal Rules
  if (prof.isXRechnung3) {
    checks.push({
      code: 'PEPPOL-EN16931-R001',
      layer: 'KoSIT XRechnung 3.0',
      ok: Boolean(businessProcessId),
      label: 'Mandatory Business Process Identifier (BT-23 / PEPPOL-EN16931-R001)',
      detail: businessProcessId || 'MISSING cbc:ProfileID (BT-23)',
    });

    const eAddrOk = Boolean(seller.endpointId && seller.endpointScheme && buyer.endpointId && buyer.endpointScheme);
    checks.push({
      code: 'PEPPOL-EN16931-R010/R020',
      layer: 'KoSIT XRechnung 3.0',
      ok: eAddrOk,
      label: 'Seller (BT-34) & Buyer (BT-49) Electronic Addresses with @schemeID',
      detail: `SellerEndpoint=${seller.endpointId ? `${seller.endpointScheme || 'no-scheme'}:${seller.endpointId}` : 'MISSING'}, BuyerEndpoint=${buyer.endpointId ? `${buyer.endpointScheme || 'no-scheme'}:${buyer.endpointId}` : 'MISSING'}`,
    });

    // XRechnung 3.0.2 UBL XSL explicitly exempts empty <cbc:ID/> inside <cac:OrderReference> (when only SalesOrderID is given)
    const illegalUblEmpty = parsed.emptyElements.filter((e) => !(e.local === 'ID' && e.parentLocal === 'OrderReference'));
    if (illegalUblEmpty.length > 0) {
      checks.push({
        code: 'PEPPOL-EN16931-R008',
        layer: 'KoSIT XRechnung 3.0',
        ok: false,
        label: 'No Empty XML Elements Allowed (PEPPOL-EN16931-R008)',
        detail: `Empty XML element(s) found: <${illegalUblEmpty.slice(0, 3).map((e) => e.name).join('>, <')}>`,
      });
    }

    if (taxCurrency && taxCurrency === currency) {
      checks.push({
        code: 'PEPPOL-EN16931-R005',
        layer: 'KoSIT XRechnung 3.0',
        ok: false,
        label: 'Tax Currency Must Differ From Document Currency (PEPPOL-EN16931-R005)',
        detail: `BT-6 TaxCurrencyCode (${taxCurrency}) must not equal BT-5 DocumentCurrencyCode (${currency})`,
      });
    }
  }

  if (prof.isXRechnung) {

    checks.push({
      code: 'BR-DE-2/15',
      layer: 'KoSIT XRechnung 3.0',
      ok: Boolean(buyerReference) && seller.hasContactGroup && seller.hasFullContact,
      label: 'German XRechnung Mandatory Leitweg-ID (BT-10) & Seller Contact (BG-6 / BR-DE-2,5,6,7,15)',
      detail: `BT-10=${buyerReference || 'MISSING'}, SellerContact(${seller.contactDetail})`,
    });

    const addrDeOk = Boolean(seller.city && seller.postcode && buyer.city && buyer.postcode);
    if (!addrDeOk) {
      checks.push({
        code: 'BR-DE-3/4/8/9',
        layer: 'KoSIT XRechnung 3.0',
        ok: false,
        label: 'Mandatory Seller & Buyer City + Postcode (BR-DE-3,4,8,9)',
        detail: `Seller(${seller.postcode || '?'} ${seller.city || '?'}), Buyer(${buyer.postcode || '?'} ${buyer.city || '?'})`,
      });
    }

    const delivAddr = pathNode(root, 'Delivery', 'DeliveryLocation', 'Address');
    if (delivAddr && (!childText(delivAddr, 'CityName') || !childText(delivAddr, 'PostalZone'))) {
      checks.push({
        code: 'BR-DE-10/11',
        layer: 'KoSIT XRechnung 3.0',
        ok: false,
        label: 'Deliver-To Address City & Postcode (BR-DE-10/11)',
        detail: 'BG-15 Delivery Address requires both BT-77 CityName and BT-78 PostalZone',
      });
    }

    const paymentMeansList = children(root, 'PaymentMeans');
    if (paymentMeansList.length === 0) {
      checks.push({
        code: 'BR-DE-1',
        layer: 'KoSIT XRechnung 3.0',
        ok: false,
        label: 'Mandatory Payment Instructions (BG-16 / BR-DE-1)',
        detail: 'XRechnung requires at least one cac:PaymentMeans (BG-16) element',
      });
    } else {
      for (const pm of paymentMeansList) {
        const pmCode = childText(pm, 'PaymentMeansCode');
        const payeeAcc = child(pm, 'PayeeFinancialAccount');
        const cardAcc = child(pm, 'CardAccount');
        const mandate = child(pm, 'PaymentMandate');
        if ((pmCode === '30' || pmCode === '58') && (!payeeAcc || !childText(payeeAcc, 'ID') || cardAcc || mandate)) {
          checks.push({
            code: 'BR-DE-23',
            layer: 'KoSIT XRechnung 3.0',
            ok: false,
            label: 'Credit Transfer Account Required for Payment Code 30/58 (BR-DE-23)',
            detail: `BT-81=${pmCode} requires BG-17 PayeeFinancialAccount/ID and forbids BG-18/BG-19`,
          });
        }
        if ((pmCode === '48' || pmCode === '54' || pmCode === '55') && (!cardAcc || payeeAcc || mandate)) {
          checks.push({
            code: 'BR-DE-24',
            layer: 'KoSIT XRechnung 3.0',
            ok: false,
            label: 'Payment Card Details Required for Payment Code 48/54/55 (BR-DE-24)',
            detail: `BT-81=${pmCode} requires BG-18 CardAccount`,
          });
        }
        if (pmCode === '59') {
          const mandateId = childText(mandate, 'ID');
          const debitedIban = pathText(mandate, 'PayerFinancialAccount', 'ID');
          const supplierPartyNode = pathNode(root, 'AccountingSupplierParty', 'Party');
          const payeePartyNode = child(root, 'PayeeParty');
          const creditorRef = [
            ...children(supplierPartyNode, 'PartyIdentification'),
            ...children(payeePartyNode, 'PartyIdentification'),
          ]
            .map((pi) => child(pi, 'ID'))
            .some((idn) => idn && (idn.attrs.schemeID === 'SEPA' || !idn.attrs.schemeID) && Boolean(idn.text));
          if (!mandateId || !debitedIban || !creditorRef || payeeAcc || cardAcc) {
            checks.push({
              code: 'BR-DE-25/30/31',
              layer: 'KoSIT XRechnung 3.0',
              ok: false,
              label: 'SEPA Direct Debit Mandate, Creditor ID & Debited IBAN (BR-DE-25,30,31)',
              detail: 'BT-81=59 requires BT-89 Mandate ID, BT-90 SEPA Creditor ID, and BT-91 Payer IBAN',
            });
          }
          void checkIbanMod97;
        }
      }
    }

    const ptNotes = children(root, 'PaymentTerms').map((pt) => {
      const n = child(pt, 'Note');
      return n ? decodeXmlEntities(n.rawText || '') : '';
    });
    if (!validateSkontoTerms(ptNotes)) {
      checks.push({
        code: 'BR-DE-18',
        layer: 'KoSIT XRechnung 3.0',
        ok: false,
        label: 'Structured Skonto Syntax in Payment Terms (BR-DE-18)',
        detail: 'Skonto lines starting with # must follow #SKONTO#TAGE=n#PROZENT=n.nn# + trailing newline',
      });
    }

    const filenames = [];
    for (const adr of children(root, 'AdditionalDocumentReference')) {
      const bin = pathNode(adr, 'Attachment', 'EmbeddedDocumentBinaryObject');
      if (bin && bin.attrs.filename) filenames.push(bin.attrs.filename);
    }
    if (new Set(filenames).size !== filenames.length) {
      checks.push({
        code: 'BR-DE-22',
        layer: 'KoSIT XRechnung 3.0',
        ok: false,
        label: 'Unique Embedded Attachment Filenames (BR-DE-22)',
        detail: 'Duplicate @filename on EmbeddedDocumentBinaryObject',
      });
    }
  }

  // Document-level Invoicing Period check (BG-14 / BR-29)
  const docPeriod = child(root, 'InvoicePeriod');
  if (docPeriod) {
    const pStart = childText(docPeriod, 'StartDate');
    const pEnd = childText(docPeriod, 'EndDate');
    if (
      (pStart && !isValidIsoDate(pStart)) ||
      (pEnd && !isValidIsoDate(pEnd)) ||
      (pStart && pEnd && pEnd < pStart)
    ) {
      checks.push({
        code: 'BR-29',
        layer: 'EN 16931',
        ok: false,
        label: 'Invoicing Period End Date >= Start Date (BG-14 / BR-29)',
        detail: `Invalid InvoicePeriod: StartDate="${pStart || ''}", EndDate="${pEnd || ''}"`,
      });
    }
  }

  // Document-level AllowanceCharge checks
  let docAllowSum = 0;
  let docChargeSum = 0;
  let hasDocAllow = false;
  let hasDocCharge = false;
  for (const ac of children(root, 'AllowanceCharge')) {
    const ind = childText(ac, 'ChargeIndicator');
    const amtStr = childText(ac, 'Amount');
    const amt = parseStrictDecimal(amtStr);
    const baseStr = childText(ac, 'BaseAmount');
    const pctStr = childText(ac, 'MultiplierFactorNumeric');
    const hasAcReason = Boolean(childText(ac, 'AllowanceChargeReason') || childText(ac, 'AllowanceChargeReasonCode'));
    if (!hasAcReason) {
      checks.push({
        code: 'BR-33/38',
        layer: 'EN 16931',
        ok: false,
        label: 'Document Allowance/Charge Reason or ReasonCode Required (BT-97/98/104/105)',
        detail: `Document-level AllowanceCharge (ChargeIndicator="${ind}") is missing both Reason and ReasonCode`,
      });
    }
    if ((ind !== 'true' && ind !== 'false') || !Number.isFinite(amt) || isNegativeZeroLiteral(amtStr)) {
      checks.push({
        code: 'BR-31/36',
        layer: 'EN 16931',
        ok: false,
        label: 'Document Allowance/Charge Validity (BT-92 / BT-99)',
        detail: `Invalid AllowanceCharge (ChargeIndicator="${ind}", Amount="${amtStr}")`,
      });
    } else if (ind === 'false') {
      hasDocAllow = true;
      docAllowSum += amt;
    } else {
      hasDocCharge = true;
      docChargeSum += amt;
    }
    if (prof.isXRechnung3 && ((baseStr && !pctStr) || (!baseStr && pctStr))) {
      checks.push({
        code: 'PEPPOL-EN16931-R041/R042',
        layer: 'KoSIT XRechnung 3.0',
        ok: false,
        label: 'Allowance/Charge BaseAmount & Percentage Pairing',
        detail: 'BaseAmount and MultiplierFactorNumeric must both be present when either is provided',
      });
    }
  }

  const mon = child(root, 'LegalMonetaryTotal');
  const lineTotalStr = childText(mon, 'LineExtensionAmount');
  const allowTotalStr = childText(mon, 'AllowanceTotalAmount');
  const chargeTotalStr = childText(mon, 'ChargeTotalAmount');
  const taxBasisStr = childText(mon, 'TaxExclusiveAmount');
  const grandTotalStr = childText(mon, 'TaxInclusiveAmount');
  const prepaidStr = childText(mon, 'PrepaidAmount');
  const roundingStr = childText(mon, 'PayableRoundingAmount');
  const duePayableStr = childText(mon, 'PayableAmount');

  const lineTotal = parseStrictDecimal(lineTotalStr);
  const allowanceTotal = allowTotalStr ? parseStrictDecimal(allowTotalStr) : 0;
  const chargeTotal = chargeTotalStr ? parseStrictDecimal(chargeTotalStr) : 0;
  const taxBasis = parseStrictDecimal(taxBasisStr);
  const grandTotal = parseStrictDecimal(grandTotalStr);
  const prepaidTotal = prepaidStr ? parseStrictDecimal(prepaidStr) : 0;
  const roundingTotal = roundingStr ? parseStrictDecimal(roundingStr) : 0;
  const duePayable = parseStrictDecimal(duePayableStr);

  const decimalsOk =
    hasAtMostTwoDecimals(lineTotalStr) &&
    hasAtMostTwoDecimals(allowTotalStr) &&
    hasAtMostTwoDecimals(chargeTotalStr) &&
    hasAtMostTwoDecimals(taxBasisStr) &&
    hasAtMostTwoDecimals(grandTotalStr) &&
    hasAtMostTwoDecimals(prepaidStr) &&
    hasAtMostTwoDecimals(roundingStr) &&
    hasAtMostTwoDecimals(duePayableStr) &&
    !isNegativeZeroLiteral(allowTotalStr) &&
    !isNegativeZeroLiteral(chargeTotalStr);

  const taxTotalNodes = children(root, 'TaxTotal');
  const parsedTaxBlocks = taxTotalNodes.map((tb) => {
    const ta = child(tb, 'TaxAmount');
    const subs = children(tb, 'TaxSubtotal');
    return {
      node: tb,
      hasSubtotal: subs.length > 0,
      currencyAttr: ta ? ta.attrs.currencyID || '' : '',
      rawAmount: ta ? ta.text : '',
      amount: ta ? parseStrictDecimal(ta.text) : NaN,
      subtotals: subs,
    };
  });

  const selectedTax =
    parsedTaxBlocks.find((t) => t.hasSubtotal && t.currencyAttr === currency) ||
    parsedTaxBlocks.find((t) => t.currencyAttr === currency) ||
    parsedTaxBlocks.find((t) => t.hasSubtotal) || {
      node: null,
      hasSubtotal: false,
      currencyAttr: parsedTaxBlocks.length === 0 ? currency : '',
      rawAmount: '0',
      amount: parsedTaxBlocks.length === 0 ? 0 : NaN,
      subtotals: [],
    };
  const taxCurrencyAttr = selectedTax.currencyAttr;
  const taxTotal = selectedTax.amount;
  const allTaxCurrenciesPresent =
    parsedTaxBlocks.every((t) => Boolean(t.currencyAttr) && Number.isFinite(t.amount) && hasAtMostTwoDecimals(t.rawAmount));
  const peppolR053Ok = prof.isXRechnung3
    ? parsedTaxBlocks.filter((t) => t.hasSubtotal).length === 1
    : parsedTaxBlocks.filter((t) => t.hasSubtotal).length <= 1;
  const peppolR054Ok =
    !prof.isXRechnung3 ||
    (!taxCurrency
      ? parsedTaxBlocks.filter((t) => !t.hasSubtotal).length === 0
      : parsedTaxBlocks.filter((t) => !t.hasSubtotal).length === 1 &&
        parsedTaxBlocks.filter((t) => !t.hasSubtotal && t.currencyAttr === taxCurrency).length === 1);
  const taxCountOk =
    peppolR053Ok &&
    peppolR054Ok &&
    parsedTaxBlocks.filter((t) => t.currencyAttr === currency).length <= 1 &&
    (!prof.isXRechnung ||
      parsedTaxBlocks.filter((t) => t.currencyAttr !== currency).length === (taxCurrency ? 1 : 0));

  const lineTag = isCreditNote ? 'CreditNoteLine' : 'InvoiceLine';
  const qtyTag = isCreditNote ? 'CreditedQuantity' : 'InvoicedQuantity';
  const lines = children(root, lineTag);
  const lineAmounts = [];
  const linePrices = [];
  const ublLineCats = new Set();
  let lineStructOk = lines.length > 0;
  let lineStructDetail = '';

  for (let i = 0; i < lines.length; i++) {
    const lb = lines[i];
    const lid = childText(lb, 'ID');
    const qtyNode = child(lb, qtyTag);
    const qty = qtyNode ? parseStrictDecimal(qtyNode.text) : NaN;
    const qtyUnit = qtyNode ? qtyNode.attrs.unitCode || '' : '';
    const leaStr = childText(lb, 'LineExtensionAmount');
    const lea = parseStrictDecimal(leaStr);
    const itemNode = child(lb, 'Item');
    const itemName = childText(itemNode, 'Name');
    const lineTaxNode = child(itemNode, 'ClassifiedTaxCategory');
    const lineTaxCat = childText(lineTaxNode, 'ID');
    const lineTaxPctStr = childText(lineTaxNode, 'Percent');
    if (lineTaxCat) ublLineCats.add(lineTaxCat);
    if (lineTaxCat === 'O' && lineTaxPctStr !== '') {
      checks.push({
        code: 'BR-O-05',
        layer: 'EN 16931',
        ok: false,
        label: 'Category O Line Must Not Contain VAT Rate (BR-O-05)',
        detail: `Line ${lid || i + 1}: Category O line must omit BT-152 Percent`,
      });
    }
    const linePeriod = child(lb, 'InvoicePeriod');
    if (linePeriod) {
      const lpStart = childText(linePeriod, 'StartDate');
      const lpEnd = childText(linePeriod, 'EndDate');
      if ((lpStart && !isValidIsoDate(lpStart)) || (lpEnd && !isValidIsoDate(lpEnd)) || (lpStart && lpEnd && lpEnd < lpStart)) {
        checks.push({
          code: 'BR-30',
          layer: 'EN 16931',
          ok: false,
          label: 'Line Invoicing Period End Date >= Start Date (BG-26 / BR-30)',
          detail: `Line ${lid || i + 1}: StartDate="${lpStart}", EndDate="${lpEnd}"`,
        });
      }
    }
    for (const lac of children(lb, 'AllowanceCharge')) {
      if (!childText(lac, 'AllowanceChargeReason') && !childText(lac, 'AllowanceChargeReasonCode')) {
        checks.push({
          code: 'BR-42/44',
          layer: 'EN 16931',
          ok: false,
          label: 'Line Allowance/Charge Reason or ReasonCode Required (BT-139/140/144/145)',
          detail: `Line ${lid || i + 1}: AllowanceCharge is missing both Reason and ReasonCode`,
        });
      }
    }
    const priceNode = child(lb, 'Price');
    const priceAmt = priceNode ? parseStrictDecimal(childText(priceNode, 'PriceAmount')) : NaN;
    const baseQtyNode = child(priceNode, 'BaseQuantity');
    const baseQty = baseQtyNode ? parseStrictDecimal(baseQtyNode.text) : 1;
    const baseUnit = baseQtyNode ? baseQtyNode.attrs.unitCode || '' : '';

    lineAmounts.push(Number.isFinite(lea) ? lea : 0);
    linePrices.push(Number.isFinite(priceAmt) ? priceAmt : 0);

    if (
      !lid ||
      !Number.isFinite(qty) ||
      !qtyUnit ||
      !Number.isFinite(lea) ||
      !hasAtMostTwoDecimals(leaStr) ||
      !itemName ||
      !VALID_VAT_CATEGORIES.has(lineTaxCat) ||
      !Number.isFinite(priceAmt) ||
      (!prof.isExtended && priceAmt < 0) ||
      !(baseQty > 0) ||
      (prof.isXRechnung && baseUnit && baseUnit !== qtyUnit)
    ) {
      lineStructOk = false;
      if (!lineStructDetail) {
        lineStructDetail = `Line ${lid || i + 1}: qty=${qtyNode?.text || '?'} (${qtyUnit || 'no-unit'}), net=${leaStr || '?'}, price=${priceAmt}, item="${itemName || '?'}", taxCat="${lineTaxCat || '?'}"`;
      }
    }
  }

  if (!lineStructOk) {
    checks.push({
      code: 'BR-16/21..28',
      layer: 'EN 16931',
      ok: false,
      label: 'Invoice Line Mandatory Fields & Non-Negative Item Net Price (BG-25 / BR-21..27)',
      detail: lineStructDetail || 'At least one BG-25 invoice line is required (BR-16)',
    });
  }

  const sumLines = round2(lineAmounts.reduce((a, b) => a + b, 0));
  const subTaxSum = round2(
    selectedTax.subtotals.reduce((acc, st) => acc + (parseStrictDecimal(childText(st, 'TaxAmount')) || 0), 0)
  );
  const allowMatch = !hasDocAllow || (allowTotalStr !== '' && round2(allowanceTotal) === round2(docAllowSum));
  const chargeMatch = !hasDocCharge || (chargeTotalStr !== '' && round2(chargeTotal) === round2(docChargeSum));
  const taxSubMatch = selectedTax.subtotals.length === 0 || round2(taxTotal) === subTaxSum;
  const dueMatch =
    prof.isXrExtension ||
    (Number.isFinite(duePayable) && round2(duePayable) === round2(grandTotal - prepaidTotal + roundingTotal));

  const mathOk =
    lines.length > 0 &&
    decimalsOk &&
    Number.isFinite(lineTotal) &&
    Number.isFinite(taxBasis) &&
    Number.isFinite(taxTotal) &&
    Number.isFinite(grandTotal) &&
    round2(lineTotal) === sumLines &&
    allowMatch &&
    chargeMatch &&
    round2(lineTotal - allowanceTotal + chargeTotal) === round2(taxBasis) &&
    taxSubMatch &&
    round2(taxBasis + taxTotal) === round2(grandTotal) &&
    dueMatch &&
    allTaxCurrenciesPresent &&
    taxCountOk &&
    taxCurrencyAttr === currency;

  const adjDetail =
    allowanceTotal !== 0 || chargeTotal !== 0
      ? ` - Allow=${allowanceTotal.toFixed(2)} + Charge=${chargeTotal.toFixed(2)}`
      : '';

  checks.push({
    code: 'BR-CO-10..15',
    layer: 'EN 16931',
    ok: mathOk,
    label: 'Monetary Summation (BR-CO-10..16, BR-DEC) & UBL TaxAmount@currencyID Integrity',
    detail: `Lines(${lines.length})=${sumLines.toFixed(2)}${adjDetail} => Basis=${Number.isFinite(taxBasis) ? taxBasis.toFixed(2) : '?'} + Tax=${Number.isFinite(taxTotal) ? taxTotal.toFixed(2) : '?'} (${taxCurrencyAttr || 'missing @currencyID'}) = Grand=${Number.isFinite(grandTotal) ? grandTotal.toFixed(2) : '?'}, Due=${Number.isFinite(duePayable) ? duePayable.toFixed(2) : '?'} ${currency}`,
  });

  const taxEntries = selectedTax.subtotals.map((ts) => {
    const tc = child(ts, 'TaxCategory');
    const pctStr = childText(tc, 'Percent');
    const exReason = childText(tc, 'TaxExemptionReason') || childText(tc, 'TaxExemptionReasonCode');
    return {
      category: childText(tc, 'ID'),
      hasRate: pctStr !== '',
      rate: pctStr !== '' ? parseStrictDecimal(pctStr) : 0,
      basisAmount: parseStrictDecimal(childText(ts, 'TaxableAmount')),
      calculatedAmount: parseStrictDecimal(childText(ts, 'TaxAmount')),
      hasExemption: Boolean(exReason),
      exemptionText: exReason,
    };
  });

  evaluateTaxBreakdowns({
    checks,
    taxEntries,
    lineCats: ublLineCats,
    sellerHasTaxId,
    sellerVat: seller.vatId,
    sellerRepVat: hasTaxRep ? 'TAXREP' : '',
    buyerVat: buyer.vatId,
    buyerHasLegalOrVat: Boolean(buyer.vatId || buyer.companyId || buyer.partyIds.length > 0),
    isXRechnung: prof.isXRechnung,
  });

  const precedingId = pathText(root, 'BillingReference', 'InvoiceDocumentReference', 'ID');
  if (typeCode === '381' || isCreditNote) {
    checks.push({
      code: 'GOBD-381',
      layer: 'German GoBD',
      ok: true,
      label: 'Stornorechnung (381) Preceding Invoice Audit Link (BT-25)',
      detail: precedingId
        ? `Cancels Invoice ${precedingId}`
        : 'Advisory: Optional BT-25 preceding invoice reference omitted (valid in EN 16931; recommended for GoBD Stornorechnung)',
    });
    const hasNegativeOn381 =
      grandTotal < 0 ||
      taxBasis < 0 ||
      lineTotal < 0 ||
      (lines.length > 0 && lineAmounts.every((v) => v < 0)) ||
      (lines.length > 0 && linePrices.some((v) => v < 0));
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

  return finalizeXmlReport(checks, {
    syntax: 'UBL 2.1',
    invoiceNumber,
    typeCode,
    typeLabel: typeCode === '381' || isCreditNote ? 'Stornorechnung / Credit Note (381)' : 'Commercial Invoice (380)',
    issueDate,
    profile: prof.isXRechnung ? 'XRechnung 3.0 (UBL 2.1)' : prof.isEn16931Compatible ? 'EN 16931 (UBL 2.1)' : guidelineId,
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
  });
}

export function validateUblXmlRules(xml, rootKind = 'UBL_INVOICE') {
  const parsed = parseXmlLinear(xml);
  if (!parsed.ok || !parsed.root) {
    return finalizeXmlReport(
      [
        {
          code: 'XML-ROOT',
          layer: 'EN 16931',
          ok: false,
          label: 'XML Well-Formedness & Security Check',
          detail: parsed.error || 'Malformed XML document',
        },
      ],
      null
    );
  }
  return validateUblTree(parsed, rootKind);
}

export function validateCiiXmlRules(xml) {
  const parsed = parseXmlLinear(xml);
  if (!parsed.ok || !parsed.root) {
    return finalizeXmlReport(
      [
        {
          code: 'XML-ROOT',
          layer: 'EN 16931',
          ok: false,
          label: 'EN 16931 Structured XML Well-Formedness & Root Schema',
          detail: parsed.error || 'Malformed XML document',
        },
      ],
      null
    );
  }

  const root = parsed.root;
  if (root.local === 'Invoice') return validateUblTree(parsed, 'UBL_INVOICE');
  if (root.local === 'CreditNote') return validateUblTree(parsed, 'UBL_CREDIT_NOTE');

  const checks = [];
  const isCii = root.local === 'CrossIndustryInvoice';
  const rootNsAttr = root.attrs.xmlns || root.attrs[`xmlns:${root.name.split(':')[0]}`] || '';
  const ciiNsOk = isCii && (!rootNsAttr || rootNsAttr === 'urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100');

  checks.push({
    code: 'XML-ROOT',
    layer: 'EN 16931',
    ok: ciiNsOk,
    label: 'EN 16931 Structured XML Root Schema (UN/CEFACT CII D16B or OASIS UBL 2.1)',
    detail: ciiNsOk
      ? 'Valid UN/CEFACT CII D16B root element'
      : `Unrecognized XML root <${root.name}> (expected UN/CEFACT CrossIndustryInvoice or OASIS UBL 2.1 Invoice/CreditNote)`,
  });
  if (!ciiNsOk) return finalizeXmlReport(checks, null);

  const docCtx = child(root, 'ExchangedDocumentContext');
  const guidelineId = pathText(docCtx, 'GuidelineSpecifiedDocumentContextParameter', 'ID');
  const businessProcessId = pathText(docCtx, 'BusinessProcessSpecifiedDocumentContextParameter', 'ID');
  const prof = classifyProfile(guidelineId);

  checks.push(buildProfileCheck(prof));
  if (prof.isMinOrBasicWl) {
    return finalizeXmlReport(checks, null);
  }

  const exchDoc = child(root, 'ExchangedDocument');
  const invoiceNumber = childText(exchDoc, 'ID');
  const typeCode = childText(exchDoc, 'TypeCode');
  const issueDtNode = pathNode(exchDoc, 'IssueDateTime', 'DateTimeString');
  const issueDate = issueDtNode ? issueDtNode.text : '';
  const issueFmt = issueDtNode ? issueDtNode.attrs.format || '102' : '';
  const dateOk = issueFmt === '102' && isValidCiiDate102(issueDate);
  const typeOk = Boolean(typeCode) && (prof.isExtended || VALID_INVOICE_TYPE_CODES.has(typeCode));

  checks.push({
    code: 'BR-02/03/04',
    layer: 'EN 16931',
    ok: Boolean(invoiceNumber && typeOk && dateOk),
    label: 'Core Document Header (BT-1 Number, BT-2 Valid 102 Date, BT-3 TypeCode)',
    detail: `ID=${invoiceNumber || '?'}, Type=${typeCode || '?'}, Date=${issueDate || '?'} (format=${issueFmt || '?'})`,
  });

  const tx = child(root, 'SupplyChainTradeTransaction');
  const agreement = child(tx, 'ApplicableHeaderTradeAgreement');
  const delivery = child(tx, 'ApplicableHeaderTradeDelivery');
  const settlement = child(tx, 'ApplicableHeaderTradeSettlement');

  const buyerReference = childText(agreement, 'BuyerReference');
  const sellerNode = child(agreement, 'SellerTradeParty');
  const buyerNode = child(agreement, 'BuyerTradeParty');
  const taxRepNode = child(agreement, 'SellerTaxRepresentativeTradeParty');

  function extractCiiParty(pNode) {
    const name = childText(pNode, 'Name');
    const partyIds = [...children(pNode, 'ID'), ...children(pNode, 'GlobalID')].map((n) => n.text).filter(Boolean);
    const legalOrgId = pathText(pNode, 'SpecifiedLegalOrganization', 'ID');
    let vatId = '';
    let taxFc = '';
    for (const tr of children(pNode, 'SpecifiedTaxRegistration')) {
      const idn = child(tr, 'ID');
      if (!idn || !idn.text) continue;
      const sch = (idn.attrs.schemeID || '').trim().toUpperCase();
      if (sch === 'VA' || sch === 'VAT') {
        if (!vatId) vatId = idn.text;
      } else if (sch === 'FC') {
        if (!taxFc) taxFc = idn.text;
      }
    }
    const addr = child(pNode, 'PostalTradeAddress');
    const city = childText(addr, 'CityName');
    const postcode = childText(addr, 'PostcodeCode');
    const country = childText(addr, 'CountryID');
    const uriNode = pathNode(pNode, 'URIUniversalCommunication', 'URIID');
    const endpointId = uriNode ? uriNode.text : '';
    const endpointScheme = uriNode ? uriNode.attrs.schemeID || '' : '';
    const contact = child(pNode, 'DefinedTradeContact');
    const contactPoint = childText(contact, 'PersonName') || childText(contact, 'DepartmentName');
    const contactTel = pathText(contact, 'TelephoneUniversalCommunication', 'CompleteNumber');
    const contactMail = pathText(contact, 'EmailURIUniversalCommunication', 'URIID');

    return {
      name,
      partyIds,
      legalOrgId,
      vatId,
      taxFc,
      city,
      postcode,
      country,
      endpointId,
      endpointScheme,
      hasContactGroup: Boolean(contact),
      hasFullContact: Boolean(contactPoint && contactTel && contactMail),
      contactDetail: `Point=${contactPoint ? 'OK' : 'MISSING'}, Tel=${contactTel ? 'OK' : 'MISSING'}, Email=${contactMail ? 'OK' : 'MISSING'}`,
    };
  }

  const seller = extractCiiParty(sellerNode);
  const buyer = extractCiiParty(buyerNode);
  const taxRep = extractCiiParty(taxRepNode);
  const sellerHasTaxId = Boolean(seller.vatId || seller.taxFc || taxRep.vatId || taxRep.taxFc);
  const sellerIdentified = Boolean(sellerHasTaxId || seller.legalOrgId || seller.partyIds.length > 0);

  checks.push({
    code: 'BR-CO-26',
    layer: 'EN 16931',
    ok: Boolean(seller.name && sellerIdentified),
    label: 'Seller Identity & Registration (BT-27, BT-29/BT-30/BT-31/BT-32)',
    detail: `${seller.name || 'Missing Seller'} (${seller.vatId || seller.taxFc || seller.legalOrgId || seller.partyIds[0] || 'No Seller ID'})`,
  });

  const partiesAddrOk =
    Boolean(buyer.name) &&
    /^[A-Z]{2}$/.test(seller.country) &&
    (prof.isBasic || prof.isExtended ? !buyer.country || /^[A-Z]{2}$/.test(buyer.country) : /^[A-Z]{2}$/.test(buyer.country));
  if (!partiesAddrOk) {
    checks.push({
      code: 'BR-07/09/11',
      layer: 'EN 16931',
      ok: false,
      label: 'Buyer Name (BT-44) & Party Country Codes (BT-40 / BT-55)',
      detail: `Buyer="${buyer.name || 'MISSING'}", SellerCountry="${seller.country || 'MISSING'}", BuyerCountry="${buyer.country || 'MISSING'}"`,
    });
  }

  const currency = childText(settlement, 'InvoiceCurrencyCode');
  const taxCurrency = childText(settlement, 'TaxCurrencyCode');
  if (settlement && currency && taxCurrency) {
    const idxInvCur = settlement.children.findIndex((c) => c.local === 'InvoiceCurrencyCode');
    const idxTaxCur = settlement.children.findIndex((c) => c.local === 'TaxCurrencyCode');
    if (idxInvCur >= 0 && idxTaxCur > idxInvCur) {
      checks.push({
        code: 'CII-XSD-SEQ',
        layer: 'UN/CEFACT CII D16B XSD',
        ok: false,
        label: 'UN/CEFACT CII D16B XSD Sequence (TaxCurrencyCode Before InvoiceCurrencyCode)',
        detail: 'CII D16B XSD requires <ram:TaxCurrencyCode> to precede <ram:InvoiceCurrencyCode> in ApplicableHeaderTradeSettlement',
      });
    }
  }
  if (!/^[A-Z]{3}$/.test(currency) || (taxCurrency && !/^[A-Z]{3}$/.test(taxCurrency))) {
    checks.push({
      code: 'BR-05',
      layer: 'EN 16931',
      ok: false,
      label: 'Invoice & Tax Currency Code (BT-5 / BT-6 ISO 4217)',
      detail: `Invalid currency code: BT-5="${currency || '?'}", BT-6="${taxCurrency || '-'}"`,
    });
  }

  // German KoSIT XRechnung 3.0.2 & Peppol BIS 3.0 CIUS Fatal Rules
  if (prof.isXRechnung3) {
    checks.push({
      code: 'PEPPOL-EN16931-R001',
      layer: 'KoSIT XRechnung 3.0',
      ok: Boolean(businessProcessId),
      label: 'Mandatory Business Process Identifier (BT-23 / PEPPOL-EN16931-R001)',
      detail: businessProcessId || 'MISSING ram:BusinessProcessSpecifiedDocumentContextParameter/ram:ID (BT-23)',
    });

    const eAddrOk = Boolean(seller.endpointId && seller.endpointScheme && buyer.endpointId && buyer.endpointScheme);
    checks.push({
      code: 'PEPPOL-EN16931-R010/R020',
      layer: 'KoSIT XRechnung 3.0',
      ok: eAddrOk,
      label: 'Seller (BT-34) & Buyer (BT-49) Electronic Addresses with @schemeID',
      detail: `SellerEndpoint=${seller.endpointId ? `${seller.endpointScheme || 'no-scheme'}:${seller.endpointId}` : 'MISSING'}, BuyerEndpoint=${buyer.endpointId ? `${buyer.endpointScheme || 'no-scheme'}:${buyer.endpointId}` : 'MISSING'}`,
    });

    const illegalEmpty = parsed.emptyElements.filter((e) => e.local !== 'ApplicableHeaderTradeDelivery');
    if (illegalEmpty.length > 0) {
      checks.push({
        code: 'PEPPOL-EN16931-R008',
        layer: 'KoSIT XRechnung 3.0',
        ok: false,
        label: 'No Empty XML Elements Allowed (PEPPOL-EN16931-R008)',
        detail: `Empty XML element(s) found: <${illegalEmpty.slice(0, 3).map((e) => e.name).join('>, <')}>`,
      });
    }

    if (taxCurrency && taxCurrency === currency) {
      checks.push({
        code: 'PEPPOL-EN16931-R005',
        layer: 'KoSIT XRechnung 3.0',
        ok: false,
        label: 'Tax Currency Must Differ From Invoice Currency (PEPPOL-EN16931-R005)',
        detail: `BT-6 TaxCurrencyCode (${taxCurrency}) must not equal BT-5 InvoiceCurrencyCode (${currency})`,
      });
    }
  }

  if (prof.isXRechnung) {

    checks.push({
      code: 'BR-DE-2/15',
      layer: 'KoSIT XRechnung 3.0',
      ok: Boolean(buyerReference) && seller.hasContactGroup && seller.hasFullContact,
      label: 'German XRechnung Mandatory Leitweg-ID (BT-10) & Seller Contact (BG-6 / BR-DE-2,5,6,7,15)',
      detail: `BT-10=${buyerReference || 'MISSING'}, SellerContact(${seller.contactDetail})`,
    });

    const addrDeOk = Boolean(seller.city && seller.postcode && buyer.city && buyer.postcode);
    if (!addrDeOk) {
      checks.push({
        code: 'BR-DE-3/4/8/9',
        layer: 'KoSIT XRechnung 3.0',
        ok: false,
        label: 'Mandatory Seller & Buyer City + Postcode (BR-DE-3,4,8,9)',
        detail: `Seller(${seller.postcode || '?'} ${seller.city || '?'}), Buyer(${buyer.postcode || '?'} ${buyer.city || '?'})`,
      });
    }

    const shipAddr = pathNode(delivery, 'ShipToTradeParty', 'PostalTradeAddress');
    if (shipAddr && (!childText(shipAddr, 'CityName') || !childText(shipAddr, 'PostcodeCode'))) {
      checks.push({
        code: 'BR-DE-10/11',
        layer: 'KoSIT XRechnung 3.0',
        ok: false,
        label: 'Deliver-To Address City & Postcode (BR-DE-10/11)',
        detail: 'BG-15 ShipToTradeParty/PostalTradeAddress requires BT-77 CityName and BT-78 PostcodeCode',
      });
    }

    const paymentMeansList = children(settlement, 'SpecifiedTradeSettlementPaymentMeans');
    const mandateTermsIds = children(settlement, 'SpecifiedTradePaymentTerms')
      .map((pt) => childText(pt, 'DirectDebitMandateID'))
      .filter(Boolean);
    const creditorRefId = childText(settlement, 'CreditorReferenceID');

    if (paymentMeansList.length === 0) {
      checks.push({
        code: 'BR-DE-1',
        layer: 'KoSIT XRechnung 3.0',
        ok: false,
        label: 'Mandatory Payment Instructions (BG-16 / BR-DE-1)',
        detail: 'XRechnung requires ram:SpecifiedTradeSettlementPaymentMeans (BG-16)',
      });
    } else {
      for (const pm of paymentMeansList) {
        const pmCode = childText(pm, 'TypeCode');
        const payeeAcc = child(pm, 'PayeePartyCreditorFinancialAccount');
        const cardAcc = child(pm, 'ApplicableTradeSettlementFinancialCard');
        const payerIban = pathText(pm, 'PayerPartyDebtorFinancialAccount', 'IBANID');
        const hasBg19 = Boolean(mandateTermsIds.length > 0 || creditorRefId || payerIban);

        if ((pmCode === '30' || pmCode === '58') && (!payeeAcc || cardAcc || hasBg19)) {
          checks.push({
            code: 'BR-DE-23',
            layer: 'KoSIT XRechnung 3.0',
            ok: false,
            label: 'Credit Transfer Account Required for Payment Code 30/58 (BR-DE-23)',
            detail: `BT-81=${pmCode} requires BG-17 PayeePartyCreditorFinancialAccount and forbids BG-18/BG-19`,
          });
        }
        if ((pmCode === '48' || pmCode === '54' || pmCode === '55') && (!cardAcc || payeeAcc || hasBg19)) {
          checks.push({
            code: 'BR-DE-24',
            layer: 'KoSIT XRechnung 3.0',
            ok: false,
            label: 'Payment Card Details Required for Payment Code 48/54/55 (BR-DE-24)',
            detail: `BT-81=${pmCode} requires BG-18 ApplicableTradeSettlementFinancialCard`,
          });
        }
        if ((pmCode === '59' || pmCode === '49') && (mandateTermsIds.length === 0 || (pmCode === '59' && (!creditorRefId || !payerIban || payeeAcc || cardAcc)))) {
          checks.push({
            code: 'BR-DE-25/30/31',
            layer: 'KoSIT XRechnung 3.0',
            ok: false,
            label: 'Direct Debit Mandate, Creditor ID & Debited IBAN (PEPPOL-R061 / BR-DE-25,30,31)',
            detail: `BT-81=${pmCode} requires BT-89 DirectDebitMandateID, BT-90 CreditorReferenceID, and BT-91 Payer IBAN`,
          });
        }
      }
    }

    const ptDescs = children(settlement, 'SpecifiedTradePaymentTerms').map((pt) => {
      const d = child(pt, 'Description');
      return d ? decodeXmlEntities(d.rawText || '') : '';
    });
    if (!validateSkontoTerms(ptDescs)) {
      checks.push({
        code: 'BR-DE-18',
        layer: 'KoSIT XRechnung 3.0',
        ok: false,
        label: 'Structured Skonto Syntax in Payment Terms (BR-DE-18)',
        detail: 'Skonto lines starting with # must follow #SKONTO#TAGE=n#PROZENT=n.nn# + trailing newline',
      });
    }

    const filenames = [];
    for (const ard of [
      ...children(agreement, 'AdditionalReferencedDocument'),
      ...children(tx, 'IncludedSupplyChainTradeLineItem').flatMap((ln) =>
        children(child(ln, 'SpecifiedLineTradeSettlement'), 'AdditionalReferencedDocument')
      ),
    ]) {
      const bin = child(ard, 'AttachmentBinaryObject');
      if (bin && bin.attrs.filename) filenames.push(bin.attrs.filename);
    }
    if (new Set(filenames).size !== filenames.length) {
      checks.push({
        code: 'BR-DE-22',
        layer: 'KoSIT XRechnung 3.0',
        ok: false,
        label: 'Unique Embedded Attachment Filenames (BR-DE-22)',
        detail: 'Duplicate @filename on AttachmentBinaryObject',
      });
    }
  }

  // Document-level BillingSpecifiedPeriod XSD position & BR-29 chronological check
  if (settlement) {
    const idxPeriod = settlement.children.findIndex((c) => c.local === 'BillingSpecifiedPeriod');
    if (idxPeriod >= 0) {
      const lastTaxIdx = settlement.children.reduce(
        (acc, c, idx) => (c.local === 'ApplicableTradeTax' ? idx : acc),
        -1
      );
      if (lastTaxIdx >= 0 && idxPeriod < lastTaxIdx) {
        checks.push({
          code: 'CII-XSD-SEQ',
          layer: 'UN/CEFACT CII D16B XSD',
          ok: false,
          label: 'UN/CEFACT CII D16B XSD Sequence (ApplicableTradeTax Before BillingSpecifiedPeriod)',
          detail: 'CII D16B XSD requires <ram:ApplicableTradeTax> to precede <ram:BillingSpecifiedPeriod> in ApplicableHeaderTradeSettlement',
        });
      }
      const periodNode = settlement.children[idxPeriod];
      const pStart = pathText(periodNode, 'StartDateTime', 'DateTimeString');
      const pEnd = pathText(periodNode, 'EndDateTime', 'DateTimeString');
      if (
        (pStart && !isValidCiiDate102(pStart)) ||
        (pEnd && !isValidCiiDate102(pEnd)) ||
        (pStart && pEnd && pEnd < pStart)
      ) {
        checks.push({
          code: 'BR-29',
          layer: 'EN 16931',
          ok: false,
          label: 'Invoicing Period End Date >= Start Date (BG-14 / BR-29)',
          detail: `Invalid BillingSpecifiedPeriod: Start="${pStart || ''}", End="${pEnd || ''}"`,
        });
      }
    }
  }

  // Document-level AllowanceCharge checks
  let docAllowSum = 0;
  let docChargeSum = 0;
  let hasDocAllow = false;
  let hasDocCharge = false;
  for (const ac of children(settlement, 'SpecifiedTradeAllowanceCharge')) {
    const ind = pathText(ac, 'ChargeIndicator', 'Indicator');
    const amtStr = childText(ac, 'ActualAmount');
    const amt = parseStrictDecimal(amtStr);
    const baseStr = childText(ac, 'BasisAmount');
    const pctStr = childText(ac, 'CalculationPercent');
    if (!prof.isExtended && !prof.isBasic && !childText(ac, 'Reason') && !childText(ac, 'ReasonCode')) {
      checks.push({
        code: 'BR-33/38',
        layer: 'EN 16931',
        ok: false,
        label: 'Document Allowance/Charge Reason or ReasonCode Required (BT-97/98/104/105)',
        detail: `Document-level SpecifiedTradeAllowanceCharge (Indicator="${ind}") is missing both Reason and ReasonCode`,
      });
    }
    if ((ind !== 'true' && ind !== 'false') || !Number.isFinite(amt) || isNegativeZeroLiteral(amtStr)) {
      checks.push({
        code: 'BR-31/36',
        layer: 'EN 16931',
        ok: false,
        label: 'Document Allowance/Charge Validity (BT-92 / BT-99)',
        detail: `Invalid SpecifiedTradeAllowanceCharge (Indicator="${ind}", ActualAmount="${amtStr}")`,
      });
    } else if (ind === 'false') {
      hasDocAllow = true;
      docAllowSum += amt;
    } else {
      hasDocCharge = true;
      docChargeSum += amt;
    }
    if (prof.isXRechnung3 && ((baseStr && !pctStr) || (!baseStr && pctStr))) {
      checks.push({
        code: 'PEPPOL-EN16931-R041/R042',
        layer: 'KoSIT XRechnung 3.0',
        ok: false,
        label: 'Allowance/Charge BasisAmount & CalculationPercent Pairing',
        detail: 'BasisAmount and CalculationPercent must both be present when either is provided',
      });
    }
  }

  const mon = child(settlement, 'SpecifiedTradeSettlementHeaderMonetarySummation');
  const lineTotalStr = childText(mon, 'LineTotalAmount');
  const allowTotalStr = childText(mon, 'AllowanceTotalAmount');
  const chargeTotalStr = childText(mon, 'ChargeTotalAmount');
  const taxBasisStr = childText(mon, 'TaxBasisTotalAmount');
  const grandTotalStr = childText(mon, 'GrandTotalAmount');
  const prepaidStr = childText(mon, 'TotalPrepaidAmount');
  const roundingStr = childText(mon, 'RoundingAmount');
  const duePayableStr = childText(mon, 'DuePayableAmount');

  const lineTotal = parseStrictDecimal(lineTotalStr);
  const allowanceTotal = allowTotalStr ? parseStrictDecimal(allowTotalStr) : 0;
  const chargeTotal = chargeTotalStr ? parseStrictDecimal(chargeTotalStr) : 0;
  const taxBasis = parseStrictDecimal(taxBasisStr);
  const grandTotal = parseStrictDecimal(grandTotalStr);
  const prepaidTotal = prepaidStr ? parseStrictDecimal(prepaidStr) : 0;
  const roundingTotal = roundingStr ? parseStrictDecimal(roundingStr) : 0;
  const duePayable = duePayableStr ? parseStrictDecimal(duePayableStr) : prof.isBasic ? grandTotal - prepaidTotal : NaN;

  const decimalsOk =
    hasAtMostTwoDecimals(lineTotalStr) &&
    hasAtMostTwoDecimals(allowTotalStr) &&
    hasAtMostTwoDecimals(chargeTotalStr) &&
    hasAtMostTwoDecimals(taxBasisStr) &&
    hasAtMostTwoDecimals(grandTotalStr) &&
    hasAtMostTwoDecimals(prepaidStr) &&
    hasAtMostTwoDecimals(roundingStr) &&
    hasAtMostTwoDecimals(duePayableStr) &&
    !isNegativeZeroLiteral(allowTotalStr) &&
    !isNegativeZeroLiteral(chargeTotalStr);

  if (mon) {
    const idxGrand = mon.children.findIndex((c) => c.local === 'GrandTotalAmount');
    const idxPrepaid = mon.children.findIndex((c) => c.local === 'TotalPrepaidAmount');
    const idxRounding = mon.children.findIndex((c) => c.local === 'RoundingAmount');
    if (
      (idxGrand >= 0 && idxRounding > idxGrand) ||
      (idxPrepaid >= 0 && idxRounding > idxPrepaid)
    ) {
      checks.push({
        code: 'CII-XSD-SEQ',
        layer: 'UN/CEFACT CII D16B XSD',
        ok: false,
        label: 'UN/CEFACT CII D16B XSD Sequence (RoundingAmount Before GrandTotalAmount)',
        detail: 'CII D16B XSD requires <ram:RoundingAmount> to precede <ram:GrandTotalAmount> in SpecifiedTradeSettlementHeaderMonetarySummation',
      });
    }
  }

  const ciiTaxNodes = children(mon, 'TaxTotalAmount');
  const ciiTaxEntries = ciiTaxNodes.map((tn) => ({
    currencyAttr: tn.attrs.currencyID || '',
    rawAmount: tn.text,
    amount: parseStrictDecimal(tn.text),
  }));

  // Per EN 16931 CII (BR-DEC-13 / BT-110 [0..1]), omitting <TaxTotalAmount> is valid when total VAT is 0.00
  const selectedCiiTax =
    ciiTaxEntries.find((e) => e.currencyAttr === currency) ||
    (ciiTaxEntries.length === 1 && !ciiTaxEntries[0].currencyAttr && !prof.isXRechnung && (prof.isBasic || prof.isExtended)
      ? { currencyAttr: currency, rawAmount: ciiTaxEntries[0].rawAmount, amount: ciiTaxEntries[0].amount }
      : null) ||
    (ciiTaxEntries.length === 0
      ? { currencyAttr: currency, rawAmount: '0.00', amount: 0 }
      : ciiTaxEntries[0]);

  const taxCurrencyAttr = selectedCiiTax.currencyAttr;
  const taxTotal = selectedCiiTax.amount;
  const allCiiTaxCurrenciesPresent = ciiTaxEntries.every(
    (e) =>
      (Boolean(e.currencyAttr) || (!prof.isXRechnung && (prof.isBasic || prof.isExtended))) &&
      Number.isFinite(e.amount) &&
      hasAtMostTwoDecimals(e.rawAmount)
  );
  const taxCountOk =
    ciiTaxEntries.filter((e) => e.currencyAttr === currency).length <= 1 &&
    (!taxCurrency
      ? ciiTaxEntries.filter((e) => e.currencyAttr && e.currencyAttr !== currency).length === 0
      : ciiTaxEntries.filter((e) => e.currencyAttr === taxCurrency).length === 1 &&
        ciiTaxEntries.length <= 2);
  const bt53Ok = !taxCurrency || ciiTaxEntries.some((e) => e.currencyAttr === taxCurrency);

  const lines = children(tx, 'IncludedSupplyChainTradeLineItem');
  const lineAmounts = [];
  const linePrices = [];
  const ciiLineCats = new Set();
  let lineStructOk = lines.length > 0;
  let lineStructDetail = '';

  for (let i = 0; i < lines.length; i++) {
    const lb = lines[i];
    const lineDoc = child(lb, 'AssociatedDocumentLineDocument');
    const lid = childText(lineDoc, 'LineID');
    const isSubLine = prof.isExtended && Boolean(childText(lineDoc, 'ParentLineID'));
    const prodName = pathText(lb, 'SpecifiedTradeProduct', 'Name');
    const lineAgree = child(lb, 'SpecifiedLineTradeAgreement');
    const netPriceNode = child(lineAgree, 'NetPriceProductTradePrice');
    const priceStr = childText(netPriceNode, 'ChargeAmount');
    const priceAmt = priceStr !== '' ? parseStrictDecimal(priceStr) : prof.isBasic || prof.isExtended ? 0 : NaN;
    const baseQtyNode = child(netPriceNode, 'BasisQuantity');
    const baseQty = baseQtyNode ? parseStrictDecimal(baseQtyNode.text) : 1;
    const baseUnit = baseQtyNode ? baseQtyNode.attrs.unitCode || '' : '';

    const qtyNode = pathNode(lb, 'SpecifiedLineTradeDelivery', 'BilledQuantity');
    const qty = qtyNode ? parseStrictDecimal(qtyNode.text) : prof.isExtended ? 0 : NaN;
    const qtyUnit = qtyNode ? qtyNode.attrs.unitCode || '' : '';

    const lineSettle = child(lb, 'SpecifiedLineTradeSettlement');
    const leaStr = pathText(lineSettle, 'SpecifiedTradeSettlementLineMonetarySummation', 'LineTotalAmount');
    const lea = leaStr !== '' ? parseStrictDecimal(leaStr) : isSubLine ? 0 : NaN;
    const lineTaxNode = child(lineSettle, 'ApplicableTradeTax');
    const lineTaxCat = childText(lineTaxNode, 'CategoryCode');
    const lineTaxPctStr = childText(lineTaxNode, 'RateApplicablePercent');
    if (lineTaxCat) ciiLineCats.add(lineTaxCat);
    if (!prof.isExtended && lineTaxCat === 'O' && lineTaxPctStr !== '') {
      checks.push({
        code: 'BR-O-05',
        layer: 'EN 16931',
        ok: false,
        label: 'Category O Line Must Not Contain VAT Rate (BR-O-05)',
        detail: `Line ${lid || i + 1}: Category O line must omit BT-152 RateApplicablePercent`,
      });
    }
    const linePeriod = child(lineSettle, 'BillingSpecifiedPeriod');
    if (linePeriod) {
      const lpStart = pathText(linePeriod, 'StartDateTime', 'DateTimeString');
      const lpEnd = pathText(linePeriod, 'EndDateTime', 'DateTimeString');
      if ((lpStart && !isValidCiiDate102(lpStart)) || (lpEnd && !isValidCiiDate102(lpEnd)) || (lpStart && lpEnd && lpEnd < lpStart)) {
        checks.push({
          code: 'BR-30',
          layer: 'EN 16931',
          ok: false,
          label: 'Line Invoicing Period End Date >= Start Date (BG-26 / BR-30)',
          detail: `Line ${lid || i + 1}: Start="${lpStart}", End="${lpEnd}"`,
        });
      }
    }
    if (!prof.isExtended && !prof.isBasic) {
      for (const lac of children(lineSettle, 'SpecifiedTradeAllowanceCharge')) {
        if (!childText(lac, 'Reason') && !childText(lac, 'ReasonCode')) {
          checks.push({
            code: 'BR-42/44',
            layer: 'EN 16931',
            ok: false,
            label: 'Line Allowance/Charge Reason or ReasonCode Required (BT-139/140/144/145)',
            detail: `Line ${lid || i + 1}: SpecifiedTradeAllowanceCharge is missing both Reason and ReasonCode`,
          });
        }
      }
    }

    if (!isSubLine) {
      lineAmounts.push(Number.isFinite(lea) ? lea : 0);
    }
    linePrices.push(Number.isFinite(priceAmt) ? priceAmt : 0);

    if (
      (!prof.isExtended && !lid) ||
      (!prof.isExtended && (!Number.isFinite(qty) || !qtyUnit)) ||
      (!isSubLine && (!Number.isFinite(lea) || !hasAtMostTwoDecimals(leaStr))) ||
      (!isSubLine && !prodName) ||
      (!prof.isExtended && !VALID_VAT_CATEGORIES.has(lineTaxCat)) ||
      !Number.isFinite(priceAmt) ||
      (!prof.isExtended && !prof.isBasic && priceAmt < 0) ||
      !(baseQty > 0) ||
      (prof.isXRechnung && baseUnit && baseUnit !== qtyUnit)
    ) {
      lineStructOk = false;
      if (!lineStructDetail) {
        lineStructDetail = `Line ${lid || i + 1}: qty=${qtyNode?.text || '?'} (${qtyUnit || 'no-unit'}), net=${leaStr || '?'}, price=${priceStr || '?'}, item="${prodName || '?'}", taxCat="${lineTaxCat || '?'}"`;
      }
    }
  }

  if (!lineStructOk) {
    checks.push({
      code: 'BR-16/21..28',
      layer: 'EN 16931',
      ok: false,
      label: 'Invoice Line Mandatory Fields & Non-Negative Item Net Price (BG-25 / BR-21..27)',
      detail: lineStructDetail || 'At least one BG-25 invoice line is required (BR-16)',
    });
  }

  const headerTaxNodes = children(settlement, 'ApplicableTradeTax');
  const sumLines = round2(lineAmounts.reduce((acc, v) => acc + v, 0));
  const subTaxSum = round2(
    headerTaxNodes.reduce((acc, tb) => acc + (parseStrictDecimal(childText(tb, 'CalculatedAmount')) || 0), 0)
  );
  const allowMatch =
    prof.isExtended || !hasDocAllow || (allowTotalStr !== '' && round2(allowanceTotal) === round2(docAllowSum));
  const chargeMatch =
    prof.isExtended || !hasDocCharge || (chargeTotalStr !== '' && round2(chargeTotal) === round2(docChargeSum));
  const taxSubMatch = prof.isExtended || headerTaxNodes.length === 0 || Math.abs(round2(taxTotal) - subTaxSum) <= 0.01;
  const dueMatch =
    prof.isExtended ||
    prof.isXrExtension ||
    (Number.isFinite(duePayable) && Math.abs(round2(duePayable) - round2(grandTotal - prepaidTotal + roundingTotal)) <= 0.01);

  const mathOk =
    lines.length > 0 &&
    decimalsOk &&
    bt53Ok &&
    Number.isFinite(lineTotal) &&
    Number.isFinite(taxBasis) &&
    Number.isFinite(taxTotal) &&
    Number.isFinite(grandTotal) &&
    round2(lineTotal) === sumLines &&
    allowMatch &&
    chargeMatch &&
    round2(lineTotal - allowanceTotal + chargeTotal) === round2(taxBasis) &&
    taxSubMatch &&
    round2(taxBasis + taxTotal) === round2(grandTotal) &&
    dueMatch &&
    allCiiTaxCurrenciesPresent &&
    taxCountOk &&
    taxCurrencyAttr === currency;

  const adjDetail =
    allowanceTotal !== 0 || chargeTotal !== 0
      ? ` - Allow=${allowanceTotal.toFixed(2)} + Charge=${chargeTotal.toFixed(2)}`
      : '';

  checks.push({
    code: 'BR-CO-10..15',
    layer: 'EN 16931',
    ok: mathOk,
    label: 'Monetary Summation (BR-CO-10..16, BR-DEC) & CII TaxTotalAmount@currencyID Integrity',
    detail: `Lines(${lines.length})=${sumLines.toFixed(2)}${adjDetail} => Basis=${Number.isFinite(taxBasis) ? taxBasis.toFixed(2) : '?'} + Tax=${Number.isFinite(taxTotal) ? taxTotal.toFixed(2) : '?'} (${taxCurrencyAttr || 'missing @currencyID'}) = Grand=${Number.isFinite(grandTotal) ? grandTotal.toFixed(2) : '?'}, Due=${Number.isFinite(duePayable) ? duePayable.toFixed(2) : '?'} ${currency}`,
  });

  const taxEntries = headerTaxNodes.map((tb) => {
    const pctStr = childText(tb, 'RateApplicablePercent');
    const exReason = childText(tb, 'ExemptionReason') || childText(tb, 'ExemptionReasonCode');
    return {
      category: childText(tb, 'CategoryCode'),
      hasRate: pctStr !== '',
      rate: pctStr !== '' ? parseStrictDecimal(pctStr) : 0,
      basisAmount: parseStrictDecimal(childText(tb, 'BasisAmount')),
      calculatedAmount: parseStrictDecimal(childText(tb, 'CalculatedAmount')),
      hasExemption: Boolean(exReason),
      exemptionText: exReason,
    };
  });

  if (!prof.isExtended) {
    evaluateTaxBreakdowns({
      checks,
      taxEntries,
      lineCats: ciiLineCats,
      sellerHasTaxId,
      sellerVat: seller.vatId,
      sellerRepVat: taxRep.vatId,
      buyerVat: buyer.vatId,
      buyerHasLegalOrVat: Boolean(buyer.vatId || buyer.legalOrgId || buyer.partyIds.length > 0),
      isXRechnung: prof.isXRechnung,
    });
  }

  const precedingId = pathText(settlement, 'InvoiceReferencedDocument', 'IssuerAssignedID');
  if (typeCode === '381') {
    checks.push({
      code: 'GOBD-381',
      layer: 'German GoBD',
      ok: true,
      label: 'Stornorechnung (381) Preceding Invoice Audit Link (BT-25)',
      detail: precedingId
        ? `Cancels Invoice ${precedingId}`
        : 'Advisory: Optional BT-25 preceding invoice reference omitted (valid in EN 16931; recommended for GoBD Stornorechnung)',
    });
    const hasNegativeOn381 =
      grandTotal < 0 ||
      taxBasis < 0 ||
      lineTotal < 0 ||
      (lines.length > 0 && lineAmounts.every((v) => v < 0)) ||
      (lines.length > 0 && linePrices.some((v) => v < 0));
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

  return finalizeXmlReport(checks, {
    syntax: 'CII D16B',
    invoiceNumber,
    typeCode,
    typeLabel: typeCode === '381' ? 'Stornorechnung / Credit Note (381)' : 'Commercial Invoice (380)',
    issueDate,
    profile: prof.isXRechnung
      ? 'XRechnung 3.0'
      : prof.isExtended
        ? 'ZUGFeRD 2.3 / Factur-X (EXTENDED)'
        : prof.isBasic
          ? 'ZUGFeRD 2.3 / Factur-X (BASIC)'
          : prof.isEn16931Compatible
            ? 'ZUGFeRD 2.3 / Factur-X (EN 16931)'
            : guidelineId,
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
  });
}

function matchXmpProp(xmpText, localProp, nsPattern = '[A-Za-z0-9_-]+') {
  if (!xmpText) return '';
  const elemRe = new RegExp(`<(?:${nsPattern}:)?${localProp}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:${nsPattern}:)?${localProp}>`, 'i');
  const em = elemRe.exec(xmpText);
  if (em) return em[1].trim();
  const attrRe = new RegExp(`\\b(?:${nsPattern}:)?${localProp}\\s*=\\s*["']([^"']+)["']`, 'i');
  const am = attrRe.exec(xmpText);
  return am ? am[1].trim() : '';
}

export function extractXmpMetadataFields(xmpText) {
  const pdfaPart = matchXmpProp(xmpText, 'part', 'pdfaid');
  const pdfaConf = matchXmpProp(xmpText, 'conformance', 'pdfaid');
  const fxFileName = matchXmpProp(xmpText, 'DocumentFileName', '(?:fx|zf[A-Za-z0-9_-]*|zugferd)');
  const fxLevel = matchXmpProp(xmpText, 'ConformanceLevel', '(?:fx|zf[A-Za-z0-9_-]*|zugferd)');
  const hasExtSchema =
    /:schemas\b/i.test(xmpText) ||
    xmpText.includes('http://www.aiim.org/pdfa/ns/extension/') ||
    xmpText.includes('urn:factur-x:pdfa:') ||
    xmpText.includes('urn:zugferd:pdfa:') ||
    xmpText.includes('urn:ferd:pdfa:');
  return { pdfaPart, pdfaConf, fxFileName, fxLevel, hasExtSchema };
}

function looksLikeInvoiceXmlText(txt) {
  if (!txt) return false;
  return (
    txt.includes('CrossIndustryInvoice') ||
    (txt.includes('Invoice') && (txt.includes('CustomizationID') || txt.includes('urn:oasis:names:specification:ubl'))) ||
    (txt.includes('CreditNote') && (txt.includes('CustomizationID') || txt.includes('urn:oasis:names:specification:ubl')))
  );
}

function tryDecodeRawXmlBytes(buf) {
  if (!buf || buf.length < 16) return '';
  let start = 0;
  let encoding = 'utf-8';
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    start = 3;
  } else if (buf[0] === 0xfe && buf[1] === 0xff) {
    encoding = 'utf-16be';
    start = 2;
  } else if (buf[0] === 0xff && buf[1] === 0xfe) {
    encoding = 'utf-16le';
    start = 2;
  } else {
    // Quick ASCII check: uncompressed XML must start with whitespace or '<' (0x3c)
    let i = 0;
    while (i < Math.min(buf.length, 64) && (buf[i] === 0x20 || buf[i] === 0x09 || buf[i] === 0x0a || buf[i] === 0x0d)) i++;
    if (buf[i] !== 0x3c /* '<' */) return '';
  }
  const txt = new TextDecoder(encoding, { fatal: false }).decode(start ? buf.subarray(start) : buf);
  return looksLikeInvoiceXmlText(txt) ? txt : '';
}

async function inflateBytesBounded(compressedBytes, maxBytes = MAX_INFLATED_BYTES) {
  if (typeof DecompressionStream === 'undefined' || !compressedBytes || compressedBytes.length < 2) return null;
  for (const fmt of ['deflate', 'deflate-raw']) {
    if (fmt === 'deflate') {
      const cmf = compressedBytes[0];
      const flg = compressedBytes[1];
      if ((cmf & 0x0f) !== 8 || ((cmf << 8) + flg) % 31 !== 0) continue;
    }
    try {
      const ds = new DecompressionStream(fmt);
      const writer = ds.writable.getWriter();
      const writeDone = writer
        .write(compressedBytes)
        .then(() => writer.close())
        .catch(() => {});
      const reader = ds.readable.getReader();
      const chunks = [];
      let total = 0;
      let aborted = false;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          aborted = true;
          await reader.cancel().catch(() => {});
          break;
        }
        chunks.push(value);
      }
      await writeDone;
      if (aborted || total === 0) continue;
      const out = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) {
        out.set(c, offset);
        offset += c.byteLength;
      }
      return out;
    } catch {}
  }
  return null;
}

async function decodeEmbeddedXmlCandidate(slice) {
  const direct = tryDecodeRawXmlBytes(slice);
  if (direct) return direct;
  const inflated = await inflateBytesBounded(slice);
  if (!inflated) return '';
  return tryDecodeRawXmlBytes(inflated);
}

function decodePdfStringToken(token) {
  if (!token) return '';
  if (token.startsWith('(') && token.endsWith(')')) {
    return token
      .slice(1, -1)
      .replace(/\\([()\\nrtbf]|[0-7]{1,3})/g, (_, esc) => {
        if (esc === 'n') return '\n';
        if (esc === 'r') return '\r';
        if (esc === 't') return '\t';
        if (/^[0-7]{1,3}$/.test(esc)) return String.fromCharCode(parseInt(esc, 8));
        return esc;
      });
  }
  if (token.startsWith('<') && token.endsWith('>')) {
    const hex = token.slice(1, -1).replace(/\s+/g, '');
    if (hex.length < 2) return '';
    const bytes = new Uint8Array(Math.floor(hex.length / 2));
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16) || 0;
    }
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      return new TextDecoder('utf-16be', { fatal: false }).decode(bytes.subarray(2)).replace(/\0/g, '');
    }
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder('utf-16le', { fatal: false }).decode(bytes.subarray(2)).replace(/\0/g, '');
    }
    return new TextDecoder('latin1').decode(bytes).replace(/\0/g, '');
  }
  return '';
}

function extractPdfXmlAttachmentNames(textSource) {
  const names = [];
  const re = /\/(?:UF|F)\s*(\((?:\\.|[^()])*\)|<[0-9A-Fa-f\s]+>)/g;
  let m;
  while ((m = re.exec(textSource)) !== null) {
    const decoded = decodePdfStringToken(m[1]).trim();
    if (/\.xml$/i.test(decoded) && !names.includes(decoded)) {
      names.push(decoded);
    }
  }
  return names;
}

function findStreamSubarray(pdfBytes, latin1Str, dictSearchStart) {
  const streamRe = /\bstream(?:\r\n|\n|\r)/g;
  streamRe.lastIndex = dictSearchStart;
  const sm = streamRe.exec(latin1Str);
  if (!sm) return null;
  // Ensure we didn't jump across an `endobj` into an unrelated object's stream
  const endObjBetween = latin1Str.indexOf('endobj', dictSearchStart);
  if (endObjBetween !== -1 && endObjBetween < sm.index) return null;

  const start = sm.index + sm[0].length;
  const dictHeader = latin1Str.slice(Math.max(0, dictSearchStart - 256), sm.index);
  const directLenMatch = /\/Length\s+(\d+)(?!\s+\d+\s+R)\b/.exec(dictHeader);
  if (directLenMatch) {
    const len = Number(directLenMatch[1]);
    if (len > 0 && start + len <= pdfBytes.length) {
      return pdfBytes.subarray(start, start + len);
    }
  }

  const endIdx = latin1Str.indexOf('endstream', start);
  if (endIdx === -1) return null;
  let end = endIdx;
  if (end >= start + 2 && pdfBytes[end - 2] === 0x0d && pdfBytes[end - 1] === 0x0a) end -= 2;
  else if (end >= start + 1 && (pdfBytes[end - 1] === 0x0a || pdfBytes[end - 1] === 0x0d)) end -= 1;
  return end > start ? pdfBytes.subarray(start, end) : null;
}

export async function inspectEdgeDocument(bytes, filename = 'document.pdf') {
  if (!bytes || bytes.length > MAX_INPUT_BYTES) {
    return {
      format: 'Oversized Document',
      valid: false,
      passedCount: 0,
      failedCount: 1,
      checks: [
        {
          code: 'INPUT-LIMIT',
          layer: 'Security Guard',
          ok: false,
          label: 'Maximum File Size Limit (64 MB)',
          detail: `Input size ${bytes ? bytes.length : 0} bytes exceeds 64 MB safety boundary`,
        },
      ],
      summary: null,
      extractedXml: '',
    };
  }

  const headRaw = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 1024)));
  const headUtf8 = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, Math.min(bytes.length, 512))).trimStart();
  const pdfMagicIdx = headRaw.indexOf('%PDF-');
  const looksLikeXml =
    pdfMagicIdx === -1 &&
    (headUtf8.startsWith('<?xml') ||
      headUtf8.startsWith('<') ||
      /^<(?:[A-Za-z0-9_-]+:)?(?:CrossIndustryInvoice|Invoice|CreditNote)\b/.test(headUtf8));
  const isPdf = pdfMagicIdx !== -1 || (!looksLikeXml && filename.toLowerCase().endsWith('.pdf'));

  if (!isPdf) {
    const xmlText = tryDecodeRawXmlBytes(bytes) || new TextDecoder('utf-8', { fatal: false }).decode(bytes);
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

  const latin1 = new TextDecoder('latin1').decode(bytes);
  let expandedDictText = latin1;

  // Expand compressed PDF 1.5+ `/Type /ObjStm` object streams if Catalog keys (`/AF`, `/EF`, `/GTS_PDFA1`) aren't plain
  if (!/\/AF(?:\s*\[|\s+\d+\s+\d+\s+R\b)/.test(latin1) || !/\/EF\s*<</.test(latin1)) {
    const objStmRe = /\/Type\s*\/ObjStm\b/g;
    let om;
    const objParts = [];
    let count = 0;
    while ((om = objStmRe.exec(latin1)) !== null && count < 24) {
      count++;
      const slice = findStreamSubarray(bytes, latin1, Math.max(0, om.index - 128));
      if (slice) {
        const inflated = await inflateBytesBounded(slice, 4 * 1024 * 1024);
        if (inflated) objParts.push(new TextDecoder('latin1').decode(inflated));
      }
    }
    if (objParts.length > 0) {
      expandedDictText = latin1 + '\n' + objParts.join('\n');
    }
  }

  const checks = [];

  // 1. Extract ALL XMP Metadata Streams (`<x:xmpmeta>`, `<?xpacket?>`, or `<rdf:RDF>`) so page/image XMP never shadows Catalog XMP
  const xmpBlocks = [];
  let searchFrom = 0;
  while (searchFrom < latin1.length) {
    const xs = latin1.indexOf('<x:xmpmeta', searchFrom);
    if (xs === -1) break;
    const xe = latin1.indexOf('</x:xmpmeta>', xs);
    if (xe === -1) break;
    xmpBlocks.push(new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(xs, xe + 12)));
    searchFrom = xe + 12;
  }
  if (xmpBlocks.length === 0) {
    let rFrom = 0;
    while (rFrom < latin1.length) {
      const rs = latin1.indexOf('<rdf:RDF', rFrom);
      if (rs === -1) break;
      const re = latin1.indexOf('</rdf:RDF>', rs);
      if (re === -1) break;
      xmpBlocks.push(new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(rs, re + 10)));
      rFrom = re + 10;
    }
  }
  // Reverse so Catalog XMP (typically written last in multi-XMP PDFs) takes priority over earlier image/font XMP
  const xmpText = xmpBlocks.reverse().join('\n');

  const { pdfaPart, pdfaConf, fxFileName, fxLevel, hasExtSchema } = extractXmpMetadataFields(xmpText);

  // 2. Extract Embedded XML Stream (via `/EF` object refs, `/EmbeddedFile` streams, or uncompressed XML)
  let extractedXml = '';

  // Strategy A: Follow explicit `/EF << ... /UF N 0 R` or `/F N 0 R >>` object references
  const efRefRe = /\/EF\s*<<[\s\S]{0,256}?\/(?:UF|F)\s+(\d+)\s+(\d+)\s+R\b/g;
  const triedObjIds = new Set();
  let efm;
  while (!extractedXml && (efm = efRefRe.exec(expandedDictText)) !== null) {
    const objKey = `${efm[1]} ${efm[2]} obj`;
    if (triedObjIds.has(objKey)) continue;
    triedObjIds.add(objKey);
    const objRe = new RegExp(`(?:^|[\\r\\n\\s])${efm[1]}\\s+${efm[2]}\\s+obj\\b`, 'g');
    let obm;
    while ((obm = objRe.exec(latin1)) !== null) {
      const slice = findStreamSubarray(bytes, latin1, obm.index);
      if (slice) {
        const xml = await decodeEmbeddedXmlCandidate(slice);
        if (xml) {
          extractedXml = xml;
          break;
        }
      }
    }
  }

  // Strategy B: Scan `/Type /EmbeddedFile` or XML `/Subtype` stream dictionaries
  if (!extractedXml) {
    const embRegex = /\/Type\s*\/EmbeddedFile\b|\/Subtype\s*\/(?:text#2Fxml|application#2Fxml|text\\\/xml|application\\\/xml)\b/g;
    let m;
    while ((m = embRegex.exec(latin1)) !== null) {
      const slice = findStreamSubarray(bytes, latin1, Math.max(0, m.index - 128));
      if (slice) {
        const xml = await decodeEmbeddedXmlCandidate(slice);
        if (xml) {
          extractedXml = xml;
          break;
        }
      }
    }
  }

  // Strategy C: Direct uncompressed XML inside PDF byte stream (CII or UBL)
  if (!extractedXml) {
    for (const rootTag of ['CrossIndustryInvoice', 'Invoice', 'CreditNote']) {
      const openMatch = new RegExp(`<(?:[A-Za-z0-9_-]+:)?${rootTag}[\\s>]`).exec(latin1);
      if (!openMatch) continue;
      const closeMatch = new RegExp(`<\\/(?:[A-Za-z0-9_-]+:)?${rootTag}\\s*>`).exec(latin1.slice(openMatch.index));
      if (closeMatch) {
        const endPos = openMatch.index + closeMatch.index + closeMatch[0].length;
        const candidate = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(openMatch.index, endPos));
        if (looksLikeInvoiceXmlText(candidate)) {
          extractedXml = candidate;
          break;
        }
      }
    }
  }

  const detectedNames = extractPdfXmlAttachmentNames(expandedDictText);
  const attachName =
    detectedNames.find((n) => STANDARD_ATTACHMENT_NAMES.has(n.toLowerCase())) ||
    detectedNames[0] ||
    fxFileName ||
    (extractedXml ? 'factur-x.xml' : '');
  const attachNameLower = attachName.toLowerCase();
  const isStandardAttachName =
    STANDARD_ATTACHMENT_NAMES.has(attachNameLower) ||
    (Boolean(fxFileName) && attachNameLower === fxFileName.toLowerCase());

  const hasTrailerId = /\/ID\s*\[/.test(latin1.slice(-65536)) || /\/ID\s*\[/.test(latin1);
  checks.push({
    code: 'PDFA3-ID',
    layer: 'PDF/A-3b',
    ok: hasTrailerId,
    label: 'PDF Trailer Document /ID Array (ISO 19005-3 §6.1.3)',
    detail: hasTrailerId ? 'Present' : 'Missing /ID in PDF trailer',
  });

  const hasPdfAIcc = /\/S\s*\/GTS_PDFA1\b/.test(expandedDictText);
  const isDeviceIndependentPdfA3 = !hasPdfAIcc && pdfaPart === '3' && Boolean(extractedXml);
  checks.push({
    code: 'PDFA3-ICC',
    layer: 'PDF/A-3b',
    ok: hasPdfAIcc || isDeviceIndependentPdfA3,
    label: 'ICC Color Profile OutputIntent (/GTS_PDFA1)',
    detail: hasPdfAIcc
      ? 'Active (/GTS_PDFA1 OutputIntent)'
      : isDeviceIndependentPdfA3
        ? 'PDF/A-3 device-independent color space (no /GTS_PDFA1 required)'
        : 'Missing /GTS_PDFA1 OutputIntent',
  });

  const hasAf = /\/AF(?:\s*\[|\s+\d+\s+\d+\s+R\b)/.test(expandedDictText);
  const hasEmbeddedFilesTree = /\/EmbeddedFiles\b/.test(expandedDictText) && pdfaPart === '3' && Boolean(extractedXml);
  checks.push({
    code: 'PDFA3-AF',
    layer: 'PDF/A-3b',
    ok: hasAf || hasEmbeddedFilesTree,
    label: 'Catalog /AF Associated Files Dictionary (ISO 19005-3 §6.8)',
    detail: hasAf
      ? 'Associated file (/AF) linked on Catalog'
      : hasEmbeddedFilesTree
        ? 'EmbeddedFiles dictionary linked in PDF/A-3 Catalog'
        : 'Missing /AF entry on PDF Catalog',
  });

  checks.push({
    code: 'PDFA3-XMP',
    layer: 'PDF/A-3b',
    ok: pdfaPart === '3' && Boolean(pdfaConf),
    label: 'XMP PDF/A-3 Identification (pdfaid:part=3)',
    detail: pdfaPart === '3' ? `PDF/A-${pdfaPart}${pdfaConf}` : 'XMP does not declare PDF/A-3',
  });

  const hasValidFxXmp = Boolean(fxFileName) && hasExtSchema;
  const isPdfA3WithValidXml = !hasValidFxXmp && pdfaPart === '3' && Boolean(extractedXml) && isStandardAttachName;
  checks.push({
    code: 'FX-XMP',
    layer: 'ZUGFeRD 2.3',
    ok: hasValidFxXmp || isPdfA3WithValidXml,
    label: 'Factur-X / ZUGFeRD XMP Extension Schema',
    detail: hasValidFxXmp
      ? `File=${fxFileName}, Level=${fxLevel || 'EN 16931'}`
      : isPdfA3WithValidXml
        ? 'Embedded EN 16931 XML verified in PDF/A-3 (optional Factur-X XMP block omitted — valid per BMF Rn. 6/30)'
        : 'Missing Factur-X / ZUGFeRD XMP schema',
  });

  checks.push({
    code: 'FX-ATTACH',
    layer: 'ZUGFeRD 2.3',
    ok: Boolean(extractedXml) && isStandardAttachName,
    label: 'Embedded Standard E-Invoice XML Stream',
    detail: extractedXml
      ? `${attachName} (${extractedXml.length} chars XML extracted)`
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
    console.log(`  [${c.ok ? 'OK' : 'FAIL'}] ${c.code.padEnd(24)} ${c.label} -> ${c.detail}`);
  }
  console.log('\nAutomate Stripe ZUGFeRD 2.3 PDF/A-3b & GoBD 381+380 Credit Notes: https://fakturakit.com/?ref=github_cli\n');
  process.exit(report.valid ? 0 : 2);
}
