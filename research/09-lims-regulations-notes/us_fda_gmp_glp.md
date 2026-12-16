# US FDA regulations and guidance binding a LIMS in GMP drug QC and GLP nonclinical labs

Research date: 2026-12-16. Regulation text was read from Cornell LII mirrors of the eCFR, because ecfr.gov redirected automated fetches to an "unblock" page. FDA guidance text was read from the FDA PDFs themselves. "LIMS-REQ" lines are testable requirements derived from the cited text. Guidance is non-binding ("should"). Regulations are binding ("shall" / "must").

## 1. 21 CFR Part 11: Electronic Records; Electronic Signatures

### Takeaway
Part 11 binds any electronic record that a predicate rule (Part 211, Part 58, etc.) requires, and any e-signature on one. FDA's 2003 Scope and Application guidance still applies. Under it, FDA uses enforcement discretion only on 11.10(a) validation, (b) copies, (c) retention, (e) audit trail, (k)(2) and legacy systems, and still enforces access, operational, authority and device checks, training, accountability, documentation control, and all e-signature sections. The predicate rules (211.68, 211.194, 58.130(e)) still require the same outcomes, so in practice a GMP LIMS must meet all of 11.10.

### Cited Findings
**Status and text.** The full text is free at https://www.ecfr.gov/current/title-21/chapter-I/subchapter-A/part-11 and, as a mirror, https://www.law.cornell.edu/cfr/text/21/part-11. The rule took effect 20 Aug 1997. 11.100(c) was amended at 88 FR 13018 (2 Mar 2023) to point non-repudiation letters to an FDA web page. — [LII 11.100](https://www.law.cornell.edu/cfr/text/21/11.100)

