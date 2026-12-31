import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectErechnungDocument, validateCiiXmlRules } from '../validate-erechnung.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('All 7 reference ZUGFeRD 2.3 PDF/A-3b & XRechnung 3.0.2 (CII & UBL 2.1) fixtures pass', async () => {
  const fixtures = [
    '01-domestic-saas-zugferd23.pdf',
    '01-domestic-saas-zugferd23.xml',
    '02-reverse-charge-0pct-zugferd23.pdf',
    '03a-gobd-stornorechnung-381.pdf',
    '03b-gobd-reissued-after-vat-edit-380.pdf',
    '04-public-sector-xrechnung30.xml',
    '05-public-sector-xrechnung30-ubl21.xml',
  ];
  for (const f of fixtures) {
    const rep = await inspectErechnungDocument(new Uint8Array(readFileSync(join(ROOT, f))), f);
    assert.equal(rep.valid, true, `Expected ${f} to pass: ${JSON.stringify(rep.checks.filter((c) => !c.ok))}`);
  }
});

test('ZUGFeRD 2.x corpus container variants: indirect /AF ref, RDF-attribute XMP, UTF-16BE /UF hex filename, multi-XMP & uncompressed stream', async () => {
  const zfCiiXml = readFileSync(join(ROOT, '01-domestic-saas-zugferd23.xml'), 'utf8');
  const utf16HexName =
    'FEFF' +
    Array.from('ZUGFeRD-invoice.xml')
      .map((ch) => ch.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase())
      .join('');
  const corpusStylePdf = [
    '%PDF-1.7',
    '1 0 obj << /Type /Catalog /Pages 2 0 R /Metadata 4 0 R /AF 21 0 R /Names << /EmbeddedFiles << /Names [(ZUGFeRD-invoice.xml) 5 0 R] >> >> >> endobj',
    '3 0 obj << /Type /Metadata /Subtype /XML >>\nstream\n<x:xmpmeta><rdf:RDF><rdf:Description xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:CreatorTool="ImageXmp"/></rdf:RDF></x:xmpmeta>\nendstream\nendobj',
    '4 0 obj << /Type /Metadata /Subtype /XML >>\nstream\n<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/" pdfaid:part="3" pdfaid:conformance="B"/><rdf:Description rdf:about="" xmlns:pdfaExtension="http://www.aiim.org/pdfa/ns/extension/"><pdfaExtension:schemas/></rdf:Description><rdf:Description rdf:about="" xmlns:fx="urn:zugferd:pdfa:CrossIndustryDocument:invoice:2p0#" fx:DocumentFileName="ZUGFeRD-invoice.xml" fx:ConformanceLevel="EN 16931"/></rdf:RDF></x:xmpmeta>\nendstream\nendobj',
    `5 0 obj << /Type /Filespec /AFRelationship /Alternative /F (ZUGFeRD-invoice.xml) /UF <${utf16HexName}> /EF << /F 6 0 R /UF 6 0 R >> >> endobj`,
    `6 0 obj << /Type /EmbeddedFile /Subtype /text#2Fxml /Length ${Buffer.byteLength(zfCiiXml, 'utf8')} >>\nstream\n${zfCiiXml}\nendstream\nendobj`,
    '21 0 obj [ 5 0 R ] endobj',
    'trailer << /Root 1 0 R /ID [<0123456789ABCDEF><0123456789ABCDEF>] >>',
    '%%EOF',
  ].join('\n');

  const rep = await inspectErechnungDocument(new TextEncoder().encode(corpusStylePdf), 'zugferd-corpus-variant.pdf');
  assert.equal(rep.valid, true, `Corpus-style ZUGFeRD PDF must pass: ${JSON.stringify(rep.checks)}`);
});

