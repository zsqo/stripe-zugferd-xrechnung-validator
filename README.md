# Stripe ZUGFeRD 2.3.2 (PDF/A-3b) & XRechnung 3.0.2 Validator, CLI & MCP Server (Germany Jan 1, 2027 Mandate)

[![Validate E-Rechnung Fixtures & GitHub Action](https://github.com/zsqo/stripe-zugferd-xrechnung-validator/actions/workflows/ci.yml/badge.svg)](https://github.com/zsqo/stripe-zugferd-xrechnung-validator/actions/workflows/ci.yml) [![Listed on mcpservers.org](https://mcpservers.org/badge.svg)](https://mcpservers.org/servers/zsqo/stripe-zugferd-xrechnung-validator) [![zsqo/stripe-zugferd-xrechnung-validator MCP server](https://glama.ai/mcp/servers/zsqo/stripe-zugferd-xrechnung-validator/badges/score.svg)](https://glama.ai/mcp/servers/zsqo/stripe-zugferd-xrechnung-validator)

Zero-dependency JavaScript/Node.js/Edge validator CLI (`validate-erechnung.mjs`), **Model Context Protocol (`MCP`) server (`mcp-server.mjs`)** for Claude Code / Cursor / VS Code / Windsurf, and **0-error official `veraPDF` + federal `KoSIT 1.6.3` verified reference files** for Germany's **January 1, 2027 *Wachstumschancengesetz* mandatory B2B structured e-invoice deadline**.

- **Live 15ms Browser Validator & EU VIES GoBD Sandbox (EN):** https://fakturakit.com/?ref=github
- **🇩🇪 Kostenloser 15ms E-Rechnung Validator & XRechnung-Reader (DE):** https://fakturakit.com/e-rechnung-validator-kostenlos/?ref=github_de&lang=de
- **Zero-OAuth Stripe `invoice.paid` Live Sandbox (0 EUR · No Email Required · Pre-loaded PDF/A-3b & DATEV CSV):** https://fakturakit.com/dashboard/?demo=1&ref=github_dash
- **100% Air-Gapped Offline Desktop Studio + CLI + MCP Pro (Free XML/PDF Reader · €89 one-time Perpetual `FK27` Key):**
  - **Windows Installer (Certum Authenticode-signed `.exe`):** https://fakturakit.com/api/download/offline-desktop?format=exe&ref=github_exe
  - **Portable Win / macOS / Linux / Docker (`2.7 MB .zip`):** https://fakturakit.com/api/download/offline-desktop?format=zip&ref=github_zip
  - **SHA-256 Checksums & Certum CA Thumbprint:** https://fakturakit.com/downloads/SHA256SUMS.txt
- **24-Second Walkthroughs (YouTube `@FakturaKit`):**
  - [Plain Stripe PDF vs. ZUGFeRD 2.3 & XRechnung 3.0 (15ms Check)](https://www.youtube.com/watch?v=gMjdHjYl_S4)
  - [Late EU VAT ID on Stripe: GoBD TypeCode 381 Storno + 380 Re-issue](https://www.youtube.com/watch?v=OOB86mIqYCk)
  - [🇩🇪 XRechnung XML öffnen & ZUGFeRD prüfen — Kostenloser 2,7 MB DSGVO Offline-Reader](https://www.youtube.com/watch?v=RS2PIganC4o)

---

## AI Coding Agent Integration (MCP Server for Claude Code, Cursor, VS Code, Windsurf)

LLMs routinely generate flat PDFs without `ISO 19005-3 PDF/A-3b` `/OutputIntents` sRGB ICC profiles, `/AF` attachment dictionaries, or `pdfaExtension:schemas` XMP headers. Connect this MCP server so your AI coding agent can **deterministically validate ZUGFeRD 2.3 / XRechnung 3.0.2 invoices, verify German B2G `Leitweg-ID` check digits, and query live EU VIES VAT status in <15ms**:

### Run Directly via `npx` (Zero Install)

```json
{
  "mcpServers": {
    "fakturakit": {
      "command": "npx",
      "args": ["-y", "github:zsqo/stripe-zugferd-xrechnung-validator"]
    }
  }
}
```

*(Once `fakturakit` is active on npm, you can also use `"args": ["-y", "fakturakit", "mcp"]` with optional `FAKTURAKIT_LICENSE_KEY` to unlock local PDF/A-3b CSV/JSON synthesis & GoBD `381 + 380` Stornorechnung generation directly inside your AI IDE.)*

### Claude Code CLI

```bash
claude mcp add fakturakit -- npx -y github:zsqo/stripe-zugferd-xrechnung-validator
```

### MCP Tools Exposed

| Tool | Description |
| :--- | :--- |
| `validate_erechnung` | `<15ms` local ISO 19005-3 PDF/A-3b + CEN EN 16931 (**UN/CEFACT CII & OASIS UBL 2.1**) + KoSIT BR-DE + `0% AE` + GoBD `381` positive-sign DATEV guard |
| `inspect_erechnung` | Extracts structured seller, buyer, USt-IdNr., `BT-10 Leitweg-ID`, `BT-25` reference & totals from raw XRechnung `.xml` or ZUGFeRD `.pdf` |
| `check_leitweg_id` | Validates German public-sector B2G `BT-10 Leitweg-ID` via `ISO 7064 Modulo 97-10` and computes expected check digits |
| `verify_eu_vat` | Live 27-state European Commission **VIES** VAT lookup + cross-border `0% Category AE` Reverse Charge eligibility check |

### Browse & Test Online on Glama MCP Directory

You can also inspect the server's tool schemas, check its security/quality score, and test it online using the [Glama MCP Inspector](https://glama.ai/mcp/inspector) on our [Glama MCP Server listing](https://glama.ai/mcp/servers/zsqo/stripe-zugferd-xrechnung-validator).

---

## 🇩🇪 Kurzübersicht auf Deutsch (E-Rechnung 2027 · DSGVO-Offline, CLI, MCP & Stripe)

Ab dem **01.01.2027** endet die allgemeine PDF-Übergangsfrist für B2B-Rechnungssteller (> 800.000 € Vorjahresumsatz; Empfangspflicht gilt bereits seit 01.01.2025 für alle deutschen Unternehmen). Standard-Stripe-PDFs scheitern in **DATEV Unternehmen online**, **Lexware** und **SAP**, da ihnen eingebettetes `factur-x.xml` (`CEN EN 16931`), `/AF`, `sRGB OutputIntent` und Factur-X-XMP fehlen.

- **[XRechnung (.xml) & ZUGFeRD kostenlos offline öffnen (0 Bytes Cloud-Upload)](https://fakturakit.com/xrechnung-xml-oeffnen-reader/?ref=github_de&lang=de)** — Visueller Sichtbeleg-Reader & 10-ms-Prüftool lokal auf `127.0.0.1` oder per CLI/MCP (dauerhaft 0 €).
- **[Offline Desktop + CLI + MCP Pro (89 € Einmalkauf, kein Abo)](https://fakturakit.com/zugferd-desktop-software-offline/?ref=github_de&lang=de)** — Derselbe `FK27`-Lizenzschlüssel schaltet die Desktop-App, die Batch-CLI und den lokalen AI-MCP-Generator frei (inkl. 1-Klick GoBD-SHA-256-ZIP-Archiv, 2 Arbeitsplätzen & EU-Rechnung via Creem MoR).
- **[GoBD-Stornorechnung (Typ 381 + 380) bei nachgereichter USt-IdNr.](https://fakturakit.com/gobd-stornorechnung-ust-idnr-korrektur/?ref=github_de&lang=de)** — Prüfungssichere Referenz über `BT-25` + EU-VIES-Echtzeitprüfung statt unzulässiger PDF-Nachbearbeitung (`§ 146 AO`).
- **[Stripe E-Rechnung Cloud-Automatisierung (ab 19 €/Monat)](https://fakturakit.com/stripe-e-rechnung-deutschland-2027/?ref=github_de&lang=de)** — 60-Sekunden-Setup per `invoice.paid`-Webhook oder rein lesendem `rak_`-Key (*Zero Stripe Write Access*) + DATEV-CSV-Export.

---

## Why Default Stripe PDFs Fail in Germany Starting Jan 1, 2027

1. **Unstructured Visual PDFs Lose B2B VAT Validity:** German accounting suites (**DATEV Unternehmen online**, **SAP**, **Lexware**) require **CEN EN 16931** structured XML — either hybrid **ZUGFeRD 2.3.2 / Factur-X 1.07 (`ISO 19005-3 PDF/A-3b`)** with embedded `factur-x.xml`, or pure **KoSIT XRechnung 3.0.2** (mandatory for public-sector B2G orders with `BT-10` Modulo 97-10 `Leitweg-ID`).
2. **"Fake" PDF/A-3 Wrappers Fail `veraPDF`:** Many JS/Python wrappers attach an XML file to a regular PDF 1.7 without embedding a genuine **sRGB IEC61966-2.1 `/OutputIntent` (`/GTS_PDFA1`)**, Catalog `/AF` (*Associated Files*) array, PDF trailer `/ID`, or `pdfaExtension:schemas` XMP declarations for the `fx:*` Factur-X namespace.
3. **Editing Paid Invoices In-Place Violates German GoBD Audit Law:** When an EU B2B buyer forgets to enter their VAT ID (`USt-IdNr.`) at Stripe Checkout, overwriting the paid invoice breaks GoBD immutability. Compliance requires an atomic **TypeCode `381` Stornorechnung** referencing `BT-25` (original invoice number) + a sequential **TypeCode `380` Re-issue** (switching cross-border EU B2B buyers to `0% Category AE` Reverse Charge after live EU Commission **VIES** verification).

---

## Quickstart: Run the Zero-Dependency CLI Validator Locally (Node.js 20+)

No `npm install` or Java runtime required — uses Web-Standard `DecompressionStream('deflate')` to inspect PDF/A-3b binary streams and both **UN/CEFACT CII D16B** & **OASIS UBL 2.1** (`Invoice` / `CreditNote`) XMLs in ~1–15ms:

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

# Validate German Public-Sector KoSIT XRechnung 3.0.2 (UN/CEFACT CII & OASIS UBL 2.1 syntaxes)
node validate-erechnung.mjs 04-public-sector-xrechnung30.xml
node validate-erechnung.mjs 05-public-sector-xrechnung30-ubl21.xml

# Start the local JSON-RPC 2.0 stdio MCP Server
node mcp-server.mjs
```

---

## GitHub Action (Zero-Dependency Node 20 CI/CD)

Validate generated ZUGFeRD 2.3.2 (PDF/A-3b) and XRechnung 3.0.2 (UN/CEFACT CII & OASIS UBL 2.1) invoices on every pull request in **< 50 ms** (zero JVM/Docker cold start, inline PR error annotations + Markdown Step Summary):

```yaml
- name: Validate German E-Rechnung (ZUGFeRD 2.3 & XRechnung 3.0.2)
  uses: zsqo/stripe-zugferd-xrechnung-validator@v1
  with:
    files: |
      ./fixtures/*.pdf
      ./fixtures/*.xml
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
| `04-public-sector-xrechnung30.xml` | KoSIT XRechnung 3.0.2 CII (`380`) | German public authority order in **UN/CEFACT CII D16B** syntax with `BT-10` `Leitweg-ID` (`04011000-1234512345-06`) & `BG-6` contact |
| `05-public-sector-xrechnung30-ubl21.xml` | KoSIT XRechnung 3.0.2 UBL (`380`) | German federal authority order in **OASIS UBL 2.1** syntax (`ubl:Invoice`, Peppol/XRechnung `BT-10` & `BG-6`, KoSIT 1.6.3 verified) |

---

## Related Guides & Resources

- **LLM / AI Search Context (`llms.txt`):** https://fakturakit.com/llms.txt
- **German E-Rechnung 2027 Technical Guide (Dev.to):** https://dev.to/zsqo/e-rechnung-pflicht-ab-01012027-mit-stripe-zugferd-23-xrechnung-30-gobd-storno-technisch-23l8
- **Updates & Walkthroughs:** [@FakturaKit on X](https://x.com/FakturaKit) · [@FakturaKit on YouTube](https://www.youtube.com/@FakturaKit)

## License

MIT
