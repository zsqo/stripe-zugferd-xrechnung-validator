# Stripe ZUGFeRD 2.3.2 (PDF/A-3b) & XRechnung 3.0.2 Validator + Official Test Vectors (Germany Jan 1, 2027 Mandate)

Zero-dependency JavaScript/Node.js/Edge validator CLI (`validate-erechnung.mjs`) and **0-error official `veraPDF` + federal `KoSIT 1.6.3` verified reference files** for Germany's **January 1, 2027 *Wachstumschancengesetz* mandatory B2B structured e-invoice deadline**.

- **Live 15ms Browser Validator & EU VIES GoBD Sandbox (EN):** https://fakturakit.com/?ref=github
- **Kostenloser 15ms E-Rechnung Validator & GoBD-Sandbox (DE):** https://fakturakit.com/?ref=github&lang=de
- **Zero-OAuth Stripe `invoice.paid` Webhook Console (`/dashboard/`):** https://fakturakit.com/dashboard/?ref=github
- **100% Air-Gapped Offline Desktop Studio (2.7 MB Windows `.exe` / macOS / Docker):** https://fakturakit.com/api/download/offline-desktop?ref=github

---

## Why Default Stripe PDFs Fail in Germany Starting Jan 1, 2027

1. **Unstructured Visual PDFs Lose B2B VAT Validity:** German accounting suites (**DATEV Unternehmen online**, **SAP**, **Lexware**) require **CEN EN 16931** structured XML — either hybrid **ZUGFeRD 2.3.2 / Factur-X 1.07 (`ISO 19005-3 PDF/A-3b`)** with embedded `factur-x.xml`, or pure **KoSIT XRechnung 3.0.2** (mandatory for public-sector B2G orders with `BT-10` Modulo 97-10 `Leitweg-ID`).
2. **"Fake" PDF/A-3 Wrappers Fail `veraPDF`:** Many JS/Python wrappers attach an XML file to a regular PDF 1.7 without embedding a genuine **sRGB IEC61966-2.1 `/OutputIntent` (`/GTS_PDFA1`)**, Catalog `/AF` (*Associated Files*) array, PDF trailer `/ID`, or `pdfaExtension:schemas` XMP declarations for the `fx:*` Factur-X namespace.
3. **Editing Paid Invoices In-Place Violates German GoBD Audit Law:** When an EU B2B buyer forgets to enter their VAT ID (`USt-IdNr.`) at Stripe Checkout, overwriting the paid invoice breaks GoBD immutability. Compliance requires an atomic **TypeCode `381` Stornorechnung** referencing `BT-25` (original invoice number) + a sequential **TypeCode `380` Re-issue** (switching cross-border EU B2B buyers to `0% Category AE` Reverse Charge after live EU Commission **VIES** verification).

---

## Quickstart: Run the Zero-Dependency CLI Validator Locally (Node.js 20+)

No `npm install` or Java runtime required — uses Web-Standard `DecompressionStream('deflate')` to inspect PDF/A-3b binary streams and embedded UN/CEFACT CII D16B XML in ~1–15ms:

```bash
git clone https://github.com/zsqo/stripe-zugferd-xrechnung-validator.git
cd stripe-zugferd-xrechnung-validator

# Validate 19% German Domestic B2B SaaS ZUGFeRD 2.3.2 PDF/A-3b
node validate-erechnung.mjs 01-domestic-saas-zugferd23.pdf

# Validate 0% EU Cross-Border Reverse Charge (Category AE, Art. 196)
node validate-erechnung.mjs 02-reverse-charge-0pct-zugferd23.pdf

# Validate GoBD TypeCode 381 Stornorechnung + TypeCode 380 Re-issue Pair
node validate-erechnung.mjs 03a-gobd-stornorechnung-381.pdf
node validate-erechnung.mjs 03b-gobd-reissued-after-vat-edit-380.pdf

# Validate German Public-Sector KoSIT XRechnung 3.0.2 (with BT-10 Leitweg-ID)
node validate-erechnung.mjs 04-public-sector-xrechnung30.xml
```

---

## Official Reference Test Vectors Included

Every sample file in this repository passed **both** official German validation engines with **0 errors**:
- **Mustang-CLI `2.27.0`** (`veraPDF` ISO 19005-3 PDF/A-3b + CEN EN 16931 Schematron)
- **Federal KoSIT Validator `1.6.3`** (XRechnung `3.0.2` official configuration)

| File | Profile & TypeCode | Scenario Covered |
| :--- | :--- | :--- |
| `01-domestic-saas-zugferd23.pdf` / `.xml` | ZUGFeRD 2.3.2 (`380`) | German domestic B2B SaaS (`19%` standard VAT `S`, SEPA `BT-84` IBAN) |
| `02-reverse-charge-0pct-zugferd23.pdf` | ZUGFeRD 2.3.2 (`380`) | Cross-border EU B2B (`0%` Category `AE` Reverse Charge, dual VAT IDs + Art. 196 `BT-120`) |
| `03a-gobd-stornorechnung-381.pdf` | ZUGFeRD 2.3.2 (`381`) | GoBD Credit Note (*Stornorechnung*) linked to preceding invoice via `BT-25` |
| `03b-gobd-reissued-after-vat-edit-380.pdf` | ZUGFeRD 2.3.2 (`380`) | Sequential GoBD Re-issue after live EU VIES VAT ID amendment |
| `04-public-sector-xrechnung30.xml` | KoSIT XRechnung 3.0.2 (`380`) | German public authority / university order with `BT-10` `Leitweg-ID` (`04011000-1234512345-06`) & `BG-6` seller contact |

---

## Automating Stripe Billing & Offline DSGVO Workflows

Need production **ZUGFeRD 2.3.2 PDF/A-3b synthesis**, **automated buyer self-serve EU VIES + GoBD `381+380` amendment portals**, and **UTF-8 BOM DATEV `Buchungsstapel` CSV exports**?

- **Cloud SaaS (60-second Zero-OAuth Stripe `invoice.paid` Webhook):** [Open Cloud Merchant Console →](https://fakturakit.com/dashboard/?ref=github)
- **Offline Desktop Studio (100% Air-Gapped `127.0.0.1` · Visual XRechnung XML Reader & CSV Batch Converter):** [Download 2.7 MB `.zip` →](https://fakturakit.com/api/download/offline-desktop?ref=github)
- **Focused Guides & Live Tools:**
  - [German `Leitweg-ID` Modulo 97-10 Checksum Calculator](https://fakturakit.com/stripe-xrechnung-leitweg-id/?ref=github)
  - [Local In-Browser XRechnung `.xml` Visual Reader (DE)](https://fakturakit.com/xrechnung-xml-oeffnen-reader/?ref=github)
  - [GoBD `Stornorechnung` (`381 + 380`) vs. In-Place Invoice Editing](https://fakturakit.com/zenvoice-alternative-germany/?ref=github)


- **Updates & Release Notes:** [@FakturaKit on X](https://x.com/FakturaKit)
## License

MIT
