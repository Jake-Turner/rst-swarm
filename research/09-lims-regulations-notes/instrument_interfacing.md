# Instrument interfacing for LIMS: standards, formats, integration patterns and regulatory expectations

Research date: 2026-12-16. The research strand could not write this file itself because of an isolation guard. The coordinator saved its notes from that strand's report, without changing the substance.

Labels: [standards body], [regulator], [vendor], [consultant], [trade press]. *(snippet)* = cited from search snippets, not a full page read. *(not fetched; verify)* = well-known text whose page was not fetched. Testable requirements are numbered REQ-INT-xx.

## 1. SiLA 2: architecture, adoption, licence

### Takeaway
SiLA 2 is a free, open, community-developed protocol for instrument control and data. It runs on gRPC/HTTP2 with Protocol Buffers, and each device capability is an XML Feature Definition (FDL). It is strongest in automation and R&D. QC bench instruments are usually reached through gateways or third-party drivers. Evidence of adoption is qualitative.

### Cited Findings
- **Architecture:** gRPC (HTTP/2 + Protocol Buffers). Each Feature Definition is XML that declares parameters, commands, properties, data types and return values. — [Wikipedia](https://en.wikipedia.org/wiki/Standardization_in_Lab_Automation) *(snippet)*; [UniteLabs docs](https://docs.unitelabs.io/connector-development/concepts/sila/) [vendor] *(snippet)*
- **Consortium (from its own site):** "free and open systems communication and data standards". About 29 members (Roche, Novartis, Tecan, Takeda; J&J and CPI added 2024–26) and about 16 partners. SiLA Conference 2026 was held in Basel on 9 Oct 2026, and SiLA-Box 2.0 has been announced. — [sila-standard.com](https://sila-standard.com/) [standards body]
- **SLAS view:** open-source code in four languages; adoption rated 4/5 with the scale unexplained. — [SLAS SiLA](https://www.slas.org/resources/standards/sila) *(snippet)*
- **Spec version and positioning:** the core specs are Part A and Part B v1.1 (Mar 2022). SiLA 2 (control) and LADS (data) are complementary, and adoption evidence is "qualitative and vendor-specific". — [IntuitionLabs](https://intuitionlabs.ai/articles/lab-instrument-integration-sila-2-allotrope-lims) [consultant] *(snippet)*
- **Vendor examples:**
  - CETONI ships a SiLA 2 add-on. — [CETONI](https://cetoni-software.github.io/cetoni_elements_doc/manual_en/sila_EN/sila_EN.html) [vendor]
  - An integrator links 30–40 bench instruments through SiLA 2, including a Radwag XA82 balance. — [blog](https://sealion-lynx-pknc.squarespace.com/blog/adopting-sila-2-protocols-into-a-lab-of-the-future-digital-network-radwag-xa82-analytical-balance) [vendor blog]
- **Python implementation:** SoftwareX 2022. — [DOAJ](https://doaj.org/article/61e5b4b754c34a218f1a4321a5595de0)

### Inferences
- REQ-INT-01: The LIMS or its integration layer acts as a SiLA 2 client. It discovers servers, reads Feature Definitions, and calls Commands or reads Properties over gRPC with TLS.
- REQ-INT-02: Each SiLA result is stored with the server UUID, Feature id and version, parameters and timestamps, linked to its sample and test.
- REQ-INT-03: A cancelled or failed command leaves no partial result, and the failure is shown and audit-trailed.
- For a QC chemistry LIMS, SiLA is a nice-to-have adapter.

### Gaps
- The licence of the specs and reference code is unconfirmed; it is believed to be MIT on gitlab.com/SiLA2.
- No count of instruments with native SiLA support.

## 2. AnIML, Allotrope ADF and ASM

### Takeaway
AnIML (ASTM E13.15, from about 2004) is an XML format with no ASTM publication found, and its adoption is niche. Allotrope moved from ADF (HDF5, Allotrope licence) to the Allotrope Simple Model (ASM: JSON with JSON Schema, Creative Commons). Benchling's MIT-licensed `allotropy` converts instrument exports to ASM. ASM is the realistic neutral payload.

### Cited Findings
- **AnIML:**
  - Started under ASTM E13.15 around 2004. — [ASTM 2006](https://www.astm.org/news/press-releases/astm-molecular-spectroscopy-and-separation-science-committee-continues-work-proposed-analytical); [IUPAC 2007](https://iupac.org/publications/ci/2007/2906/pp1_animls.html)
  - 2012: core schema locked, ballot expected "within 12–18 months". — [animl.org 2012](https://www.animl.org/files/pdf/ASMS_2012_mb_AnIML_Introduction.pdf)
  - 2013: core and technique schemas complete. — [animl.org 2013](https://www.animl.org/files/pdf/2013_bs_status.pdf)
  - Still "pre-release" (secondary). — [Wikipedia](https://www.wikipedia.com/wiki/AnIML)
  - Code: [SourceForge](https://sourceforge.net/projects/animl/)
  - 2009 Waters deck: "not regarded as 21 CFR Part 11 compliant". — [animl.org 2009](https://www.animl.org/files/pdf/2009_mf_status.pdf)
- **ADF licence:** ADF and ADM were under an Allotrope licence. — [Agilent ADF v1.3 licence](https://www.agilent.com/cs/library/usermanuals/public/Allotrope_ADF_v1.3LicenseInformation.pdf) [vendor]; [CHEManager](https://chemanager-online.com/en/topics/allotrope-foundation-releases-allotrope-framework-1-0)
- **ASM:** ASMs and AFO are usable under Creative Commons licences. — [Drug Discovery Today 2024](https://pubmed.ncbi.nlm.nih.gov/38460570/); [PRWeb 2023](https://www.prweb.com/releases/2023/2/prweb19153189.htm) *(snippets)*
- **allotropy:** MIT licence; converts text and Excel exports to ASM JSON; parser maturity levels Recommended, Candidate Release, Working Draft; supports Gen5, Vi-Cell, xPONENT, NanoDrop and others. — [GitHub](https://github.com/Benchling-Open-Source/allotropy); [PyPI](https://pypi.org/project/allotropy) *(snippets)*
- **LADS + Allotrope demo (May 2025):** AFO mapped into OPC UA nodesets, and ASM exposed through file services. — [OPC Foundation PR](https://opcfoundation.org/news/press-releases/breakthrough-in-smarter-labs-spectaris-lads-showcases-integration-of-opc-ua-with-allotrope-standards/)

### Inferences
- REQ-INT-04: Imports ASM JSON, validates it against its schema, and rejects non-conforming files with a reason.
- REQ-INT-05: A configurable mapping links ASM paths to result fields; units come from the payload, never assumed.
- REQ-INT-06: The source file is kept unchanged, with its hash, and linked to the result.
- REQ-INT-07 (optional): Export to ASM or AnIML.
- AnIML is low priority.

### Gaps
- Which Creative Commons variant ASM uses (the site moved to allotropefoundation.org).
- Which vendors ship native ASM.
- Allotrope fees.

## 3. OPC UA LADS (OPC 30500)

### Takeaway
LADS is an OPC UA companion specification (Part 1, "LADS Base System") from the OPC Foundation, SPECTARIS and VDMA. v1.0.x appeared around Dec 2023 / Jan 2024 and is free to adopt. It is device-agnostic, with a Hardware View, a Functional View, programs and results, and follows ADI patterns. Adoption in 2025–26 is early, and no list of shipping products was found.

### Cited Findings
- **Scope and dates:**
  - Covers monitoring and control, notification, program and result management, and asset management. — [OPC Foundation LADS](https://opcfoundation.org/markets-collaboration/lads/)
  - v1.0.0 was superseded by a 2024-01-18 release with no technical change, and was usable from 14 Dec 2023; the sources differ on the exact date. — [OPC 30500-1](https://reference.opcfoundation.org/LADS/v100/docs/); [doc library](https://opcfoundation.org/developer-tools/documents/view/208); [Wiley](https://www.wileyindustrynews.com/en/news/opc-foundation-celebrates-20th-anniversary-and-lads-release) *(snippets)*
- **SLAS:** free, some development kits available. — [SLAS LADS](https://www.slas.org/resources/standards/opc-ua-lads) *(snippet)*
- **Open-source tools:** [github.com/opcua-lads](https://github.com/opcua-lads)
- **Positioning:** meant to unify SiLA, JCAMP, AnIML and Allotrope. — [SPECTARIS handout 2023](https://www.Spectaris.de/fileadmin/Content/Analysen-Bio-und-Labortechnik/Vernetzte_Laborger%C3%A4te/2023-10-17_LADS-Handout-en_LinkedIn.pdf); [ACHEMA 2022](https://www.achema.de/en/magazine/article/lads-do-it-an-opc-ua-based-comms-standard-for-the-networked-lab-emerges)

### Inferences
- REQ-INT-08: An OPC UA client using SignAndEncrypt with certificate trust management, able to browse Functional Units.
- REQ-INT-09: The device nameplate (manufacturer, model, serial, firmware) is stamped on every result.
- REQ-INT-10: Uses the Program Manager and Result objects; result files are handled under REQ-INT-06.
- Watch item: design a port for it, but don't make it a buying criterion.

### Gaps
- Commercial LADS products.
- Part 2 status and any certification scheme.

## 4. ASTM E1381/E1394 (CLSI LIS01/LIS02), HL7 v2, IHE LAW, FHIR, ASTM E1947

### Takeaway
The analyser "ASTM protocol" is LIS01 (framing) plus LIS02 (H/P/O/R/C/Q/L records). Both are archived by CLSI but technically valid and still everywhere. The modern clinical route is IHE LAW on HL7 v2.5.1 (CLSI AUTO16). FHIR serves EHR exchange, not instrument control. ANDI netCDF (E1947/E1948) is active and is the neutral CDS export.

### Cited Findings
- **CLSI LIS01/LIS02:** E1381 and E1394 moved from ASTM E31.13 to NCCLS/CLSI. Both are archived but technically valid; LIS01 "technically valid as of January 2017". Both are paid. — [CLSI LIS02](https://clsi.org/standards/products/automation-and-informatics/documents/lis02); [CLSI LIS01](https://clsi.org/standards/products/automation-and-informatics/documents/lis01); [ANSI](https://webstore.ansi.org/standards/clsi/clsilis01a2) *(snippets)*
- **IHE LAW:** Analytical Work Order Steps for patient and QC; HL7 v2.5.1; transactions LAB-27, LAB-28 and LAB-29; developed with IICC; published as CLSI AUTO16. — [IHE wiki](https://wiki.ihe.net/index.php/Laboratory_Analytical_Workflow_Profile); [IICC](https://wiki.ihe.net/uploads/7/7d/IICCTechnical_Overview.pdf); [LAW suppl](https://ihe.net/uploadedFiles/Documents/Laboratory/IHE_LAB_Suppl_LAW.pdf); [CDC CLIAC](https://www.cdc.gov/cliac/docs/addenda/cliac0418/15a_IICC_LAW_and_LIVD_Handout.pdf)
- **ASTM E1947-98(2022):** active. NetCDF `.cdf` files for instrument transfer, LIMS communication and archiving; E1948 is the implementation guide. — [E1947](https://store.astm.org/e1947-98r22.html); [E1948](https://store.astm.org/e1948-98r22.html)
- **FHIR licence:** CC0. — [HL7](https://hl7.org/fhir/license.html) *(not fetched; verify)*

### Inferences
- Relevant to a QC LIMS only where it runs clinical-style analysers.
- REQ-INT-11: LIS01 framing (ENQ/ACK/NAK/EOT, frame numbers, checksum, retransmit limit), with LIS02 records on top. Unit-test the checksum and the split of records over 240 characters.
- REQ-INT-12: Host query and batch download. An unknown sample ID gets a negative reply, never a silent drop.
- REQ-INT-13: Imports ANDI `.cdf` files and keeps the original.

### Gaps
- Whether ASTM still lists E1381/E1394.
- HL7 licence terms.

## 5. Simple instruments and what interfacing means in QC chemistry

### Takeaway
Instruments fall into tiers by how they reach the LIMS:
- **Balances, pH meters, KF:** text protocols over serial, USB or Ethernet; MT-SICS is the de facto balance command set; often brokered by LabX or a bench client.
- **Titrators, KF and UV-Vis:** vendor PC software producing result files or API calls.
- **HPLC/GC:** always through the CDS (Empower, Chromeleon, OpenLab). Sample lists go down and processed results come up.
- **ICP-MS:** vendor software exports or a connector.

### Cited Findings
- **MT-SICS:**
  - Level 0 is the simplest balance's command set; levels 0 and 1 are identical across balances.
  - S, SI and SIR (stable, immediate, repeated weight) are level 0; Tare moved to level 1 from SICS 2.2.
  - The documentation is free; the protocol is proprietary but published.
  - Sources: [MT SICS](https://www.mt.com/dam/P5/labtec/phased-out/1-documents/ax-mx-umx-sics-ba-11780417.pdf); [Datacolor](https://www.datacolor.com/wp-content/uploads/2022/03/Weight_mettler_scale_sics_protocol.pdf); [IND400 2024](https://mt.com/dam/ind/IND_PDF/2024/ind400-downloads/sics-reference-manual/30881805%20_A_MAN_RM_IND400_SICS%20Commands_EN.pdf); [MT-SICS XPR](https://mt.com/ca/fr/home/library/user-manuals/laboratory-weighing/download-RM-MT-SICS-XPR.html) [vendor]
- **Paper-only instruments:** many balances, pH meters and melting-point apparatus are not interfaced. — [Technology Networks](https://www.technologynetworks.com/immunology/articles/digitization-for-data-integrity-and-regulatory-compliance-351817) *(snippet)*
- **Balance data and Part 11:** [Lab Manager](https://www.labmanager.com/21-cfr-part-11-compliance-for-lab-balance-data-what-pharma-labs-need-to-know-35330)

### Inferences (requirements by instrument)
- **Balance:**
  - REQ-INT-14: Accept only stable readings (S) for GMP weighings.
  - REQ-INT-15: Block the weight if calibration or the daily check has expired.
  - REQ-INT-16: Manual-entry fallback is flagged, needs a reason, and is reported.
- **pH / conductivity:**
  - REQ-INT-17: Capture or link the calibration the reading relied on (slope, offset, buffer lots).
- **Titrator / KF:**
  - REQ-INT-18: Round-trip check that the sample weight sent equals the weight used.
- **UV-Vis:**
  - REQ-INT-06 applies: keep the source file.
- **HPLC/GC via CDS:**
  - REQ-INT-19: Store the CDS result-set ID. Reprocessing creates a new versioned result, never a silent overwrite.
- **ICP-MS:**
  - REQ-INT-20: Carry dilution factors and units explicitly; a unit mismatch blocks import.
- **Cross-cutting:**
  - REQ-INT-21: Every value records instrument ID, adapter version, instrument time, receive time and operator.
  - REQ-INT-22: Every transfer has an Annex 11 §5 check: checksum, record count, value echo or reconciliation.

### Gaps
- SCPI was not sourced.
- Metrohm and pH-meter protocol documents were not gathered.

## 6. Middleware, CDS and integration platforms

### Takeaway
QC LIMS projects integrate with:
- the CDS for chromatography;
- vendor instrument software (e.g., LabX) for bench instruments;
- since about 2020, iPaaS lab-data platforms (Scitara DLX, TetraScience).

All of these are proprietary and commercially licensed.

### Cited Findings
- **Waters / Empower:** third-party LIMS users are told to consult the LIMS vendor and Waters Professional Services. There are SDKs and a partner programme. — [KB59400](https://support.waters.com/KB_Inf/Empower_Breeze/WKB59400_Can_Empower_be_linked_or_output_to_third_party_LIMS); [KB99731](https://support.waters.com/KB_Inf/Empower_Breeze/WKB99731_Will_Empower_3_interface_with_Labware_LIMS); [integration services](https://www.waters.com/nextgen/pr/en/services/analytical-and-laboratory-services/software-integration-services.html); [partners](https://www.waters.com/nextgen/en/products/informatics-and-software/informatics-and-software-partners.html) [vendor]
- **Thermo:** SampleManager connects to CDS including Empower. The Chromeleon brochure lists SampleManager, Watson, Scitara DLX, Tetra and LabX. — [SampleManager brochure](https://assets.thermofisher.com/TFS-Assets/DSD/brochures/SampleManager_Brochure_2023-%20EN.pdf); [Chromeleon connectivity](https://assets.thermofisher.com/TFS-Assets/CMD/brochures/br-000500-cds-chromeleon-connectivity-br000500-en.pdf) [vendor]
- **Scitara DLX:** an iPaaS. Its Empower 3 connector exchanges data both ways, Waters licenses it, and Revvity sells it as Signals DLX. — [SelectScience](https://www.selectscience.net/article/scitara-and-waters-provide-robust-lab-connectivity-and-data-management); [Revvity](https://revvitysignals.com/products/research/signals-dlx-powered-by-scitara); [BioSpace](https://www.biospace.com/scitara-corporation-unleashes-universal-connectivity-to-redefine-lab-of-the-future)
- **TetraScience:** agents for Chromeleon and Empower 3 (SR2 or later). — [integrations](https://developers.tetrascience.com/docs/tetra-integrations); [sources](https://developers.tetrascience.com/docs/supported-integrations); [EDSL](https://developers.tetrascience.com/docs/waters-empower-data-science-link); [platform](https://www.tetrascience.com/platform/instrument-data-integration) [vendor]

### Inferences
- REQ-INT-23: A documented, versioned inbound API for worklist download and result upload.
- REQ-INT-24: Upload is idempotent per CDS result ID.
- REQ-INT-25: Record which middleware and connector version delivered each result.

### Gaps
- Biosero was not researched.
- No primary pages for Thermo Integration Manager or the LabX LIMS connector.

## 7. Regulatory expectations on instrument data

### Takeaway
- The first-capture electronic record is the original record.
- A printout is enough only for static records, such as balance and pH printouts.
- Dynamic data (spectra, chromatograms) must be kept electronically, with metadata and audit trail.
- Annex 11 §5 requires built-in checks on every data exchange.
- USP <1058> (in draft revision as AISQ) links Group B and C qualification, including their software, to data integrity.
- Annex 11 is under revision: consultation closed 7 Oct 2025, and the final text is unconfirmed.

### Cited Findings
- **FDA DI Q&A (Dec 2018):** "pH meters and balances may create a paper printout or static image" as the original record, and the printout or a true copy must be kept. Dynamic FT-IR files must be kept electronically. — [FDA](https://www.fda.gov/regulatory-information/search-fda-guidance-documents/data-integrity-and-compliance-drug-cgmp-questions-and-answers) [regulator]; [McDowall LCGC](https://www.chromatographyonline.com/view/how-static-are-static-data-); [McDowall 2016](https://rx-360.org/wp-content/uploads/2018/08/Whats-New-With-the-FDAs-Data-Integrity-Guidance-by-R.D.-McDowall-2016.pdf). Question number not verified.
- **MHRA (as quoted):** for basic equipment, the printout is the raw data. — [GMP-Compliance.org](https://www.gmp-compliance.org/gmp-news/regulations-concerning-the-handling-and-management-of-data-from-small-computerised-systems)
- **PIC/S PI 041-1 (1 Jul 2021):** audit trails record changes and deletions with a reason, are intelligible, and are reviewed regularly. — [PIC/S](https://picscheme.org/docview/4234); [TGA](https://tga.gov.au/sites/default/files/2022-12/raci-seminar-computerised-systems-establishing-and-maintaining-data-integrity.pdf); [TGA lab DI](https://www.tga.gov.au/sites/default/files/2023-04/presentation-gmp-data-integrity-related-laboratory-deficiencies.pdf)
- **Annex 11 §5:** "Computerised systems exchanging data electronically with other systems should include appropriate built-in checks for the correct and secure entry and processing of data, in order to minimize the risks." — [EudraLex Annex 11](https://health.ec.europa.eu/system/files/2016-11/annex11_01-2011_en_0.pdf) *(not fetched; verify)*
- **Annex 11 revision:** consultation 7 Jul – 7 Oct 2025; shifts toward security, identity and access management, and audit trails; final expected summer 2026, unconfirmed. — [EC consultation](https://health.ec.europa.eu/consultations/stakeholders-consultation-eudralex-volume-4-good-manufacturing-practice-guidelines-chapter-4-annex_en); [GMP-Compliance](https://www.gmp-compliance.org/gmp-news/annex-11-draft-first-analysis); [HPRA 2026](https://www.tcd.ie/media/tcd/pharmacy/images/qp-forums/qp-forum-2026/presentations/2.-HPRA-General-Regulatory-Update.pdf); [QbD Group](https://qbdgroup.com/en/blog/annex-11-revision-digital-compliance)
- **USP <1058>:** Groups A, B and C, with software within B and C. A 2025 draft is titled "Analytical Instrument and System Qualification". — [Spectroscopy 2025](https://www.spectroscopyonline.com/view/an-enhanced-approach-to-analytical-instrument-and-system-qualification); [Spectroscopy 2026](https://www.spectroscopyonline.com/view/the-critical-frameworks-of-analytical-instrument-qualification-and-computerized-system-validation); [LCGC](https://chromatographyonline.com/view/data-integrity-focus-part-v-how-can-usp-help-data-integrity); [Agilent](https://www.agilent.com/cs/library/whitepaper/public/5994-9418EN_led_1058_whitepaper.pdf) [vendor]
- **CDS audit trail:** a secure, computer-generated, time-stamped record. — [Thermo eBook](https://assets.thermofisher.com/TFS-Assets/CMD/brochures/eb-002610-cds-chromeleon-risk-mgt-data-integrity-eb002610-na-en.pdf) [vendor]

### Inferences
- REQ-INT-26: Each instrument type is configured as static or dynamic. For dynamic types, approval is blocked without the source file or CDS reference.
- REQ-INT-27: Each interface has an Annex 11 §5 check in validation and at runtime. A failure quarantines the data and is audit-trailed.
- REQ-INT-28: Interface actions are audit-trailed under a system account plus the human who triggered or approved them, and are reviewable with the CDS audit trail.
- REQ-INT-29: UTC with offset; keep instrument time and receive time; flag skew.
- REQ-INT-30: Block results from instruments whose qualification or calibration has expired.
- REQ-INT-31: One service account per interface, with no interactive login.

### Gaps
- No regulatory clock-synchronisation text was found.
- Whether the Annex 11 and USP <1058> revisions are final.
- FDA Q&A question numbers.

## 8. Cost and effort of instrument integration

### Takeaway
The sources are scarce and all vendor or consultant. Signals: a few hours to several days per interface, and about US$2.5–7.5k per clinical analyser interface. Validation is excluded, and integration is a known cause of overruns.

### Cited Findings
- **Effort:** a few hours to several days per instrument, and a common cause of overruns. — [Astrix](https://www.astrixinc.com/blog/lab-informatics/benefits-and-best-practices-for-integrating-laboratory-instruments-with-lims/); [Astrix SampleManager](https://astrixinc.com/blog/lab-informatics/tips-samplemanager-lims-instrument-integration) [consultant]
- **Fees:** each interface is its own line item; eight instruments come to about US$20–60k. — [CrelioHealth](https://blog.creliohealth.com/lims-pricing-explained-what-vendors-quote-vs-what-you-actually-pay/) [vendor blog, clinical]
- **Vendor claim:** HORIZON averages 90 minutes per chromatography interface. — [Lab Manager](https://www.labmanager.com/average-time-to-interface-horizon-lims-with-a-chromatography-instrument-90-minutes-15329)
- **Basic implementation:** US$15–20k, before integrations and validation. — [Scispot](https://www.scispot.com/blog/lims-implementation-cost-the-full-breakdown-and-what-to-expect) [vendor blog]

### Inferences
- Cost is driven by mapping, validation and upgrades more than by protocol code.
- File-drop parsing is the most common cheap pattern. It needs these controls:
  - REQ-INT-32: Move picked-up files to a write-protected archive and record a hash.
  - REQ-INT-33: Detect duplicates by hash.
  - REQ-INT-34: Alert on any unparseable file; never skip silently.

### Gaps
- No independent benchmark of per-interface cost.
- No public licence prices for CDS connectors, DLX or TDP.
