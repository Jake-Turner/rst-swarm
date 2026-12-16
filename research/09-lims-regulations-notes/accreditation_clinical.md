# Accreditation, quality-system and clinical-lab standards that apply to a LIMS (non-GMP)

Researched 2026-12-16. The research strand could not write this file itself because of an isolation guard. The coordinator saved its condensed notes from that strand's report, without changing the substance. Sections 1, 2, 3 and 6 rest on fetched or searched sources. Items in sections 4 and 5 tagged [not fetched this session] need checking.

The 17025 clauses are quoted from a free full text that Public.Resource.Org publishes as "Edict of government", cited as [17025]: https://law.resource.org/pub/us/cfr/ibr/inc/iec/iec.17025.2017.pdf. The CLIA text comes from Cornell LII.

## 1. ISO/IEC 17025:2017

### Takeaway
17025 is the most LIMS-specific of these standards. Clause 7.11 names "laboratory information management system(s)" and requires:
- validation before use, interfaces included
- authorisation, documentation and validation for any change, configuration changes included
- protection against unauthorised access, tampering and loss
- a log of system failures
- full compliance even when an outside provider runs the system, for example SaaS

Accreditation bodies (UKAS, A2LA, ANAB) accredit laboratories, not LIMS products.

### Cited Findings
- Vendor clause-mapping example (vendor material): https://docs.dataminesoftware.com/CCLAS-EL/Latest/O-LIMS-Compliance/Datamine-LIMS-ISO-IEC-17025-Compliance.htm
- **7.4.1:** a procedure for "transportation, receipt, handling, protection, storage, retention, and disposal or return" of items. [17025]
- **7.4.2:** "a system for the unambiguous identification of test or calibration items". The ID is retained while the lab holds the item, and items must not be "confused physically or when referred to in records". The system shall "accommodate a sub-division of an item or groups of items and the transfer of items". [17025]
- **7.4.3:** deviations are recorded at receipt and the customer consultation is recorded. If the customer still wants testing, the report carries a disclaimer. **7.4.4:** storage conditions are "maintained, monitored and recorded". [17025]
- **7.5.1:**
  - technical records allow the factors affecting the result and its uncertainty to be identified, and allow the test to be repeated
  - they hold "the date and the identity of personnel responsible for each laboratory activity and for checking data and results"
  - "original observations, data and calculations shall be recorded at the time they are made"

  [17025]
- **7.5.2:** amendments are "tracked to previous versions or to original observations. Both the original and amended data and files shall be retained, including the date of alteration, an indication of the altered aspects and the personnel responsible". No reason-for-change is required here. 7.8.8.1 asks for a reason only on report amendments, "where appropriate". [17025]
- **7.6.1–7.6.3:** identify the contributions to measurement uncertainty, sampling included. Calibration labs evaluate it for all calibrations; testing labs evaluate or estimate it. [17025] UKAS LAB 12 Edition 5 (Dec 2025) is free: https://www.ukas.com/wp-content/uploads/schedule_uploads/759162/LAB-12-The-Expression-of-Uncertainty-in-Testing.pdf
- **7.7.1:** monitoring data is "recorded in such a way that trends are detectable", with statistical techniques where practicable. The listed means include reference or QC materials, check standards with control charts, replicates, retesting retained items, intralaboratory comparisons and blind samples. **7.7.2:** proficiency testing. **7.7.3:** monitoring data outside criteria means action "to prevent incorrect results from being reported". [17025]
- **7.8.1.1:** "results shall be reviewed and authorized prior to release". [17025]
- **7.8.2.1:** minimum report content:
  - (a) title
  - (b) lab name and address
  - (c) location of the activity
  - (d) unique ID for each component as part of the complete report, with the end marked
  - (e) customer name and contact
  - (f) method
  - (g) description, unambiguous ID and condition of the item
  - (h) receipt date, and sampling date where critical
  - (i) performance date(s)
  - (j) issue date
  - (k) sampling plan reference
  - (l) "results relate only to the items tested"
  - (m) results with units
  - (n) deviations from the method
  - (o) who authorised the report
  - (p) which results came from external providers

  [17025]
