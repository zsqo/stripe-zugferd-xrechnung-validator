# Stripe, Shopify & SaaS ZUGFeRD 2.3.2 (PDF/A-3b) & XRechnung 3.0.2 Validator, CLI, Agent Skill & MCP Server (Germany 2027 Mandate)

[![npm version](https://img.shields.io/npm/v/fakturakit)](https://www.npmjs.com/package/fakturakit) [![WinGet Package](https://img.shields.io/winget/v/FakturaKit.FakturaKit?label=winget)](https://github.com/microsoft/winget-pkgs/tree/master/manifests/f/FakturaKit/FakturaKit) [![Validate E-Rechnung Fixtures & GitHub Action](https://github.com/zsqo/stripe-zugferd-xrechnung-validator/actions/workflows/ci.yml/badge.svg)](https://github.com/zsqo/stripe-zugferd-xrechnung-validator/actions/workflows/ci.yml) [![Listed on mcpservers.org](https://mcpservers.org/badge.svg)](https://mcpservers.org/servers/zsqo/stripe-zugferd-xrechnung-validator) [![zsqo/stripe-zugferd-xrechnung-validator MCP server](https://glama.ai/mcp/servers/zsqo/stripe-zugferd-xrechnung-validator/badges/score.svg)](https://glama.ai/mcp/servers/zsqo/stripe-zugferd-xrechnung-validator)

**FakturaKit (`fakturakit`)** is a zero-JVM, `<15 ms` German B2B electronic invoice validator, XRechnung XML reader (**UN/CEFACT CII D16B & OASIS UBL 2.1**), `BT-10 Leitweg-ID` & live **EU VIES** checker, **Model Context Protocol (`MCP`) server**, **Agent Skill (`SKILL.md`)**, and **0-error `veraPDF` + federal `KoSIT 1.6.3` reference test suite** for Germany's **January 1, 2027 *Wachstumschancengesetz* (`§ 14 UStG`) mandatory structured e-invoice mandate**.

- **Free 15ms Browser Validator & EU VIES GoBD Sandbox (EN):** https://fakturakit.com/?ref=github
- **🇩🇪 Deutsche Startseite & Kostenloser 15ms E-Rechnung-Validator (DE):** https://fakturakit.com/de/?ref=github_de
- **Zero-OAuth Stripe `invoice.paid` Live Cloud Sandbox (0 EUR · No Email Required):** https://fakturakit.com/dashboard/?demo=1&ref=github_dash
- **100% Air-Gapped Offline Desktop Studio + CLI + MCP Pro (Free XML/PDF Reader · Perpetual `FK27` Key):**
  - **Windows 10/11 via Official Microsoft WinGet:** `winget install --id FakturaKit.FakturaKit -e`
  - **Windows Installer (Certum Authenticode-signed `.exe`):** https://fakturakit.com/api/download/offline-desktop?format=exe&ref=github_exe
  - **Portable Win / macOS / Linux / Docker (`2.7 MB .zip`):** https://fakturakit.com/api/download/offline-desktop?format=zip&ref=github_zip
  - **SHA-256 Checksums & Certum CA Thumbprint:** https://fakturakit.com/downloads/SHA256SUMS.txt
- **24-Second Walkthroughs (YouTube `@FakturaKit`):**
  - [Plain Stripe PDF vs. ZUGFeRD 2.3 & XRechnung 3.0 (15ms Check)](https://www.youtube.com/watch?v=gMjdHjYl_S4)
  - [Late EU VAT ID on Stripe: GoBD TypeCode 381 Storno + 380 Re-issue](https://www.youtube.com/watch?v=OOB86mIqYCk)
  - [🇩🇪 XRechnung XML öffnen & ZUGFeRD prüfen — Kostenloser 2,7 MB DSGVO Offline-Reader](https://www.youtube.com/watch?v=RS2PIganC4o)

---

## 1. One-Command Setup for Developers & AI Coding Agents

### A. Official `fakturakit` npm CLI (`v1.0.4`, Zero Install, JSON Output Ready)

```bash
# 1. Validate any ZUGFeRD .pdf, XRechnung .xml, or flat Stripe PDF in <15ms (Exit 0 = valid, Exit 1 = non-compliant)
npx -y fakturakit@latest validate ./01-domestic-saas-zugferd23.pdf --json

# 2. Render raw German XRechnung 3.0.2 .xml (CII or OASIS UBL 2.1) or hybrid .pdf in your terminal
npx -y fakturakit@latest inspect ./05-public-sector-xrechnung30-ubl21.xml

# 3. Validate a German Public-Sector B2G Leitweg-ID (ISO 7064 Modulo 97-10 check digit)
npx -y fakturakit@latest leitweg 04011000-1234512345-06 --json

# 4. Verify an EU VAT ID (USt-IdNr.) against live European Commission VIES & check 0% Reverse Charge (Category AE)
npx -y fakturakit@latest vies NL805734958B01 --seller-country DE --json

# 5. Generate 3 veraPDF + federal KoSIT 1.6.3 verified demo invoices (19% DE, 0% EU AE, B2G XRechnung) + GoBD .zip
npx -y fakturakit@latest generate --demo all --out-dir ./sample-invoices --zip
```

### B. MCP Server for Claude Code, Cursor, VS Code, Windsurf & Copilot

LLMs routinely generate flat PDFs without `ISO 19005-3 PDF/A-3b` `/OutputIntents` sRGB ICC profiles, `/AF` attachment dictionaries, or `pdfaExtension:schemas` XMP headers. Attach FakturaKit as a `<15 ms` deterministic compliance referee (published on the **Official MCP Registry** as `com.fakturakit/stripe-zugferd-xrechnung-erechnung` and `io.github.zsqo/fakturakit`, and rated **Grade `A`** on [Glama MCP](https://glama.ai/mcp/servers/zsqo/stripe-zugferd-xrechnung-validator)):

```bash
# Option 1: Claude Code CLI via npm (full 7-tool CLI + MCP suite, v1.0.4)
claude mcp add fakturakit -- npx -y fakturakit@latest mcp

# Option 2: Claude Code CLI via GHCR Docker / OCI container (io.github.zsqo/fakturakit v1.0.4)
claude mcp add fakturakit-oci -- docker run -i --rm ghcr.io/zsqo/stripe-zugferd-xrechnung-validator:1.0.4
```

```json
{
  "mcpServers": {
    "fakturakit": {
      "command": "npx",
      "args": ["-y", "fakturakit@latest", "mcp"],
      "env": {
        "FAKTURAKIT_LICENSE_KEY": ""
      }
    }
  }
}
```

*(Pin exact version `fakturakit@1.0.4` for reproducible team configs, or use Docker `{"command": "docker", "args": ["run", "-i", "--rm", "ghcr.io/zsqo/stripe-zugferd-xrechnung-validator:1.0.4"]}` / zero-npm GitHub fallback `npx -y github:zsqo/stripe-zugferd-xrechnung-validator`.)*

| MCP Tool | Tier | Deterministic Capability |
| :--- | :--- | :--- |
| `validate_erechnung` | **Free (0 EUR)** | `<15 ms` local ISO 19005-3 PDF/A-3b + CEN EN 16931 (**CII & OASIS UBL 2.1**) + KoSIT BR-DE + `MINIMUM`/`BASIC WL` & GoBD `381` double-minus guard |
| `inspect_erechnung` | **Free (0 EUR)** | Extracts seller, buyer, `USt-IdNr.`, `BT-10 Leitweg-ID`, `BT-25` reference, IBAN, lines & totals from XRechnung `.xml` or ZUGFeRD `.pdf` |
| `check_leitweg_id` | **Free (0 EUR)** | Validates German public-sector B2G `BT-10 Leitweg-ID` via `ISO 7064 Modulo 97-10` and computes expected check digits |
| `verify_eu_vat` | **Free (0 EUR)** | Live 27-state European Commission **VIES** VAT lookup + cross-border `0% Category AE` Reverse Charge eligibility |
| `check_license_status` | **Free (0 EUR)** | Verifies offline `FK27` ECDSA P-256 Pro license status *(via `npx -y fakturakit@latest mcp`)* |
| `generate_erechnung` | Free Demo / **Pro** | Free `demo_scenario` showcase, or custom JSON & native **Shopify / WooCommerce / Chargebee / ERP CSV** -> PDF/A-3b + GoBD `.zip` |
| `issue_gobd_storno_pair` | Free Demo / **Pro** | Atomic GoBD `§ 146 AO` immutable TypeCode `381 Stornorechnung` (`BT-25`) + `380 Re-issue` pair |

### C. Agent Skill (`SKILL.md` for Claude Code, OpenAI Codex, Cursor & Antigravity)

Install our [Agent Skills spec](https://agentskills.io) compliance playbook (`skills/german-erechnung-zugferd-xrechnung/SKILL.md`) so your coding agent automatically knows EN 16931 rules, GoBD `381 + 380` immutability, and `§ 14c UStG` Merchant-of-Record VAT boundaries:

```bash
npx skills add zsqo/stripe-zugferd-xrechnung-validator
```

### D. GitHub Action (`< 50 ms`, Zero JVM / Zero Docker Cold Start)

```yaml
- name: Validate German E-Rechnung (ZUGFeRD 2.3 & XRechnung 3.0.2)
  uses: zsqo/stripe-zugferd-xrechnung-validator@v1 # tracks latest v1.x (v1.0.4), or pin @v1.0.4
  with:
    files: |
      ./fixtures/*.pdf
      ./fixtures/*.xml
```

### E. Windows 10/11 Offline Desktop Studio (Official Microsoft `winget`, 100% Air-Gapped)

```powershell
# Certum Authenticode-signed per-user Windows 10/11 app (zero admin rights, 127.0.0.1 loopback, free XRechnung XML & ZUGFeRD PDF reader)
winget install --id FakturaKit.FakturaKit -e
```

---

## 2. Billing & E-Commerce Stack Compatibility Matrix

| Billing / Shop Stack | Compliant German E-Rechnung Architecture | Technical Guide & Live Browser Tool |
| :--- | :--- | :--- |
| **Stripe Billing** | 60-second zero-OAuth `invoice.paid` webhook OR local Stripe CSV batch | [EN Guide](https://fakturakit.com/stripe-zugferd/?ref=github_matrix) · [DE Leitfaden](https://fakturakit.com/stripe-e-rechnung-deutschland-2027/?ref=github_matrix) |
| **Shopify & Shopify B2B** | Auto-maps unmodified `Orders CSV` (`Name`, `Lineitem price`, `Billing Company`, `Note Attributes` VAT/Leitweg-ID) | [EN Guide](https://fakturakit.com/shopify-germany-e-invoice-zugferd-xrechnung/?ref=github_matrix) · [DE Leitfaden](https://fakturakit.com/shopify-b2b-e-rechnung-deutschland-zugferd/?ref=github_matrix) |
| **WooCommerce** | Auto-maps `Order Export CSV` (normalizes `refunded` / negative rows into positive GoBD `TypeCode 381` Storno) | [DE Leitfaden & CSV-Parser](https://fakturakit.com/woocommerce-e-rechnung-zugferd-xrechnung/?ref=github_matrix) |
| **Chargebee** | Underlying Stripe `invoice.paid` webhook OR native `Invoices CSV` auto-mapper | [EN Guide & CSV-Parser](https://fakturakit.com/chargebee-germany-zugferd-xrechnung/?ref=github_matrix) |
| **Paddle & Lemon Squeezy (MoR)** | Avoids `§ 14c Abs. 2 UStG` double-VAT liability on MoR card checkouts; issues direct Enterprise PO & `Leitweg-ID` XRechnung | [EN MoR Compliance Guide](https://fakturakit.com/paddle-lemon-squeezy-german-b2b-xrechnung/?ref=github_matrix) |
| **DATEV & *Steuerberater*** | 1-click UTF-8 BOM `DATEV Buchungsstapel` CSV + GoBD SHA-256 `.ZIP` audit archive | [DE DATEV-Leitfaden](https://fakturakit.com/datev-buchungsstapel-e-rechnung-zugferd/?ref=github_matrix) |
| **Post-Payment EU VAT Fix** | GoBD-legal ZenVoice alternative: live EU VIES + atomic `TypeCode 381 + 380` instead of in-place PDF edits | [EN Guide](https://fakturakit.com/zenvoice-alternative-germany/?ref=github_matrix) · [DE GoBD-Storno](https://fakturakit.com/gobd-stornorechnung-ust-idnr-korrektur/?ref=github_matrix) |

---

## 3. Transparent B2B Pricing & Editions (EUR Net via Creem MoR · 14-Day Refund)

*B2B commercial offer (`§ 14 BGB`); all listed prices are net excluding applicable statutory EU VAT / `0% Reverse Charge`.*

| Edition | Net Price (EUR) | Included Scope |
| :--- | :--- | :--- |
| **Free Community (CLI, MCP, Web & Desktop Reader)** | **0 EUR** | Unlimited `<15 ms` PDF/A-3b & XML validation, visual XRechnung `.xml` reader, `Leitweg-ID` & EU VIES checks, 6 official test vectors, 3 free Desktop exports & [Instant Cloud Sandbox](https://fakturakit.com/dashboard/?demo=1&ref=github_pricing) |
| **Starter 10-Pass (No Subscription)** | **9.90 EUR once** | 10 live Stripe/cloud invoices + GoBD `381+380` credit notes & DATEV CSV (never expires · 100% credited toward Pro): [Get 10-Pass](https://fakturakit.com/?ref=github_starter#pricing) |
| **Stripe Cloud Growth** | **19 EUR / mo** *(9.50 EUR 1st mo through 2027-01-18)* | Automated 24/7 Stripe `invoice.paid` webhook (up to 500/mo), hosted Buyer EU VIES GoBD `381+380` portal & DATEV CSV |
| **Stripe Cloud Scale** | **49 EUR / mo** | Up to 5,000 invoices/mo, B2G `Leitweg-ID`, 1-click Accountant DATEV EXTF & GoBD SHA-256 `.ZIP` |
| **Offline Desktop + CLI + MCP Pro** | **89 EUR once** *(49 EUR launch offer through 2027-01-18)* | Perpetual `FK27` ECDSA P-256 key (2 seats, `0 bytes` cloud upload) unlocking signed Windows `.exe` (`winget install --id FakturaKit.FakturaKit -e`) / macOS / Docker Desktop Studio + `npx fakturakit generate` & `storno`: [Offline Studio](https://fakturakit.com/offline-zugferd-generator-windows-mac/?ref=github_pro) |

---

## 🇩🇪 Kurzübersicht auf Deutsch (E-Rechnung 2027 · DSGVO-Offline, CLI, MCP & Stripe)

Ab dem **01.01.2027** endet die allgemeine PDF-Übergangsfrist für B2B-Rechnungssteller (> 800.000 EUR Vorjahresumsatz; ab 2028 für alle B2B-Unternehmen; die **Empfangspflicht** gilt bereits seit 01.01.2025 für alle deutschen Unternehmen). Standard-PDFs aus Stripe, Shopify oder einfachen Shop-Plugins scheitern in **DATEV Unternehmen online**, **Lexware** und **SAP**, da ihnen eingebettetes `factur-x.xml` (`CEN EN 16931`), `/AF`, `sRGB OutputIntent` und Factur-X-XMP fehlen.

- **[Deutsche Startseite & Kostenloser 15-ms-Validator](https://fakturakit.com/de/?ref=github_de)** — ZUGFeRD 2.3.2 (`ISO 19005-3 PDF/A-3b`) und XRechnung 3.0.2 (CII & OASIS UBL 2.1) ohne Anmeldung und mit 0 Bytes Speicherung prüfen.
- **[XRechnung (.xml) kostenlos offline öffnen & drucken](https://fakturakit.com/xrechnung-xml-oeffnen-reader/?ref=github_de)** — Visueller Sichtbeleg-Reader lokal im Browser, auf `127.0.0.1` oder im Terminal (dauerhaft 0 EUR).
- **[CSV aus Excel, ERP, WooCommerce & Shopify lokal in ZUGFeRD 2.3 wandeln](https://fakturakit.com/csv-in-zugferd-konvertieren-offline/?ref=github_de)** — Ohne Cloud-Upload unter Windows (`winget install --id FakturaKit.FakturaKit -e` oder `.exe`), macOS & Docker (Starter 10er-Pass **9,90 EUR** ohne Abo; Offline Desktop + CLI + MCP Pro **49 EUR Start-Angebot** bis 18.01.2027 statt 89 EUR netto zzgl. USt.).
- **[ZUGFeRD MINIMUM & BASIC WL Fehler beheben](https://fakturakit.com/zugferd-minimum-basic-wl-fehler-en16931/?ref=github_de)** · **[GoBD-Stornorechnung (381 + 380)](https://fakturakit.com/gobd-stornorechnung-ust-idnr-korrektur/?ref=github_de)** · **[DATEV Buchungsstapel Export](https://fakturakit.com/datev-buchungsstapel-e-rechnung-zugferd/?ref=github_de)**.

---

## Why Default Billing PDFs Fail in Germany Starting Jan 1, 2027

1. **Unstructured Visual PDFs Lose B2B VAT Validity:** German accounting suites (**DATEV Unternehmen online**, **SAP**, **Lexware**) require **CEN EN 16931** structured XML — either hybrid **ZUGFeRD 2.3.2 / Factur-X 1.07 (`ISO 19005-3 PDF/A-3b`)** with embedded `factur-x.xml` and full `BG-25` line items (`MINIMUM` / `BASIC WL` profiles are rejected under `BR-01`), or pure **KoSIT XRechnung 3.0.2** (`BT-10` Modulo 97-10 `Leitweg-ID`).
2. **"Fake" PDF/A-3 Wrappers Fail `veraPDF`:** Attaching XML to a standard PDF 1.7 without a genuine **sRGB IEC61966-2.1 `/OutputIntent` (`/GTS_PDFA1`)**, Catalog `/AF` (*Associated Files*) array, PDF trailer `/ID`, and `pdfaExtension:schemas` XMP declaration fails `veraPDF` ISO 19005-3 checks.
3. **Editing Paid Invoices In-Place Violates German GoBD (`§ 146 AO`):** Overwriting a paid invoice PDF when a buyer adds their `USt-IdNr.` late breaks GoBD audit immutability. Compliance requires an atomic **TypeCode `381` Stornorechnung** referencing `BT-25` + a sequential **TypeCode `380` Re-issue** (`0% Category AE` Reverse Charge after live EU Commission **VIES** verification).

---

## Run the Zero-Dependency Standalone Validator from This Repo (Node.js 20+)

No `npm install` or Java runtime required — uses Web-Standard `DecompressionStream('deflate')` to inspect PDF/A-3b binary streams and both **UN/CEFACT CII D16B** & **OASIS UBL 2.1** (`Invoice` / `CreditNote`) XMLs in ~1–15ms:

```bash
git clone https://github.com/zsqo/stripe-zugferd-xrechnung-validator.git
cd stripe-zugferd-xrechnung-validator

node validate-erechnung.mjs 01-domestic-saas-zugferd23.pdf
node validate-erechnung.mjs 02-reverse-charge-0pct-zugferd23.pdf
node validate-erechnung.mjs 03a-gobd-stornorechnung-381.pdf
node validate-erechnung.mjs 03b-gobd-reissued-after-vat-edit-380.pdf
node validate-erechnung.mjs 04-public-sector-xrechnung30.xml
node validate-erechnung.mjs 05-public-sector-xrechnung30-ubl21.xml
```

---

## Official Reference Test Vectors Included (`0 Errors` on `veraPDF` & Federal `KoSIT 1.6.3`)

| File | Profile & TypeCode | Scenario Covered |
| :--- | :--- | :--- |
| `01-domestic-saas-zugferd23.pdf` / `.xml` | ZUGFeRD 2.3.2 (`380`) | German domestic B2B SaaS (`19%` standard VAT `S`, SEPA `BT-84` IBAN) |
| `02-reverse-charge-0pct-zugferd23.pdf` | ZUGFeRD 2.3.2 (`380`) | Cross-border EU B2B (`0%` Category `AE` Reverse Charge, dual VAT IDs + Art. 196 `BT-120`) |
| `03a-gobd-stornorechnung-381.pdf` | ZUGFeRD 2.3.2 (`381`) | GoBD Credit Note (*Stornorechnung*) linked to preceding invoice via `BT-25` |
| `03b-gobd-reissued-after-vat-edit-380.pdf` | ZUGFeRD 2.3.2 (`380`) | Sequential GoBD Re-issue after live EU VIES VAT ID amendment |
| `04-public-sector-xrechnung30.xml` | KoSIT XRechnung 3.0.2 CII (`380`) | German public authority order in **UN/CEFACT CII D16B** syntax with `BT-10` `Leitweg-ID` (`04011000-1234512345-06`) & `BG-6` contact |
| `05-public-sector-xrechnung30-ubl21.xml` | KoSIT XRechnung 3.0.2 UBL (`380`) | German federal authority order in **OASIS UBL 2.1** syntax (`ubl:Invoice`, Peppol/XRechnung `BT-10` & `BG-6`, KoSIT 1.6.3 verified) |

---

## Machine-Readable AI & Developer Resources

- **LLM Overview (`llms.txt`):** https://fakturakit.com/llms.txt
- **Full Regulatory & Integration Corpus (`llms-full.txt`):** https://fakturakit.com/llms-full.txt
- **npm Package (`fakturakit`):** https://www.npmjs.com/package/fakturakit
- **Glama MCP Listing (Grade `A`):** https://glama.ai/mcp/servers/zsqo/stripe-zugferd-xrechnung-validator
- **Updates & Walkthroughs:** [@FakturaKit on X](https://x.com/FakturaKit) · [@FakturaKit on YouTube](https://www.youtube.com/@FakturaKit)

## License

MIT