test('KoSIT XRechnung 3.0.2 (BR-DE & PEPPOL-EN16931-R*) CII/UBL defects & EN 16931 edge rules', () => {
  const xrCii = readFileSync(join(ROOT, '04-public-sector-xrechnung30.xml'), 'utf8');
  const xrUbl = readFileSync(join(ROOT, '05-public-sector-xrechnung30-ubl21.xml'), 'utf8');

  const defects = [
    ['CII missing BT-23 (PEPPOL-R001)', xrCii.replace(/<ram:BusinessProcessSpecifiedDocumentContextParameter>[\s\S]*?<\/ram:BusinessProcessSpecifiedDocumentContextParameter>/, '')],
    ['UBL missing BT-23 (PEPPOL-R001)', xrUbl.replace(/<cbc:ProfileID>[\s\S]*?<\/cbc:ProfileID>/, '')],
    ['CII missing BT-49 (PEPPOL-R010)', xrCii.replace('<ram:URIID schemeID="EM">rechnungseingang@tu-musterstadt.de</ram:URIID>', '')],
    ['UBL missing BT-49 (PEPPOL-R010)', xrUbl.replace('<cbc:EndpointID schemeID="EM">rechnungseingang@bund.de</cbc:EndpointID>', '')],
    ['CII missing BG-16 (BR-DE-1)', xrCii.replace(/<ram:SpecifiedTradeSettlementPaymentMeans>[\s\S]*?<\/ram:SpecifiedTradeSettlementPaymentMeans>/, '')],
    ['UBL missing BG-16 (BR-DE-1)', xrUbl.replace(/<cac:PaymentMeans>[\s\S]*?<\/cac:PaymentMeans>/, '')],
    ['CII empty element (PEPPOL-R008)', xrCii.replace('</rsm:ExchangedDocument>', '<ram:IncludedNote/></rsm:ExchangedDocument>')],
    ['UBL empty element (PEPPOL-R008)', xrUbl.replace('</cbc:DueDate>', '</cbc:DueDate><cbc:Note/>')],
    ['Invalid calendar date 2027-02-29', xrUbl.replace('2027-01-05', '2027-02-29')],
    ['Negative zero -0.00 AllowanceTotalAmount', xrUbl.replace('<cbc:TaxExclusiveAmount', '<cbc:AllowanceTotalAmount currencyID="EUR">-0.00</cbc:AllowanceTotalAmount><cbc:TaxExclusiveAmount')],
    ['Tampered PayableAmount (BR-CO-16)', xrUbl.replace('<cbc:PayableAmount currencyID="EUR">595.00</cbc:PayableAmount>', '<cbc:PayableAmount currencyID="EUR">600.00</cbc:PayableAmount>')],
    ['XXE DOCTYPE declaration', '<!DOCTYPE inv [<!ENTITY a "b">]>' + xrUbl.replace('<?xml version="1.0" encoding="UTF-8"?>', '')],
    ['Truncated malformed XML', xrUbl.slice(0, -32)],
  ];
  for (const [label, mutated] of defects) {
    const rep = validateCiiXmlRules(mutated);
    assert.equal(rep.valid, false, `Defect "${label}" must be rejected`);
  }

  // Valid KoSIT UBL OrderReference empty <cbc:ID/> exemption (when SalesOrderID is provided)
  const validOrderRefUbl = xrUbl.replace(
    '<cac:AccountingSupplierParty>',
    '<cac:OrderReference><cbc:ID></cbc:ID><cbc:SalesOrderID>PO-2027</cbc:SalesOrderID></cac:OrderReference><cac:AccountingSupplierParty>'
  );
  assert.equal(validateCiiXmlRules(validOrderRefUbl).valid, true);
});

test('O(N) linear XML parser completes 2 MB invoice with 3,000 self-closing tags in < 250 ms (zero ReDoS)', () => {
  const xrUbl = readFileSync(join(ROOT, '05-public-sector-xrechnung30-ubl21.xml'), 'utf8');
  const oneLine = xrUbl.match(/<cac:InvoiceLine>[\s\S]*?<\/cac:InvoiceLine>/)[0];
  const bulkLines = Array.from({ length: 3000 }, (_, i) =>
    oneLine
      .replace('<cbc:ID>1</cbc:ID>', `<cbc:ID>${i + 1}</cbc:ID>`)
      .replace('<cac:Item>', '<cac:Item><cac:StandardItemIdentification><cbc:ID schemeID="0160" /></cac:StandardItemIdentification>')
      .replaceAll('500.00', '1.00')
  ).join('\n');
  const twoMbXml = xrUbl
    .replace(oneLine, bulkLines)
    .replaceAll('500.00', '3000.00')
    .replaceAll('95.00', '570.00')
    .replaceAll('595.00', '3570.00');

  const t0 = performance.now();
  const rep = validateCiiXmlRules(twoMbXml);
  const elapsed = performance.now() - t0;
  assert.equal(rep.valid, false);
  assert.ok(elapsed < 250, `Expected < 250 ms on 2 MB XML, took ${elapsed.toFixed(1)} ms`);
});