- **7.8.2.2:** customer-supplied data is identified, with a disclaimer where it can affect validity. Where the lab did not sample, the report says "apply to the sample as received". [17025]
- **7.8.6:** conformity statements need a documented, risk-based decision rule (false accept and false reject). The report states which results it covers, which specifications are met or not, and the decision rule. [17025]
- **7.8.7:** only authorised staff issue opinions, which are identified as opinions. **7.8.8:** an amendment is a further document headed "Amendment to Report, serial number…". A complete new report is uniquely identified and references the report it replaces. [17025]
- **7.11.2:** a LIMS "used for the collection, processing, recording, reporting, storage or retrieval of data shall be validated for functionality, including the proper functioning of interfaces … before introduction. Whenever there are any changes, including laboratory software configuration or modifications to commercial off-the-shelf software, they shall be authorized, documented and validated before implementation". Note 2: COTS software "in general use within its designed application range can be considered to be sufficiently validated". [17025]
- **7.11.3:** the system shall be:
  - (a) protected from unauthorised access
  - (b) safeguarded against tampering and loss
  - (c) run in an environment meeting the provider's or lab's specification
  - (d) maintained to ensure data integrity

  It shall (e) record "system failures and the appropriate immediate and corrective actions". [17025]
- **7.11.4:** a system run off-site or by an external provider must still comply, and ensuring that is the lab's responsibility. **7.11.6:** "Calculations and data transfers shall be checked in an appropriate and systematic manner". [17025] European Accreditation Q&A (answer not retrieved): https://european-accreditation.org/?p=6162
- **6.4.13:** equipment records hold:
  - identity, "including software and firmware version"
  - manufacturer and serial number
  - verification
  - location
  - calibration dates, results and next due date
  - reference materials with "period of validity"
  - maintenance history
  - damage and repair

  [17025]
- **6.5.1–6.5.2:** traceability is "a documented unbroken chain of calibrations", to SI through a competent calibration lab or certified reference materials (CRMs) from an ISO 17034 producer. ILAC P10 is being replaced by a "Global ACI" document: https://www.ukas.com/resources/publications/laboratory-accreditation/
- **8.3.2:** document control: approved, periodically reviewed, revision-identified, and obsolete versions prevented from use. **8.4.2:** record controls cover identification, storage, protection, back-up, archive, retrieval, retention time and disposal. Retention is "consistent with its contractual obligations"; there is no fixed period. [17025]
- UKAS Technical Bulletin, "Healthcare IT system changes" (2025): https://www.ukas.com/wp-content/uploads/2025/09/2025.09.16-Technical-Bulletin-Healthcare-IT-system-changes.pdf . UKAS F598, an ISO 15189:2022 gap-analysis template: https://www.ukas.com/wp-content/uploads/2022/12/F598-ISO-15189-2022-gap-analysis-template.docx

### Inferences
- Testable requirements that follow from the clauses above:
  - immutable sample IDs with parent/child lineage and custody history
  - a receipt deviation that flows to the report disclaimer
  - an audit trail with old value, new value, user and time
  - separate "performed by" and "checked by" identities
  - QC trending, and a block on release when QC is out of limits
  - a report template covering 7.8.2.1 (a)–(p)
  - a decision rule set per specification
  - versioned report amendments
  - role-based access, backup and a failure log
  - equipment and reference-material records with calibration due dates and expiry
  - controlled SOP versions
- Under 7.11.2, configuration changes need change control as well as code changes.

### Gaps
- No ILAC, A2LA or ANAB document specific to LIMS was found, and ILAC G19 did not surface.

## 2. ASTM E1578

### Cited Findings
- E1578-18 is historical and E1578-18R26 is active. It costs $152 and is paywalled, and the store page prohibits "using artificial intelligence on ASTM standards": https://store.astm.org/e1578-18.html ; https://webstore.ansi.org/standards/astm/astme1578182026
- Scope: LIMS, LES, LIS, ELN, SDMS and CDS across environmental, life science, healthcare, food, heavy industry and the public sector. It covers integration with ERP, MES, CAPA and document management, the full life cycle, and an "example laboratory informatics functional requirements checklist" (4.2.2).
- The free alternative is LIMSpec, which cross-maps each requirement to TNI, 17025 and others: https://limswiki.org/index.php/Template:LIMSpec/Data_integrity ; https://writediteach.com/images/7/76/LIMSpec_2022R2_v1.0.docx

### Gaps
- The functional-model diagram and checklist categories were not seen.

## 3. Clinical labs: CLIA, ISO 15189, CAP, and LIS versus LIMS