**11.10 Controls for closed systems** — [LII 11.10](https://www.law.cornell.edu/cfr/text/21/11.10)
- (a) "Validation of systems to ensure accuracy, reliability, consistent intended performance," and the ability to discern invalid or altered records.
  - LIMS-REQ: a validated intended use; the system detects and flags records altered outside the application, for example by checksum or hash.
- (b) "The ability to generate accurate and complete copies of records in both human readable and electronic form" that FDA can inspect and copy.
  - LIMS-REQ: export a complete record, with metadata, audit trail and signatures, as both PDF and a machine-readable file.
- (c) "Protection of records to enable their accurate and ready retrieval throughout the records retention period."
- (d) "Limiting system access to authorized individuals."
- (e) "secure, computer-generated, time-stamped audit trails to independently record the date and time" of operator entries and of actions that create, modify or delete records. Record changes must not obscure earlier information. The audit trail is kept at least as long as the record and is available to FDA.
  - LIMS-REQ: the system writes the audit trail itself and no user can edit it. Every create, modify and delete event logs the user, the timestamp, and the old and new values. Deleting data never removes the earlier value from view.
- (f) "operational system checks to enforce permitted sequencing of steps and events, as appropriate."
  - LIMS-REQ: workflow gates. For example, a result cannot be approved before review, and a sample cannot be released before every test is complete.
- (g) "authority checks to ensure that only authorized individuals can use the system", e-sign records, access input/output devices, alter records, or perform the operation.
  - LIMS-REQ: role-based permissions checked on every action.
- (h) Device checks to determine "the validity of the source of data input or operational instruction".
  - LIMS-REQ: an instrument or terminal ID is recorded and checked against an allow-list.
- (i) People who develop, maintain or use the system have the education, training and experience for their tasks.
  - LIMS-REQ: a training-record check gates access to a method or role. This is commonly implemented in the LIMS; the requirement itself is organisational.
- (j) Written policies hold individuals accountable for actions under their e-signatures.
- (k) Control over the distribution of, access to and use of system documentation, and (k)(2) "Revision and change control procedures to maintain an audit trail" of systems documentation.

**11.30 Open systems.** Open systems apply the 11.10 controls "as appropriate" plus measures "such as document encryption and use of appropriate digital signature standards" to ensure authenticity, integrity and confidentiality from creation to receipt. A SaaS LIMS reached over the internet may be argued as open; this is a classification the customer must document. — [LII 11.30](https://www.law.cornell.edu/cfr/text/21/11.30)

**11.50 Signature manifestations.** A signed record shows "(1) The printed name of the signer; (2) The date and time when the signature was executed; and (3) The meaning (such as review, approval, responsibility, or authorship)". These items fall under the same controls as the record and appear in every human-readable form: screen and printout. — [LII 11.50](https://www.law.cornell.edu/cfr/text/21/11.50)
- LIMS-REQ: every signature display and report shows the full name, the date/time with time zone, and the meaning.

**11.70 Signature/record linking.** Signatures are "linked to their respective electronic records to ensure that the signatures cannot be excised, copied, or otherwise transferred to falsify an electronic record by ordinary means." — [LII 11.70](https://www.law.cornell.edu/cfr/text/21/11.70)
- LIMS-REQ: the signature is bound to a hash of the record version it signed. Changing the record afterwards invalidates the signature or shows it as applying to an earlier version.

**11.100 General.** (a) Each e-signature is "unique to one individual and shall not be reused by, or reassigned to, anyone else". (b) The organisation verifies identity before assigning one. (c) The organisation certifies to FDA, by a handwritten-signed letter of non-repudiation, that e-signatures are legally binding. — [LII 11.100](https://www.law.cornell.edu/cfr/text/21/11.100)
- LIMS-REQ: user IDs are never deleted or recycled; a disabled account keeps its ID forever.

**11.200 Components and controls.** A non-biometric signature uses "at least two distinct identification components such as an identification code and password".
- In a single continuous session, the first signing uses all components and later signings use at least one private component. Outside a continuous session, each signing uses all components.
- Signatures are used only by their genuine owners, and misuse must require "collaboration of two or more individuals". Biometric signatures must be unusable by anyone other than their owner.
- — [LII 11.200](https://www.law.cornell.edu/cfr/text/21/11.200)
- LIMS-REQ: the signing dialog re-prompts for the password, and for the ID too if outside a continuous session. An administrator cannot learn or set a user's working password, so one person alone cannot sign as another.

**11.300 ID code/password controls.**
- (a) Each ID+password combination is unique.
- (b) Issuances are periodically checked, recalled or revised, for example by password aging.
- (c) Lost or compromised tokens are deauthorised electronically.
- (d) "transaction safeguards to prevent unauthorized use ... and to detect and report in an immediate and urgent manner any attempts at their unauthorized use".
- (e) Token and card devices are tested initially and periodically.
- — [LII 11.300](https://www.law.cornell.edu/cfr/text/21/11.300)
- LIMS-REQ: password expiry, account lockout after failed attempts, and a real-time alert to security or admin.

**2003 guidance "Part 11, Electronic Records; Electronic Signatures — Scope and Application" (Aug 2003; still current, not superseded for GMP).** Full text: https://www.fda.gov/media/75414/download
- FDA interprets Part 11 narrowly. It intends to "exercise enforcement discretion with regard to part 11 requirements for validation, audit trails, record retention, and record copying", and for legacy systems in place before 20 Aug 1997.
- FDA intends "to enforce all other provisions of part 11", naming: access limits, operational checks, authority checks, device checks, training, accountability policies, systems-documentation controls, 11.30, and 11.50/11.70/11.100/11.200/11.300.
- On audit trails, "Persons must still comply with all applicable predicate rule requirements related to documentation of, for example, date (e.g., § 58.130(e)), time, or sequencing of events, as well as any requirements for ensuring that changes to records do not obscure previous entries."
- — [FDA Part 11 Scope & Application PDF](https://www.fda.gov/media/75414/download)

**2024 final guidance "Electronic Systems, Electronic Records, and Electronic Signatures in Clinical Investigations: Questions and Answers" (Oct 2024, docket FDA-2017-D-1105).** It finalises the March 2023 draft and supersedes the May 2007 "Computerized Systems Used in Clinical Investigations" guidance. Its scope is clinical investigations, not GMP QC. — [FDA guidance page](https://www.fda.gov/regulatory-information/search-fda-guidance-documents/electronic-systems-electronic-records-and-electronic-signatures-clinical-investigations-questions); [Federal Register notice 2 Oct 2024](https://www.govinfo.gov/content/pkg/FR-2024-10-02/html/2024-22562.htm)
- Q12 is FDA's clearest current statement of audit-trail content. Components "must include (1) the date and time the data element or information was entered or modified ..., (2) the individual making the change (e.g., user ID and user role), and (3) the old value and the new value." The audit trail "should include the reason for the change if applicable". "Audit trails should be protected from modification and from being disabled." FDA recommends the audit trail "be retained in a format that is searchable and sortable." — [FDA PDF](https://www.fda.gov/media/166215/download)
- Q13: not every keystroke, but "deliberate actions that a user takes to create, modify, or delete electronic records (e.g., save or submit)". Edits to completed fields are captured. — [FDA PDF](https://www.fda.gov/media/166215/download)

### Inferences
- A GMP LIMS vendor should treat enforcement discretion as irrelevant in practice. 211.68(b), 211.194(a) and 58.130(e) independently require attribution, change history that does not obscure earlier entries, complete data and backup. Every 2025-26 warning letter below cites predicate rules (211.68(b), 211.194), not Part 11.
- The 2024 clinical Q&A is not binding on GMP QC labs, but it gives the most explicit FDA wording for audit trail fields: who and role, when, old and new value, reason, cannot be disabled, searchable and sortable. It is a good acceptance oracle.

### Gaps
- ecfr.gov blocked automated retrieval, so I could not confirm the eCFR "up to date as of" stamp. LII mirrors eCFR, and its text matches the known current text, including the 2023 amendment to 11.100(c).
- I found no evidence that FDA has finished the "re-examination of part 11" promised in 2003. Part 11 is unchanged except for the 2023 11.100(c) edit.

## 2. 21 CFR Part 211 (CGMP finished pharmaceuticals) and Part 58 (GLP): lab-record requirements

### Takeaway
Part 211 Subparts I (Laboratory Controls) and J (Records) are the binding source of most LIMS behaviour in GMP drug labs:
- QU-approved specifications and methods
- contemporaneous documentation
- complete data from all tests
- second-person review
- investigation of every failure
- record retention to expiry + 1 year
- input/output checks and backup

Part 58 adds a GLP audit-trail rule (58.130(e)), protocol conformance, specimen identity, and archive retention.

### Cited Findings
Full text is free. Part 211 is at https://www.ecfr.gov/current/title-21/chapter-I/subchapter-C/part-211 (mirror https://www.law.cornell.edu/cfr/text/21/part-211). Part 58 is at https://www.ecfr.gov/current/title-21/chapter-I/subchapter-A/part-58 (mirror https://www.law.cornell.edu/cfr/text/21/part-58).

**211.68 Automatic, mechanical and electronic equipment** — [LII 211.68](https://www.law.cornell.edu/cfr/text/21/211.68)
- (a) Computers used in manufacture or holding are "routinely calibrated, inspected, or checked according to a written program designed to assure proper performance", with written records.
- (b) "Appropriate controls shall be exercised over computer or related systems to assure that changes in master production and control records or other records are instituted only by authorized personnel. Input to and output from the computer ... shall be checked for accuracy." The degree of input/output verification is "based on the complexity and reliability" of the system.
- (b) also requires that a "backup file of data entered" is maintained. Where calculations are eliminated by computerisation, "a written record of the program shall be maintained along with appropriate validation data". Backups must be "exact and complete and ... secure from alteration, inadvertent erasures, or loss".
- (c) Automated equipment can satisfy the "second person" check in 211.101(c)/(d), 211.103, 211.182 and 211.188(b)(11) if one person checks the equipment's performance.
- LIMS-REQ:
  - role permissions on spec, method and result edits
  - verification of instrument-interface and manual-entry transcription
  - calculation engines validated and version-controlled
  - exact, complete, immutable backups with tested restore

**211.84 Testing and approval or rejection of components.** (a) Each lot of components, containers and closures is "withheld from use until the lot has been sampled, tested, or examined, as appropriate, and released for use by the quality control unit". (b)–(c) Representative sampling follows statistical criteria. Composites of top, middle and bottom subdivisions are not allowed where subdivision is required. Sample containers are identified with material name, lot number, container sampled, date and sampler. (d) sets identity testing and supplier-COA reliance; this was not read in full here. — [LII 211.84](https://www.law.cornell.edu/cfr/text/21/211.84)
- LIMS-REQ: lot status Quarantine → Released/Rejected, set only by a QU role; sample labels carry the 211.84(c)(5) fields; sampling-plan computation.

**211.160 Laboratory controls (general)** — [LII 211.160](https://www.law.cornell.edu/cfr/text/21/211.160)
- (a) Specifications, standards, sampling plans and test procedures, "including any change", are "drafted by the appropriate organizational unit and reviewed and approved by the quality control unit". The requirements "shall be documented at the time of performance". "Any deviation ... shall be recorded and justified."
- (b) Controls are "scientifically sound", and samples are "representative and adequately identified".
- (b)(4) Instruments are calibrated to a written schedule with limits and remedial actions. "Instruments ... not meeting established specifications shall not be used."
- LIMS-REQ:
  - specification and method master data go through a draft → QU approval workflow with versions
  - contemporaneous entry, with server timestamps
  - a deviation record with a mandatory justification
  - instrument calibration status blocks use of an overdue or failed instrument (an interlock)

**211.165 Testing and release for distribution** — [LII 211.165](https://www.law.cornell.edu/cfr/text/21/211.165)
- (a) Each batch is tested for conformance to final specs, including the identity and strength of each active ingredient, "prior to release".
- (c) Sampling and testing plans are written and followed.
- (d) Acceptance criteria include "appropriate statistical quality control criteria".
- (e) Test-method accuracy, sensitivity, specificity and reproducibility are "established and documented".
- (f) Products failing specs "shall be rejected".
- LIMS-REQ: batch release is blocked until every specified test has an approved result; an OOS result forces a reject or investigation path.

**211.180 General requirements (records)** — [LII 211.180](https://www.law.cornell.edu/cfr/text/21/211.180)
- (a) Batch records are retained ≥1 year after the batch's expiry, or 3 years after distribution for certain OTC products without expiry dating.
- (c) Records are "readily available for authorized inspection". Records retrievable electronically from another location qualify.
- (d) Records may be "original records or as true copies".
- (e) Data support an annual product review, including the 211.192 investigations.
- LIMS-REQ:
  - retention rules keyed to batch expiry
  - no purge before the retention date
  - trending and APR (annual product review) extracts

**211.192 Production record review** — [LII 211.192](https://www.law.cornell.edu/cfr/text/21/211.192)
- Production and control records are "reviewed and approved by the quality control unit ... before a batch is released".
- "Any unexplained discrepancy ... or the failure of a batch or any of its components to meet any of its specifications shall be thoroughly investigated, whether or not the batch has already been distributed."
- The investigation "shall extend to other batches" that may be associated.
- "A written record of the investigation shall be made and shall include the conclusions and followup."
- LIMS-REQ: every OOS automatically opens an investigation record linked to the result. The record supports linking other affected batches and requires a conclusion and follow-up before closure.

**211.194 Laboratory records** — [LII 211.194](https://www.law.cornell.edu/cfr/text/21/211.194)
- (a) Laboratory records include "complete data derived from all tests":
  - (1) sample description: source, quantity, lot, date sampled, date received
  - (2) each method used, with the location of validation data; compendial methods need only a reference, but suitability is verified under actual conditions of use
  - (3) sample weight or measure
  - (4) "A complete record of all data secured in the course of each test, including all graphs, charts, and spectra"
  - (5) "all calculations ... including units of measure, conversion factors, and equivalency factors"
  - (6) results compared with specifications
  - (7) initials or signature of the tester and the date(s)
  - (8) the signature of "a second person showing that the original records have been reviewed for accuracy, completeness, and compliance"
- (b) Complete records of any method modification, with the reason and supporting data.
- (c)–(e) cover reference standards, calibration, and stability testing records (not read in full here).
- LIMS-REQ:
  - mandatory sample metadata fields
  - each result linked to a method version
  - raw-data and chromatogram attachments
  - calculations stored with units and factors
  - performer and date captured automatically
  - a separate reviewer signature, with self-review blocked

**Part 58 (GLP)**
- **58.130(e)** — [LII 58.130](https://www.law.cornell.edu/cfr/text/21/58.130)
  - "In automated data collection systems, the individual responsible for direct data input shall be identified at the time of data input."
  - "Any change in automated data entries shall be made so as not to obscure the original entry, shall indicate the reason for change, shall be dated, and the responsible individual shall be identified."
  - (c) Specimens are identified by test system, study, nature and date of collection.
  - LIMS-REQ: the reason for change is mandatory on every edit in GLP mode; specimen labels carry the 58.130(c) fields.
- **58.33** (study director): the protocol and its changes are approved and followed; data are accurately recorded and verified; unforeseen circumstances are noted; "All raw data, documentation, protocols, specimens, and final reports are transferred to the archives during or at the close of the study." — [LII 58.33](https://www.law.cornell.edu/cfr/text/21/58.33)
- **58.63** (equipment): equipment used to generate data is "adequately tested, calibrated and/or standardized". Records of maintenance and calibration, and of non-routine repairs (defect, discovery, remedial action), are kept. — [LII 58.63](https://www.law.cornell.edu/cfr/text/21/58.63)
- **58.190** (storage and retrieval): all raw data are retained in archives "for orderly storage and expedient retrieval". There is a named archivist. "Only authorized personnel shall enter the archives." Material is "indexed to permit expedient retrieval". — [LII 58.190](https://www.law.cornell.edu/cfr/text/21/58.190)
- **58.195** (retention): the shortest of:
  - ≥2 years after FDA approves the application the study supports
  - ≥5 years after submission
  - ≥2 years after study completion if never submitted
  - Wet specimens are kept only while their quality affords evaluation.
  - — [LII 58.195](https://www.law.cornell.edu/cfr/text/21/58.195)
  - LIMS-REQ: a study-level archive lock that makes records read-only on archive; archive access is a distinct role; retention clocks are keyed to submission and approval dates.
- **Status of GLP reform.** FDA proposed a "GLP Quality System" rewrite of Part 58 on 24 Aug 2016 (docket FDA-2010-N-0548). I found no final rule. A 2026 information-collection notice still treats current Part 58 as operative. — [Federal Register 2016-19875](https://www.govinfo.gov/content/pkg/FR-2016-08-24/html/2016-19875.htm); [FR 2026-08371 PDF](https://public-inspection.federalregister.gov/2026-08371.pdf)

### Inferences
- 58.130(e) is the only US regulation that explicitly demands a "reason for change" on automated data. Part 211 reaches the same result through the DI guidance (Q1c: "Documentation should include change justification for the reprocessing"). A LIMS should make the reason mandatory in both modes.
- In 211.194(a)(8) the reviewer is "a second person". The LIMS should technically prevent the performer from being the reviewer of the same result.

### Gaps
- I did not read 211.84(d)–(e), 211.188, or 211.194(c)–(e) in full this session; 211.188 is cited indirectly through the DI guidance.
- The 2016 GLP proposed rule's final disposition (withdrawn, or still pending on the Unified Agenda) is not confirmed.

## 3. FDA "Data Integrity and Compliance With Drug CGMP: Questions and Answers" (Dec 2018, final)

### Takeaway
This is the current FDA statement on GMP data integrity. Issued by CDER, CBER and CVM, it has not been superseded. It turns 211.68, 211.180, 211.188 and 211.194 into concrete LIMS behaviour:
- audit trails reviewed with the record, before release
- no shared logins for actions
- admins independent of the record content
- dynamic records kept dynamic
- autosave on each entry
- invalidated data kept and shown to the QU
- no sample "trial" injections
- every reprocessing result kept

Full text: https://www.fda.gov/media/119267/download

### Cited Findings
All findings below are from the [FDA DI Q&A PDF](https://www.fda.gov/media/119267/download).

- **Q1a.** Data integrity means "completeness, consistency, and accuracy", with ALCOA: attributable, legible, contemporaneous, original or true copy, accurate. "System design and controls should enable easy detection of errors, omissions, and aberrant results throughout the data's life cycle."
- **Q1b.** Metadata, for example "date/time stamp ..., a user ID ..., the instrument ID ..., material status data, the material identification number, and audit trails", must be kept for the retention period. "The relationships between data and their metadata should be preserved in a secure and traceable manner."
- **Q1c.** An audit trail is "a secure, computer-generated, time-stamped electronic record that allows for reconstruction of the course of events relating to the creation, modification, or deletion of an electronic record." An HPLC audit trail includes "the user name, date/time of the run, the integration parameters used, and details of a reprocessing ... Documentation should include change justification for the reprocessing." Audit trails include both data-level events and system-level events, "such as attempts to access the system or rename or delete a file".
- **Q1d.** "Static" means a fixed record (paper, image). "Dynamic" means a format that allows interaction, for example reprocessing a chromatogram or changing a spreadsheet formula.
- **Q1e.** A backup is "a true copy of the original record that is maintained securely throughout the record retention period". It includes metadata and is "in the original format or in a format compatible with the original format". "Temporary backup copies ... would not satisfy" 211.68(b).
- **Q2 (invalidation).** Invalidating results "requires a valid, documented, scientifically sound justification." Even then, "the full CGMP batch record provided to the quality unit would include the original (invalidated) data, along with the investigation report".
  - LIMS-REQ: an invalidated result is never deleted or hidden from the QU review view; invalidation requires a linked investigation.
- **Q3 (workflow validation).** Each CGMP workflow is an intended use to validate. "If you validate the computer system but you do not validate it for its intended use, you cannot know if your workflow runs correctly." Effort is commensurate with risk, and the effect of non-CGMP functions on the same system must be assessed.
- **Q4 (access).** Restrict "the ability to alter specifications, process parameters, data, or manufacturing or testing methods by technical means where possible". "The system administrator role, including any rights to alter files and settings, should be assigned to personnel independent from those responsible for the record content." The firm keeps a list of authorised users and privileges per system.
  - LIMS-REQ: segregation of duties, so that an admin role cannot also hold analyst or approver roles; a user-access report per system.
- **Q5 (shared logins).** "When login credentials are shared, a unique individual cannot be identified through the login and the system would not conform". "Shared, read-only user accounts that do not allow the user to modify data or settings are acceptable for viewing data", but not for actions such as second-person review.
- **Q6 (blank forms).** Electronic worksheets and notebooks are controlled by the QU or by document control. Issued forms are numbered and reconciled. Incomplete or erroneous forms are kept, with a justification for their replacement.
  - LIMS-REQ: controlled issuance of worksheet templates, with a reconciliation of issued versus completed.
- **Q7 (who reviews audit trails).** "Personnel responsible for record review under CGMP should review the audit trails that capture changes to data associated with the record as they review the rest of the record". The QU reviews them under 211.192.
- **Q8 (how often).** Where a regulation sets the data-review frequency (211.188(b), or 211.22 before batch release), the audit-trail review follows it. Otherwise the frequency is risk-based.
  - LIMS-REQ: a filtered "review by exception" audit-trail view per result or batch, and a recorded attestation that the audit trail was reviewed before approval.
- **Q9.** Electronic true copies are acceptable if they preserve content, meaning, all metadata, and "the static or dynamic nature of the original records".
- **Q10 (printouts vs. dynamic records).** A pH meter or balance printout may be the original. But for dynamic data such as FT-IR spectral files, "a static record or printout is fixed and would not satisfy CGMP requirements to retain original records or true copies (§ 211.180(d))".
  - LIMS-REQ: store native instrument files, or links to an SDMS/CDS that keeps them, not only PDFs.
- **Q11.** E-signatures can replace handwritten ones in any CGMP record, including the 211.186(a) "full signature, handwritten", when they are securely linked under Part 11.
- **Q12 (when data becomes a record).** "When generated to satisfy a CGMP requirement, all data become a CGMP record." "FDA expects processes to be designed so that data required to be created and maintained cannot be modified without a record of the modification." Chromatographic data are saved "upon completion of each step or injection ... instead of at the end of an injection set". "Aborted or incomplete injections should be captured in audit trails and should be investigated and justified." A LIMS "can be designed to automatically save after each entry". It is "not acceptable to store electronic records in a manner that allows for manipulation without creating a permanent record."
- **Q13 (trial injections / testing into compliance).** "FDA prohibits sampling and testing with the goal of achieving a specific result or to overcome an unacceptable result". "FDA considers it a violative practice to use an actual sample in test, prep, or equilibration runs as a means of disguising testing into compliance." A sample used for system suitability should be "a properly characterized secondary standard ... from a different batch". "All data—including obvious errors and failing, passing, and suspect data—must be in the CGMP records".
- **Q14 (reprocessing).** It is not acceptable to save only final reprocessed results. "If chromatography is reprocessed, written procedures must be established and followed and each result retained for review".
  - LIMS-REQ: every result version is kept and visible to the reviewer.
- **Q15–16.** Tips of falsification go into the quality system; staff are trained in data integrity.
- **Q17.** Electronic records, including emails authorising release, are subject to inspection and copying.
- **Q18.** Remediation: scope and root cause, risk assessment, a global CAPA, possibly a third-party auditor.

### Inferences
- "Deleting data" has no legitimate place in this guidance. Every case is handled by invalidation with justification, and the original is retained. A LIMS should have no hard-delete path for GMP data; "delete" becomes a status change plus an audit entry.
- Q13 supports a LIMS check that flags injections or analyses on a production sample outside an approved sequence. This is mostly enforced at the CDS; the LIMS can reconcile expected against actual injections, if the CDS feeds it injection counts.

### Gaps
- In 2025-26 searches I found no newer FDA drug data-integrity guidance superseding the 2018 Q&A. Not finding one does not prove none exists.

## 4. FDA guidance "Investigating Out-of-Specification (OOS) Test Results for Pharmaceutical Production" (Oct 2006; Revision 1, May 2022)

### Takeaway
The May 2022 Revision 1 is current and replaces the 2006 version. It defines:
- Phase I (lab) and Phase II (full-scale) investigation
- retests capped by a predefined SOP limit, ideally by a second analyst
- no averaging of the original OOS result with retests
- outlier tests never used to invalidate chemical assays
- an averaging rule for replicate injections from one final preparation (added in 2022)
- a Field Alert Report within 3 working days for distributed NDA/ANDA batches

Full text: https://www.fda.gov/media/158416/download

### Cited Findings
All findings below are from the [FDA OOS guidance Rev. 1 PDF](https://www.fda.gov/media/158416/download) unless another source is named.

**Status.** Revision 1 was issued in May 2022. FDA describes it as mostly editorial ("quality unit" replaces "quality control unit"), with a new subsection on averaging results from the same final sample preparation and a clarification of outlier tests. — [RAPS, 18 May 2022 (trade press)](https://www.raps.org/resource/fda-updates-guidance-on-evaluating-out-of-specific.html); [FDA guidance page](https://www.fda.gov/regulatory-information/search-fda-guidance-documents/investigating-out-specification-test-results-pharmaceutical-production)

**Phase I trigger and scope.**
- "FDA regulations require that an investigation be conducted whenever an OOS test result is obtained (§ 211.192)." "Batch rejection does not negate the need to perform the investigation."
- The initial assessment is done "before test preparations ... are discarded". If no lab error is found, "a full-scale OOS investigation should be conducted".
- Contract labs convey data to the manufacturer's QU, which starts Phase II.
- A footnote says the guidance may be useful for out-of-trend results too.

**Analyst duties (III.A).**
- Use only calibrated instruments that meet specification, and honour system suitability.
- If reference standard responses show malfunction, "all of the data collected during the suspect time period should be properly identified and should not be used".
- Retain test preparations. "Inform the supervisor."
- "Analysts should not knowingly continue an analysis they expect to invalidate at a later time for an assignable cause".

**Supervisor assessment (III.B), seven steps.**
1. Discuss the method with the analyst.
2. Examine the raw data, including chromatograms and spectra.
3. Verify the calculations, and "determine if unauthorized or unvalidated changes have been made to automated calculation methods".
4. Confirm instrument performance.
5. Check reference standards and reagents.
6. Evaluate method performance against validation and historical data.
7. "Fully document and preserve records of this laboratory assessment."
- LIMS-REQ: a Phase I checklist object with these seven items; a calculation-version comparison.

**Phase II (IV): retesting (IV.B.1).**
- Retests use "the same homogeneous material that was originally collected".
- The plan often includes "retests performed by an analyst other than the one who performed the original test".
- "Testing into compliance" is "unscientific and objectionable".
- "The maximum number of retests to be performed on a sample should be specified in advance in a written standard operating procedure", and "should not be adjusted depending on the results obtained". The SOP has an end point, after which the batch is evaluated.
- Deviation from the SOP needs a QU-approved protocol before additional retesting.
- With a clearly identified lab error, retests substitute for the original, but "all original data must be retained (§ 211.180)".
- "If no laboratory or calculation errors are identified in the first test, there is no scientific basis for invalidating initial OOS results in favor of passing retest results. All test results, both passing and suspect, should be reported".
- LIMS-REQ:
  - a configurable maximum retest count per method or product, which the system enforces
  - a second-analyst preference, or a rule against the same analyst
  - the original result locked and always reported

**Resampling (IV.B.2).** Resampling is a new sample from additional units. It follows predetermined procedures and is justified, for example by evidence that the original sample was not representative.

**Averaging (IV.C.1).**
- Appropriate when the method specifies it, for example replicate injections with predefined replicate-variability limits.
- "all individual test results should normally be reported as separate values."
- Averaging the original OOS with retests "is not appropriate because it hides variability".
- Averaging is inappropriate for blend and content-uniformity tests.

**Outliers (IV.C.2).**
- Outlier test use is "determined in advance" in SOPs.
- Outlier tests may suit highly variable bioassays (USP <111>).
- For chemical tests an outlier test "should not be used to invalidate the suspect result". Footnote: "Outlier testing should not be used to invalidate chemical assays".

**Conclusion (V).**
- An invalidated result is not used for batch quality. Otherwise the OOS result counts, unless a full investigation shows it is not representative.
- V.B.1: if some replicates in a multi-preparation series are OOS and the average is in spec, "treat the average of these values as an OOS result".
- V.B.2 (new in 2022): with predefined replicate injections from the same final preparation, and variability criteria met, "the result of any individual replicate in and of itself should not cause the reportable result to be OOS."
- V.B.3: a borderline low assay that is within spec should still raise concern.
- V.C: a Field Alert Report (21 CFR 314.81(b)(1)(ii)) is due within 3 working days for distributed NDA/ANDA batches, unless the OOS is invalidated within 3 days, with a follow-up when the investigation closes.
- LIMS-REQ:
  - the spec engine evaluates each individual result against spec as well as the reportable mean, except for the defined replicate-injection case
  - a 3-working-day FAR timer when the OOS batch is distributed

### Inferences
- The guidance sets no fixed calendar deadline for closing an investigation, only "timely". The often-quoted "30 days" comes from firm SOPs, not this text. I found no 30-day requirement in Rev. 1.

### Gaps
- I did not read the full resampling section text.

## 5. FDA Computer Software Assurance (CSA)

### Takeaway
CSA final guidance was issued 24 Sep 2025 by CDRH and CBER. It was re-issued on 3 Feb 2026 as "Computer Software Assurance for Production and Quality Management System Software" to align with the QMSR (21 CFR 820, which incorporates ISO 13485 and took effect 2 Feb 2026). It is a device guidance; CDER is not an issuing centre. For a drug or chemical QC LIMS it is persuasive but not directly applicable. The drug-side expectation is still "validated for intended use, commensurate with risk" (DI Q&A Q3; 211.68).

### Cited Findings
- The current version is dated February 2026 (page current as of 02/03/2026). Issuers are CDRH and CBER; CDER is not listed. Docket FDA-2022-D-0795. It supersedes the 24 Sep 2025 final guidance "Computer Software Assurance for Production and Quality System Software". The listed products are medical devices and digital health. — [FDA CSA guidance page](https://www.fda.gov/regulatory-information/search-fda-guidance-documents/computer-software-assurance-production-and-quality-management-system-software)
- The guidance supplements "General Principles of Software Validation" (2002) and supersedes its Section 6. It is risk-based and "least-burdensome". Assurance activities are scaled to "reasonably foreseeable risks". The final version adds examples for automation tools, data analytics, AI/ML and cloud (IaaS/PaaS/SaaS), and more detail on relying on vendor information. — [Hogan Lovells (law firm)](https://www.hoganlovells.com/en/publications/fda-finalizes-computer-software-assurance-guidance-for-production-and-quality-system-software); [RAPS (trade press)](https://www.raps.org/resource/fda-finalizes-device-production-and-quality-system.html); [NSF (consultant)](https://www.nsf.org/life-science-regulatory-news/fda-final-guidance-computer-software-assurance-csa)
- The final PDF is at https://www.fda.gov/media/188844/download. It was surfaced by search; I did not read it this session.

### Inferences
- For a LIMS vendor, CSA's practical effect is permission to:
  - use unscripted and exploratory testing for lower-risk functions
  - focus scripted testing on functions with high process risk (result calculation, spec evaluation, release gating, audit trail, e-signature)
  - lean on vendor test evidence
- This is how the 2022 draft framed it. I did not re-verify the wording against the 2026 text, so treat these terms as unconfirmed for the final.
- Drug manufacturers widely adopt CSA thinking alongside GAMP 5 (2nd ed.), but in drug inspections FDA still cites 211.68 and 211.63 "intended use".

### Gaps
- I did not extract the final CSA text: the definitions of "high process risk", the "intended use" categories, and the record expectations. The PDF is at the URL above.
- I found no CDER statement adopting CSA for drug CGMP.

## 6. USP general chapters touching a LIMS (<1058>, <1029>, <1224>, <1225>)

### Takeaway
USP chapters bind through compendial status and FDA expectation. Chapters numbered above 1000 are informational, but FDA cites <1058> in practice. <1058> (2017 version, "Analytical Instrument Qualification") is very likely still the official text as of Dec 2026. A lifecycle rewrite, retitled "Analytical Instrument and System Qualification" (AISQ), was proposed in PF 51(2) in 2025 and was the subject of a USP workshop in June 2026. Its official date is unconfirmed. USP text is paywalled through the USP-NF subscription.

### Cited Findings
- The current official <1058> was published in the First Supplement to USP 40 and has been official since 1 Aug 2017. It uses the 4Qs model: DQ, IQ, OQ, PQ. Instruments are in groups A, B and C, and software is qualified with the instrument. — [ECA/GMP-compliance (consultant)](https://analytical.gmp-compliance.org/news/news-detail/revised-usp-chapter-1058-on-analytical-instrument-qualification.html); [Agilent white paper (vendor)](https://www.agilent.com/cs/library/whitepaper/public/5994-9418EN_led_1058_whitepaper.pdf)
- The proposed revision, retitled "Analytical Instrument and System Qualification", appeared in PF 51(2). It uses a three-stage lifecycle: specification/selection, installation/qualification, and ongoing performance verification. — [GMP-compliance (consultant)](https://www.gmp-compliance.org/gmp-news/proposed-update-to-usp-1058-on-analytical-instrument-and-system-qualification); [Spectroscopy Online, 1 May 2025 (trade press)](https://www.spectroscopyonline.com/view/an-enhanced-approach-to-analytical-instrument-and-system-qualification)
- USP held an AISQ virtual workshop on 23–25 June 2026, describing the chapter as revised to a lifecycle approach. — [USP workshop page](https://www.usp.org/events-training/analytical-instrument-and-system-qualification); [USP 2026 agenda PDF](https://www.usp.org/sites/default/files/usp/document/events-training/aisq-2026-workshop-agenda.pdf)
- The sources conflict on official status.
  - Most say the 2017 text is still official: [Lab Manager (trade press)](https://www.labmanager.com/hplc-qualification-under-usp-1058-analytical-instrument-qualification-in-practice-36323).
  - One consultant page claims the revised chapter became official on 1 June 2026: [PQMS (consultant)](https://www.pqms.com/instrument-classification-usp-1058/). This is uncorroborated.
- USP-NF online, with the official text: https://doi.usp.org/USPNF/USPNF_M1124_10101_01.html (subscription).

### Inferences
- For a LIMS, <1058>/AISQ matters in two ways:
  - The LIMS holds the instrument master: qualification status, calibration due dates, and group classification. Under 211.160(b)(4) and 58.63 it should block use of instruments that are unqualified or past their calibration date.
  - Under AISQ, the LIMS itself, as a "system", is more clearly in scope for lifecycle qualification and periodic review.
- From general knowledge, not verified this session (treat as unsourced):
  - <1029> "Good Documentation Guidelines" sets ALCOA-style documentation rules for lab records.
  - <1224> "Transfer of Analytical Procedures" defines comparative testing, co-validation, revalidation and transfer waivers; a LIMS tracks method versions and transfer status by site.
  - <1225> "Validation of Compendial Procedures" lists validation characteristics: accuracy, precision, specificity, detection limit, quantitation limit, linearity, range, robustness.
  - <1225> was being revised to align with ICH Q2(R2) and Q14, alongside <1220> "Analytical Procedure Life Cycle".

### Gaps
- I could not confirm from usp.org whether the revised <1058> is official as of Dec 2026. Check USP-NF "Currently Official" status.
- I did not verify the <1029>, <1224> or <1225> texts or their revision status; USP text is behind a paywall. The descriptions above come from my general knowledge and need a primary check.

## 7. Recent FDA warning letters citing lab data integrity (LIMS, CDS, audit trail, shared accounts, deletion)

### Takeaway
The 2025–26 letters repeat one pattern:
- shared or generic logins and analysts with admin rights on CDS and instrument PCs
- deleted sequences or files
- missing or unreviewed audit trails
- no SOP for audit-trail review before release

FDA cites predicate rules (211.68(b), 211.194(a), 211.192, 211.160), not Part 11. It requests a standard remediation: an independent assessment of every lab system's configuration, admin rights, unique IDs, audit trails, backup and validation. These letters are the inspector's checklist that a LIMS and its integrations must survive.

### Cited Findings
- **Ava Inc., 14 Apr 2026 (WL 721180).** Cited 211.68(b): "utilized a common username and password to access high performance liquid chromatography (HPLC) equipment used for impurity testing"; "analysts had administrator privileges to modify and delete data". Investigators "found multiple deleted gas chromatography (GC) analytical sequences in the recycle bin, including sequences used for system suitability and stability analysis". Cited 211.194(a): the FTIR audit trail "showed no activity from September 23 to 30, 2025" while testing records claimed testing in that window. Also: "Analysts frequently conducted trial injections" (211.160(b)); no OOS investigations for OOS trial injections (211.192); no written procedure to review audit trails and raw data before batch release (211.160(a)). — [FDA WL Ava Inc.](https://www.fda.gov/inspections-compliance-enforcement-and-criminal-investigations/warning-letters/ava-inc-721180-04142026)
- **Unipack LLC, 19 Dec 2025 (WL 716621).** Cited 211.194(a), "Inadequate electronic records controls". Analysts "had administrative rights on your chromatographic systems that allowed them to alter and delete data, files, and folders, including your spreadsheet used for assay calculations". The audit trail showed "multiple 'deleted system' and 'deleted project' errors with no assessment report completed". These deficiencies had been raised at previous inspections. HPLC audit trails showed a stability sample injected but never processed or recorded. Notebook entries were not contemporaneous. Inadequate OOS investigations were cited under 211.192. — [FDA WL Unipack](https://www.fda.gov/inspections-compliance-enforcement-and-criminal-investigations/warning-letters/unipack-llc-716621-12192025)
- **Wisconsin Pharmacal Company LLC, 22 Aug 2025 (WL 320-25-103).** Cited 211.68(b): the firm "did not appropriately control administrative privileges for file modification and deletion" in Agilent OpenLab for LC and GC release testing. It did not review audit trails or raw data before release and had no SOP for it. FDA requested:
  - an independent assessment and a system inventory
  - a list of all administrators, with "how testing personnel will be segregated from administrator rights"
  - confirmation of unique credentials
  - policies prohibiting data deletion
  - retention and backup rules
  - second-person review, per-system CAPA, and interim controls
  - — [FDA WL Wisconsin Pharmacal](https://www.fda.gov/inspections-compliance-enforcement-and-criminal-investigations/warning-letters/wisconsin-pharmacal-company-llc-710329-08222025)
- **NWL Netherlands Services B.V., 1 Apr 2025 (WL 701206).** Cited 211.68(b): "you did not establish unique usernames and passwords, and laboratory staff had administrator rights allowing uncontrolled access to delete or modify" HPLC, GC and FTIR files. The firm "did not adequately maintain backups of data generated by your laboratory equipment". Inadequate investigations into repeated out-of-limit micro results were cited under 211.192. — [FDA WL NWL Netherlands](https://www.fda.gov/inspections-compliance-enforcement-and-criminal-investigations/warning-letters/nwl-netherlands-services-bv-701206-04012025)
- **Older precedent with the same pattern.** Qinhuangdao Zizhu (24 Apr 2017): a shared HPLC login used to delete original data. Adamson Analytical Laboratories (2 Aug 2016) and VUAB Pharma (27 May 2015): shared HPLC passwords. These are from search snippets; I did not re-read the letters. — [FDA WL Qinhuangdao Zizhu](https://www.fda.gov/inspections-compliance-enforcement-and-criminal-investigations/warning-letters/qinhuangdao-zizhu-pharmaceutical-co-517793-04242017); [Adamson](https://www.fda.gov/ICECI/EnforcementActions/WarningLetters/2016/ucm514910.htm); [VUAB](https://www.fda.gov/ICECI/EnforcementActions/WarningLetters/2015/ucm448433.htm)
- **Citation frequency.** A consultant analysis of 2026 data-integrity letters says most DI findings are cited under quality-unit and lab-records sections rather than 211.68(b). Its figures (96 letters, 3 citing 211.68(b)) could not be reconciled with another blog's FY2025 count (110 citations of 211.68(b) sub-lines). Treat both as unverified secondary data. — [Sakara Digital (vendor blog)](https://sakaradigital.com/blog/data-integrity-warning-letters-2026-patterns/); [Complere (vendor blog)](https://complere.tech/resources/blog/warning-letter-trends/)

### Inferences
- Testable acceptance criteria that follow directly from these letters:
  1. No shared or generic accounts can perform write actions.
  2. Admin and analyst roles are mutually exclusive per user.
  3. No user, admin included, can hard-delete GMP data, and every delete attempt is audit-logged.
  4. Audit trails cannot be disabled and show no gaps; a heartbeat or continuity check would expose an "audit trail shows no activity" mismatch like the Ava FTIR finding.
  5. The release workflow requires a recorded audit-trail review step.
  6. The system reconciles injected against reported or processed results, which catches the Unipack "injected but not processed" and Ava "trial injection" patterns.
  7. Backups are verified.
- Most cited failures sit in the CDS or instrument layer (OpenLab, standalone HPLC, GC, FTIR PCs). A LIMS that integrates with the CDS and pulls its audit trail and injection metadata into the review screen covers the exact gap FDA cites: "no review of audit trails/raw data before release".

### Gaps
- I did not find a 2025–26 letter that names a LIMS product (as opposed to a CDS or instrument software). Most findings target chromatography and spectroscopy data systems.
- I did not open the redacted FDA document at https://www.fda.gov/media/191003/download. A search snippet describes "Admin" accounts used for potency release testing since May 2025, but its date and type are unconfirmed.