### Cited Findings
- **42 CFR 493.1105 retention** (https://www.law.cornell.edu/cfr/text/42/493.1105):
  - 2 years: requisitions, QC and patient test records, proficiency testing, quality assessments, and test reports (preliminary, final and corrected)
  - 2 years after discontinuation: procedures
  - life of the system, and at least 2 years: performance specifications
  - 10 years: pathology reports
  - (b): records stay available if the lab closes
- **42 CFR 493.1291** (https://www.law.cornell.edu/cfr/text/42/493.1291):
  - (a) data "accurately and reliably sent from the point of data entry" to the final report
  - (c) report content: patient ID, lab, date, test, specimen source, result with units, condition of rejected specimens
  - (d) reference intervals
  - (f) release only to authorised persons
  - (g) immediate alert on critical values
  - (h) delay notification
  - (k) a corrected report is issued and both the original and the correction are kept
  - (l) patient access, referring to HIPAA 45 CFR 164.524
- **ISO 15189:2022 clause 7.6** has five subclauses: 7.6.1 General, 7.6.2 Authorities and responsibilities, 7.6.3 Information systems management, 7.6.4 Downtime plans, 7.6.5 Off-site management. Source: https://store.standards.org.au/product/as-iso-15189-2023 . The FDIS draft is free from NATA: https://nata.com.au/files/2022/09/ISO_FDIS_15189_E.pdf . European Accreditation says 7.6 has "no major changes" from 2012.
- **CAP:** LIS requirements sit in the Laboratory General checklist, which is paywalled. These item descriptions come from secondary sources:
  - GEN.43022: validation at install and after changes, with records kept 2 years beyond the system's life
  - GEN.43200: audit trail

  Sources: https://ccrod.cancer.gov/confluence/x/eIZKBw ; https://documents.cap.org/documents/2025_Checklist_Summary.pdf

### Inferences
- A LIS is built around the patient: orders, the electronic health record via HL7/FHIR, critical values and HIPAA. A LIMS is built around samples and batches: specifications, decision rules and certificates of analysis. Once a LIMS holds patient specimens, 493.1291 becomes binding.

### Gaps
- 493.1251 was not fetched, and the current GEN.43xxx wording was not obtained.

## 4. ISO 9001, ISO 27001, SOC 2, GDPR and HIPAA
- 17025 7.11.4 makes the lab answerable for its provider; 7.11.3 covers security. [17025]
- [not fetched this session] Labs typically ask vendors for ISO 9001:2015, ISO/IEC 27001:2022 and SOC 2 Type II evidence. HIPAA 45 CFR 164.312 sets technical safeguards, with a Business Associate Agreement (BAA). GDPR Articles 28 and 32 cover processors and security. Sources: https://www.law.cornell.edu/cfr/text/45/164.312 ; https://gdpr-info.eu/art-32-gdpr/

## 5. Environmental, food and forensic
- **CROMERR (40 CFR Part 3):**
  - a copy of record: true, human-readable, including signatures and date/time
  - documents "not alterable without detection"
  - a valid e-signature, with a chance to review first
  - repudiation handled

  Sources: https://www.epa.gov/node/71985 ; https://www.epa.gov/system/files/documents/2022-10/cromerr_implementation_procedure.pdf
- **TNI EL-V1-2016-Rev2.1 (V1M2)**, per LIMSpec's mapping (secondary): old and new entries kept with accurate timestamps, and contemporaneous entry.
- **NIST NVLAP:** records protected, backed up and safe from unauthorised amendment: https://www.nist.gov/document/laboratory-computer-systems-assessmentdoc
- [not fetched this session] The FSMA LAAF rule requires 17025 accreditation for covered food testing: https://www.fda.gov/food/food-safety-modernization-act-fsma/fsma-final-rule-laboratory-accreditation-analyses-foods . Forensic labs use 17025 plus ILAC G19 or ANAB AR 3125. ISO 22000 is not a lab-competence standard.

## 6. Measurement data: rounding, units and traceability
- **ASTM E29:** absolute and rounding methods; applies only when a specification cites it; rounds half to even. Sources: https://www.astm.org/news/absolute-rounding-conformity-specification-nd23 ; a free 1990 copy: https://archive.org/download/gov.law.astm.e29.1990/astm.e29.1990.pdf
- **USP General Notices 7.20:** round to the limit's decimal places; round 5 up; do not round before the final value. Sources: https://pharmtech.com/view/rounding-results-comparison-specification ; https://jira.hl7.org/secure/attachment/15680/USP-NF%20rounding%20rules.pdf (2009 copy)
- **17025:** 6.5.2 SI traceability, 6.4.13(f) reference-material validity, 7.8.2.1(m) units. [17025]

### Inferences
- Units stored with every result.
- The raw full-precision value kept separate from the reported, rounded value.
- The rounding rule set per specification and recorded with the result.
- Lots carry certificate, traceability, open date and expiry, and expired lots are blocked.
- An instrument's calibration status is checked before a result is accepted.

### Gaps
- The current editions of USP <1010> and E29 were not confirmed.
