# Predicate rules and inspectors set A-LIMS's oracles

A LIMS in a GMP quality control laboratory is bound less by "Part 11" alone than by a stack of three layers. The first is the **predicate rules**, which say what laboratory records must contain and how they are reviewed: in the US, 21 CFR 211 (finished pharmaceuticals) and 21 CFR 58 (GLP); in the EU, GMP Guide Chapters 4 and 6. The second is the **computerised-system rules**: 21 CFR Part 11, EU GMP Annex 11 (2011, still in force), ISO/IEC 17025:2017 clause 7.11 for accredited testing labs, and CLIA for clinical labs. The third is **inspectorate guidance**, which turns both into concrete system behaviour: FDA's 2018 data-integrity Q&A, the 2022 OOS guidance, PIC/S PI 041-1, MHRA 2018, WHO TRS 1033 Annex 4 and OECD GLP No. 17. The July 2025 draft of Annex 11 is not yet adopted, but it is the most explicit statement of what a modern LIMS must do. Inspectors already apply most of it through PI 041-1. These sources agree on one testable core:

- an always-on, uneditable audit trail recording who (with role), what (old and new value), when (with time zone) and why
- unique personal accounts, with administrators separated from analysts
- e-signatures that show name, date/time and meaning, are bound to the record version they signed, and require re-authentication
- no hard delete; invalidated and reprocessed results kept and shown to the reviewer
- second-person review, with self-review blocked
- OOS investigation with a retest cap fixed in advance and no averaging of the OOS result away
- validated, checked instrument interfaces in place of manual transcription
- backups that are complete and logically separate, with tested restores

Instruments in real QC labs reach the LIMS mostly through the chromatography data system (CDS) and vendor file exports, not through open standards. Commercial products compete on validation packages and integrations. Every maintained open-source LIMS assumes a server and a database. A-LIMS is a single HTML file writing to a shared folder, and that design leaves it unable, on its own, to establish identity, prevent tampering or control concurrent writes. Its "not validated, not Part 11" label is therefore accurate. The useful question is which requirements it can demonstrate in the application, and the final section lists them as oracles.

## Three layers of rules converge on one LIMS checklist

### US: the predicate rules carry the weight, and Part 11 shapes the electronic form

**Part 11 applies to any electronic record that a predicate rule requires, and to any e-signature on one.**

Section 11.10 requires the following for closed systems:

- validation that can "discern invalid or altered records"
- accurate and complete copies in human-readable and electronic form
- access limits
- "secure, computer-generated, time-stamped audit trails" whose changes "not obscure previously recorded information"
- operational sequencing checks
- authority checks
- device checks ([LII 11.10](https://www.law.cornell.edu/cfr/text/21/11.10))

The signature sections set further conditions:

- A signature must show the printed name, the date and time, and its meaning, such as review or approval ([LII 11.50](https://www.law.cornell.edu/cfr/text/21/11.50)).
- It must be linked so it "cannot be excised, copied, or otherwise transferred" ([LII 11.70](https://www.law.cornell.edu/cfr/text/21/11.70)).
- It is unique to one person and never reassigned ([LII 11.100](https://www.law.cornell.edu/cfr/text/21/11.100)).
- A non-biometric signature uses at least two components, such as an ID and a password ([LII 11.200](https://www.law.cornell.edu/cfr/text/21/11.200)).
- Password controls include periodic revision and "immediate and urgent" detection of misuse ([LII 11.300](https://www.law.cornell.edu/cfr/text/21/11.300)).

FDA's 2003 Scope and Application guidance is still current. It applies enforcement discretion only to validation, audit trails, record copying and retention, and it enforces everything else, including all of the signature sections ([FDA 2003](https://www.fda.gov/media/75414/download)).

That discretion is close to irrelevant in practice, because Part 211 independently requires the same outcomes:

- §211.68(b) requires that only authorised personnel change records, that computer input and output are "checked for accuracy", and that backups are "exact and complete and ... secure from alteration, inadvertent erasures, or loss" ([LII 211.68](https://www.law.cornell.edu/cfr/text/21/211.68)).
- §211.194(a) requires "complete data derived from all tests": sample description, method, weights, "all graphs, charts, and spectra", calculations "including units of measure, conversion factors, and equivalency factors", comparison with specification, the tester's identity and date, and the signature of "a second person" who reviewed the original records ([LII 211.194](https://www.law.cornell.edu/cfr/text/21/211.194)).
- §211.160 requires specifications and methods, "including any change", to be approved by the quality unit and documented "at the time of performance". It also requires that instruments failing calibration "shall not be used" ([LII 211.160](https://www.law.cornell.edu/cfr/text/21/211.160)).
- §211.192 requires every unexplained discrepancy or failure to meet specification to be "thoroughly investigated", extended to other affected batches, and closed with written conclusions and follow-up ([LII 211.192](https://www.law.cornell.edu/cfr/text/21/211.192)).
- §211.180 requires records to be kept at least one year past batch expiry ([LII 211.180](https://www.law.cornell.edu/cfr/text/21/211.180)).

For GLP, **§58.130(e) is the only US regulation that explicitly requires a reason for every change to automated data**, and it requires that the person entering data be identified at the time of entry ([LII 58.130](https://www.law.cornell.edu/cfr/text/21/58.130)). A 2016 proposed rewrite of Part 58 was never finalised, so the current text is the operative one ([Federal Register 2016](https://www.govinfo.gov/content/pkg/FR-2016-08-24/html/2016-19875.htm)).

Enforcement confirms where the weight sits. Four warning letters from April 2025 to April 2026 (Ava Inc., Unipack, Wisconsin Pharmacal, NWL Netherlands) cite §211.68(b), §211.194(a) and §211.192, not Part 11. The findings recur:

- shared HPLC logins
- analysts holding administrator rights that let them delete data
- deleted GC sequences found in the recycle bin
- an FTIR audit trail that "showed no activity" while records claimed testing in that window
- trial injections
- no procedure for reviewing audit trails before release
- inadequate backups

([FDA WL Ava 2026](https://www.fda.gov/inspections-compliance-enforcement-and-criminal-investigations/warning-letters/ava-inc-721180-04142026); [FDA WL Unipack 2025](https://www.fda.gov/inspections-compliance-enforcement-and-criminal-investigations/warning-letters/unipack-llc-716621-12192025); [FDA WL Wisconsin Pharmacal 2025](https://www.fda.gov/inspections-compliance-enforcement-and-criminal-investigations/warning-letters/wisconsin-pharmacal-company-llc-710329-08222025); [FDA WL NWL 2025](https://www.fda.gov/inspections-compliance-enforcement-and-criminal-investigations/warning-letters/nwl-netherlands-services-bv-701206-04012025)).

**The December 2018 FDA data-integrity Q&A is the most operational US text for a LIMS** ([FDA DI Q&A](https://www.fda.gov/media/119267/download)):

- It defines an audit trail as allowing "reconstruction of the course of events".
- Invalidated data stays in the record given to the quality unit (Q2).
- The administrator role should sit with "personnel independent from those responsible for the record content" (Q4).
- A shared login "would not conform", except for read-only viewing (Q5).
- Audit trails are reviewed with the record before release (Q7–Q8).
- A static printout of dynamic data such as FT-IR spectra does not satisfy record retention (Q10).
- A LIMS "can be designed to automatically save after each entry" (Q12).
- Every reprocessing result is "retained for review" (Q14).

The October 2024 Q&A on clinical-investigation systems is not GMP-binding, but it gives FDA's crispest list of audit-trail fields: date and time, user ID and role, old and new value, and reason where applicable. It also says audit trails should be "protected from modification and from being disabled" and kept "searchable and sortable" ([FDA 2024 Q&A](https://www.fda.gov/media/166215/download)). FDA's Computer Software Assurance guidance (final September 2025, reissued February 2026) is issued by the device centres CDRH and CBER, not by CDER, so it is persuasive rather than applicable for drug QC ([FDA CSA page](https://www.fda.gov/regulatory-information/search-fda-guidance-documents/computer-software-assurance-production-and-quality-management-system-software)).

### EU, UK and PIC/S: the 2011 texts are in force, and the 2025 drafts point the direction

**Annex 11 (revision of January 2011) and Chapter 4 (January 2011) are the texts in force as of December 2026.** The EudraLex Volume 4 index lists no revised Annex 11 and no Annex 22 ([EudraLex Vol 4](https://health.ec.europa.eu/medicinal-products/eudralex/eudralex-volume-4_en)).

Annex 11 is short, and the clauses that can be tested in a LIMS are these ([Annex 11, 2011](https://health.ec.europa.eu/document/download/8d305550-dd22-4dad-8463-2ddb4a1345f1_en?filename=annex11_01-2011_en.pdf)):

- §4.8: data migration is checked
- §5: "built-in checks" on electronic data exchange
- §6: critical manual entries get a second check
- §7: backups, with restore checked
- §8.2: batch-release printouts show whether data changed after entry
- §9: a risk-based audit trail of GMP-relevant changes and deletions, with the reason documented
- §12.4: operator identity with date and time
- §14: e-signatures permanently linked, with date and time
- §17: archive retrievability

Chapter 6 (in force since October 2014) sets the minimum test-record content in §6.17:

- the material and batch
- references to the specification and the method
- results "including observations and calculations"
- the test dates
- the initials of the tester and of the verifier of "the testing and the calculations"
- a clear approve or reject statement with a dated signature
- a reference to the equipment used

Chapter 6 also requires trending of critical results (§6.16, which adds that "any calculations should be critically examined") and qualified reference standards. Officially recognised primary standards are preferred, and secondary standards are permitted once their traceability to primary standards is documented (§6.20). Reagents and standards must be labelled with their preparation date, opening date and expiry, and for volumetric solutions with "the last date of standardisation and the last current factor" (§6.21) ([Chapter 6](https://health.ec.europa.eu/document/download/c74c8720-27bf-4252-808f-d65a206a90bb_en?filename=2014-11_vol4_chapter_6.pdf)).

**The 2025 consultation drafts are not in force.** Consultation ran from 7 July to 7 October 2025, and no adoption date has been published ([EC consultation](https://health.ec.europa.eu/consultations/stakeholders-consultation-eudralex-volume-4-good-manufacturing-practice-guidelines-chapter-4-annex_en)). The draft Annex 11 grows from 5 pages to 19 and converts expectations into explicit functions ([draft Annex 11](https://health.ec.europa.eu/document/download/40231f18-e564-4043-94de-c031f813d38b_en?filename=mp_vol4_chap4_annex11_consultation_guideline_en.pdf)):

- §10.2 names the case directly: transfer "from a laboratory instrument to a LIMS system" should "where possible, be based on validated interfaces rather than on manual transcriptions".
- §11 requires unique personal accounts, with shared accounts allowed only for read-only access; lockout after failed attempts, with an administrator unlock; an inactivity logout the user cannot change; a searchable access log; and segregation of duties.
- §12.2 requires the audit trail to capture the user "including the user's role", "the old and the new value", and the time "including the time zone". The system must "automatically prompt the user for, and register the reason".
- §12.3 requires the audit trail to be "enabled and locked at all times".
- §12.8 requires audit-trail review "prior to batch release".
- §12.9 states: "Flat and locked files are not acceptable, it should be possible to search and sort data."
- §13 requires full re-authentication when signing, a manifestation that includes role and meaning, and a signed record that becomes "unsigned" when it is changed. Where wet ink signs an electronic record, a hash of the record is printed on the signature page (§13.9).
- §16.3–16.4 require backups that are physically and logically separate from the original.

The draft Chapter 4 adds three points ([draft Chapter 4](https://health.ec.europa.eu/document/download/fa336a6e-753b-46fc-b53b-9178bacd8878_en?filename=mp_vol4_chap4_consultation_guideline_en.pdf)):

- It introduces ALCOA++, which adds "traceable" to ALCOA+.
- It says hybrid paper/electronic signing "should be avoided" (§4.70).
- It keeps batch documentation for one year after expiry or five years after QP certification, whichever is longer (§4.77).

The draft Annex 22 rules out generative AI and LLMs in critical GMP applications ([draft Annex 22](https://health.ec.europa.eu/document/download/5f38a92d-bb8e-4264-8898-ea076e926db6_en?filename=mp_vol4_chap4_annex22_consultation_guideline_en.pdf)).

**PIC/S PI 041-1 (July 2021) already says most of what the Annex 11 draft codifies** ([PI 041-1](https://picscheme.org/docview/4234)):

- A single access level with every user as administrator "is not acceptable".
- Systems where only the administrator can set a user's new password are incompatible with data integrity.
- Audit-trail entries are recorded "in true time"; one timestamp covering several critical steps is non-compliant.
- Auto-save cannot be disabled by users.
- Invalid entry formats must be rejected, and validation must prove that they are.
- Hybrid systems are "discouraged and should be replaced whenever possible".

MHRA's 2018 GxP guidance defines ALCOA+ and makes two further points: dynamic data "should remain available in that state", and repeated processing with modified parameters must stay visible ([MHRA 2018](https://assets.publishing.service.gov.uk/media/5aa2b9ede5274a3e391e37f3/MHRA_GxP_data_integrity_guide_March_edited_Final.pdf)). WHO TRS 1033 Annex 4 (2021) is the data-integrity text used in WHO prequalification. It was not read clause by clause for this report ([WHO](https://www.who.int/publications/m/item/annex-4-trs-1033)).

### GLP, ISO/IEC 17025 and clinical labs: same core, different emphasis

**OECD GLP Advisory Document No. 17 (2016) names the LIMS as a complex system that needs extensive lifecycle activity** ([OECD No. 17](https://www.bfr.bund.de/cm/349/No17_Application-of-GLP-Principles-to-Computerised-Systems_2022.pdf)):

- It forbids retrospective validation except with justification (paras 4–6).
- It requires "a clear differentiation of GLP data from non-GLP data" (paras 13–15).
- It says analysts should not control the audit-trail settings of their own system (para 27).
- It gives QA direct read-only access to the data (para 29).
- It treats spreadsheet templates and macros as in-house developed applications (paras 41–43).

**ISO/IEC 17025:2017 is the only standard that names "laboratory information management system(s)" in a clause** ([ISO/IEC 17025:2017, free Public.Resource.Org text](https://law.resource.org/pub/us/cfr/ibr/inc/iec/iec.17025.2017.pdf)):

- §7.11.2: validation "including the proper functioning of interfaces" before use, and authorised, documented and validated changes, including configuration changes.
- §7.11.3: protection from unauthorised access, tampering and loss, plus a log of system failures.
- §7.11.6: "Calculations and data transfers shall be checked in an appropriate and systematic manner."

Elsewhere in 17025:

- §7.5.2 requires amendments to keep "both the original and amended data and files", with the date, the altered aspect and the person responsible. It does not require a reason for the change.
- §7.8.2.1 lists the report contents, items (a) to (p).
- §7.8.6 requires a documented decision rule for any conformity statement.
- §7.8.8 requires an amended report to be identified as such and to reference the report it replaces.
- §6.4.13 requires equipment records to include software and firmware version, calibration dates and next due date, and reference materials with their "period of validity".

Accreditation bodies accredit laboratories, not LIMS products.

Clinical laboratories fall under CLIA. Section 493.1291 requires:

- data "accurately and reliably sent from the point of data entry" to the final report
- immediate alerts for critical values
- corrected reports that keep both the original and the correction

Section 493.1105 sets two-year retention for most records ([LII 493.1291](https://www.law.cornell.edu/cfr/text/42/493.1291); [LII 493.1105](https://www.law.cornell.edu/cfr/text/42/493.1105)). ISO 15189:2022 clause 7.6 covers information-system management and downtime plans. The standard is paywalled, but the FDIS draft is free from NATA ([NATA FDIS](https://nata.com.au/files/2022/09/ISO_FDIS_15189_E.pdf)).

The difference between the two kinds of system follows from these texts. A clinical LIS is built around the patient: orders, HL7, critical values and HIPAA. A QC LIMS is built around the batch: specifications, decision rules and certificates of analysis.

| Instrument | Jurisdiction / who it binds | Status (Dec 2026) | Full text |
|---|---|---|---|
| 21 CFR 11, 211, 58 | US drug GMP and GLP | Binding regulation | Free (eCFR, LII) |
| FDA DI Q&A 2018; OOS guidance Rev. 1 2022; Part 11 S&A 2003 | US drug GMP | Non-binding guidance, applied by inspectors | Free (fda.gov) |
| FDA CSA 2025/2026 | US devices (CDRH and CBER) | Final guidance; persuasive only for drug QC | Free |
| EU GMP Annex 11 (2011), Chapter 4 (2011), Chapter 6 (2014) | EU/EEA manufacturing and import authorisation holders | In force; GMP Guide | Free |
| Draft Annex 11, draft Chapter 4, draft Annex 22 (July 2025) | EU, with PIC/S | Draft, not adopted | Free |
| PIC/S PI 041-1 (2021), MHRA GxP DI (2018), WHO TRS 1033 Annex 4 | Inspectorates | Guidance; persuasive | Free |
| OECD GLP No. 17 (2016) | GLP test facilities | Advisory, applied by GLP monitoring authorities | Free |
| ISO/IEC 17025:2017 | Accredited testing and calibration labs | Binding through accreditation | Free via Public.Resource.Org |
| 42 CFR 493 (CLIA); ISO 15189:2022 | US clinical labs; accredited medical labs | Binding; binding through accreditation | CLIA free; 15189 paywalled (FDIS draft free) |
| USP <1058>; General Notices 7.20 | US compendial | <1058> informational; General Notices official | Paywalled |
| ISPE GAMP 5, 2nd ed. (2022); ASTM E1578 | Industry | Good practice | Paywalled |

## The audit trail, signature and identity rules are near-unanimous and directly testable

Laid side by side, the sources agree closely on the content of an audit-trail entry. Who made the change appears in Part 11 §11.10(e), Part 58 §58.130(e), Annex 11 §12.4 and draft §12.2, PI 041-1 §9.6 and ISO 17025 §7.5.2. The old value must stay visible ("not obscure") in every one of them. The new value, a timestamp and a link to the record are universal.

The sources diverge in three places:

- **Reason for change** is mandatory under GLP (§58.130(e)), the 2011 Annex 11 ("documented reason") and the draft Annex 11 (system-prompted). It is only "if applicable" in FDA's clinical Q&A, and it is absent from 17025 for data edits.
- **User role and time zone** appear only in the draft Annex 11 and FDA's 2024 Q&A.
- **Search and sort**, rather than a flat export, is explicit only in the draft Annex 11 §12.9 and FDA's 2024 Q&A.

A prototype built to the strictest common denominator (reason always prompted, role and time zone always recorded) satisfies all of them.

On signatures, the agreement is also strong. Every signature must show name, date and time, and meaning (§11.50; draft §13.6 adds username and role). It must be bound to its record so that a later change either is blocked or shows the record as unsigned (§11.70; Annex 11 §14; draft §13.8; PI 041-1 §9.5). Signing requires re-entry of credentials: the first signing in a session needs every component, and later ones need at least the private component (§11.200). The draft explicitly rejects "reliance on the session login" (draft §13.3).

On identity, every source forbids shared accounts for any action that writes. FDA DI Q&A Q5 and draft §11.1 both say so. FDA DI Q&A Q4, PI 041-1 §9.5, draft §11.10 and OECD No. 17 para 27 all require administrators to be independent of the content. FDA cites the failure of this rule more than any other in its 2025–26 warning letters.

**Inference.** These signature and identity rules are where A-LIMS's architecture matters most. A browser page opened from a file has no authenticated operating-system identity. Whatever user name the page records is self-asserted, and it cannot be the "two distinct identification components" of §11.200 unless the application verifies a secret against a store that the user cannot rewrite. A shared folder that every analyst can write to is, in effect, one storage account with full rights. That is the condition PI 041-1 calls "not acceptable", applied to the storage layer instead of the application.

## OOS, specifications and rounding: the lab logic a chemist can check by hand

**FDA's OOS guidance (Revision 1, May 2022) is the most algorithmic source in the set, which makes it a rich supply of oracles** ([FDA OOS Rev. 1](https://www.fda.gov/media/158416/download)).

Every OOS result triggers an investigation under §211.192, and "batch rejection does not negate the need" for one. Phase I is the laboratory assessment. The supervisor works through seven steps, including verifying the calculations and checking for "unauthorized or unvalidated changes" to automated calculation methods.

Retesting has fixed rules:

- Retests use "the same homogeneous material", and the plan often uses a second analyst.
- The maximum number of retests is fixed "in advance in a written standard operating procedure" and "should not be adjusted depending on the results obtained".
- If no laboratory error is found, there is "no scientific basis for invalidating initial OOS results in favor of passing retest results".

Averaging has rules too:

- Averaging the original OOS result with retests "is not appropriate because it hides variability".
- Averaging is never appropriate for content uniformity or blend tests.
- If some preparations are OOS while the mean is within limits, the mean is treated as OOS (V.B.1).
- New in 2022: for replicate injections from one final preparation that meet the predefined variability criteria, "the result of any individual replicate in and of itself should not cause the reportable result to be OOS" (V.B.2).

Outlier tests "should not be used to invalidate chemical assays". When an OOS result concerns a distributed NDA or ANDA batch, a Field Alert Report is due within three working days. The guidance sets no fixed deadline for closing an investigation; the commonly cited "30 days" comes from company SOPs.

**Rounding is governed by the specification's own convention.** USP General Notices 7.20 says to round only the final reported value, to the number of decimal places in the limit, with a 5 rounded up. The USP text is paywalled; this rule is reported by trade press and by an archived 2009 copy ([PharmTech](https://pharmtech.com/view/rounding-results-comparison-specification); [USP rounding copy](https://jira.hl7.org/secure/attachment/15680/USP-NF%20rounding%20rules.pdf)). ASTM E29 applies only when a specification cites it. Its free 1990 edition rounds half to even, and the current edition's rule was not confirmed ([ASTM news](https://www.astm.org/news/absolute-rounding-conformity-specification-nd23); [E29-1990](https://archive.org/download/gov.law.astm.e29.1990/astm.e29.1990.pdf)).

The two conventions disagree on exactly one case: a value whose next digit is a terminal 5. By USP rounding, 98.45 against a one-decimal limit becomes 98.5; by half-to-even it becomes 98.4. That makes the terminal-5 case the single most useful rounding test.

ISO 17025 §7.8.6 adds a requirement: any pass/fail statement needs a documented decision rule that accounts for false-accept and false-reject risk ([ISO/IEC 17025](https://law.resource.org/pub/us/cfr/ibr/inc/iec/iec.17025.2017.pdf)).

**Inference.** A specification engine should store four things: the raw full-precision value, the rounding rule used, the rounded reportable value, and the specification version against which the comparison was made.

**Reference standards and equipment have explicit record fields.** EU Chapter 6 §6.20–6.22 sets primary/secondary qualification with traceability, preparation and opening dates, expiry, and the standardisation date and current factor for volumetric solutions. ISO 17025 §6.4.13 sets equipment identity including firmware version, calibration dates and next due date. §211.160(b)(4) states that an instrument out of calibration "shall not be used". Part 58 §58.63 requires calibration and maintenance records for GLP equipment ([LII 58.63](https://www.law.cornell.edu/cfr/text/21/58.63)). USP <1058> sorts instruments into groups A, B and C and qualifies their software with the instrument. Its 2017 text is most likely still official. A lifecycle rewrite titled "Analytical Instrument and System Qualification" was proposed in 2025, and sources conflict on whether it has become official ([Spectroscopy Online 2025](https://www.spectroscopyonline.com/view/an-enhanced-approach-to-analytical-instrument-and-system-qualification); [USP AISQ workshop](https://www.usp.org/events-training/analytical-instrument-and-system-qualification)).

**Reports and certificates of analysis.** For a GMP certificate of analysis or test record, the minimum fields are those of Chapter 6 §6.17. For a 17025 test report, the minimum is §7.8.2.1 (a)–(p):

- a unique ID on every page, with the end of the report marked
- the method
- the item's condition
- the dates
- results with units
- deviations from the method
- the person who authorised the report
- the statement that results relate only to the items tested

## Instruments reach QC LIMS through the CDS and file drops, not open standards

In practice, QC chemistry instruments fall into tiers by how they connect.

**Balances, pH meters and Karl Fischer titrators** speak simple text protocols over serial, USB or Ethernet. METTLER TOLEDO's MT-SICS is the de facto balance command set: level 0 includes S (stable weight) and SI (immediate weight), and its documentation is free ([MT-SICS manual](https://www.mt.com/dam/P5/labtec/phased-out/1-documents/ax-mx-umx-sics-ba-11780417.pdf)). Many of these devices are not interfaced at all and print instead. Regulators accept that printout as the original record for such simple instruments ([FDA DI Q&A Q10](https://www.fda.gov/media/119267/download); [MHRA 2018](https://assets.publishing.service.gov.uk/media/5aa2b9ede5274a3e391e37f3/MHRA_GxP_data_integrity_guide_March_edited_Final.pdf)).

**HPLC and GC always connect through the CDS** (Empower, Chromeleon, OpenLab). The LIMS sends sample lists down and receives processed results back. Waters tells third-party LIMS users to work with Waters Professional Services ([Waters KB59400](https://support.waters.com/KB_Inf/Empower_Breeze/WKB59400_Can_Empower_be_linked_or_output_to_third_party_LIMS)). Since about 2020, integration platforms such as Scitara DLX and TetraScience provide connectors to Empower and Chromeleon ([TetraScience integrations](https://developers.tetrascience.com/docs/tetra-integrations); [Revvity Signals DLX](https://revvitysignals.com/products/research/signals-dlx-powered-by-scitara)).

Open standards exist but are not what QC labs run:

- **SiLA 2** is a free, open instrument-control protocol over gRPC with XML Feature Definitions, strongest in automation and R&D ([SiLA](https://sila-standard.com/)).
- **Allotrope** moved from its licensed HDF5-based ADF to the Allotrope Simple Model (ASM), which is JSON with JSON Schema. Benchling's MIT-licensed `allotropy` converts vendor exports to ASM ([allotropy](https://github.com/Benchling-Open-Source/allotropy)).
- **OPC UA LADS** (OPC 30500, v1.0 around December 2023) is free to adopt, but no list of shipping products was found ([OPC Foundation LADS](https://opcfoundation.org/markets-collaboration/lads/)).
- **AnIML** has been in ASTM development since about 2004 and remains niche ([animl.org 2013 status](https://www.animl.org/files/pdf/2013_bs_status.pdf)).
- **Clinical analysers** use CLSI LIS01/LIS02, formerly ASTM E1381/E1394, or IHE LAW over HL7 v2.5.1 ([CLSI LIS02](https://clsi.org/standards/products/automation-and-informatics/documents/lis02); [IHE LAW](https://wiki.ihe.net/index.php/Laboratory_Analytical_Workflow_Profile)).
- **ANDI netCDF** (ASTM E1947) remains the neutral CDS export format ([ASTM E1947](https://store.astm.org/e1947-98r22.html)).

A consultant survey found no evidence that LabWare, LabVantage, SampleManager or STARLIMS support SiLA 2 or AnIML natively. It also cites a study finding "almost no off-the-shelf devices offered SiLA 2 servers" ([IntuitionLabs](https://intuitionlabs.ai/articles/lab-instrument-integration-sila-2-allotrope-lims)).

The regulatory expectations on interfaces are stable across sources. Annex 11 §5 requires "appropriate built-in checks for the correct and secure entry and processing of data" ([Annex 11, 2011](https://health.ec.europa.eu/document/download/8d305550-dd22-4dad-8463-2ddb4a1345f1_en?filename=annex11_01-2011_en.pdf)). Section 6 of the same annex requires critical manually entered data to be checked by a second operator or by validated electronic means. ISO 17025 §7.11.6 requires data transfers to be "checked in an appropriate and systematic manner". PI 041-1 §9.7 asks for completeness checks that include metadata. Dynamic data such as chromatograms and spectra must be kept in native form, with metadata and audit trail: FDA Q10 states that a static printout "would not satisfy" retention.

Published integration costs are vendor and consultant figures only:

- from a few hours to several days per instrument ([Astrix](https://www.astrixinc.com/blog/lab-informatics/benefits-and-best-practices-for-integrating-laboratory-instruments-with-lims/))
- about US$20–60k for eight clinical analyser interfaces ([CrelioHealth](https://blog.creliohealth.com/lims-pricing-explained-what-vendors-quote-vs-what-you-actually-pay/))

**Inference.** For A-LIMS, the realistic interface pattern is file import: CSV, vendor exports, or ASM JSON chosen by the user through the File System Access API. The oracles for that pattern are:

- keep the source file unchanged, with its hash
- reject duplicates by hash
- never skip an unparseable file silently
- take units from the payload, never assume them
- record the instrument ID, the parser version, the instrument time and the import time
- flag and require a reason for manual-entry fallback, and route it to second-person verification

## Comparable products sell validation packages, and open source assumes a server

**The GMP QC tier is still LabWare, Thermo Fisher SampleManager, LabVantage and STARLIMS.** The "StarLIMS" brand took a strategic investment from Turn/River Capital on 13 January 2026, and Francisco Partners exited ([Business Wire](https://www.businesswire.com/news/home/20260113588639/en/StarLIMS-Announces-Strategic-Investment-by-TurnRiver-Capital)). All four sell on-premises and hosted or SaaS deployment. They position themselves on pre-configured pharma solutions and validation accelerators rather than on compliance as such:

- Thermo's Pharma Solution ships IQ/OQ scripts, pre-executed OQ scripts and a trace matrix ([Thermo brochure](https://assets.thermofisher.com/TFS-Assets/DSD/brochures/samplemanager-lims-pharma-solution-brochure.pdf)).
- LabVantage markets a pre-validated "Pharma LIMS" following GAMP 5, offers validated SaaS since 2021, and has annual SOC 2 Type 2 audits ([LabVantage Pharma](https://www.labvantage.com/?p=1350); [LabVantage Security Addendum](https://www.labvantage.com/legal/Security-Addendum)).
- LabWare markets an integration platform meant to remove the need for middleware. G2 reviewers report a nine-month average implementation and complain about cost ([LabWare integration](https://www.labware.com/lims/integration); [G2 LabWare](https://www.g2.com/products/labware-lims)).

Among newer entrants, Sapio markets an explicit GMP QC LIMS with stability and environmental monitoring ([Sapio GMP LIMS](https://www.sapiosciences.com/solutions/gmp-lims/)). Benchling's Validated Cloud offers a GxP tenant with Part 11/Annex 11 features and controlled quarterly releases, but it claims no specification, OOS or stability functions ([Benchling Validated Cloud](https://www.benchling.com/validated-cloud)). Services account for about 58.5% of LIMS spend ([Grand View Research](https://grandviewresearch.com/industry-analysis/laboratory-information-management-system-lims-market)), which supports reviewers' complaints that implementation dominates cost.

**Inference.** In vendor material, "pre-validated" means supplier test evidence that the customer can draw on. The customer still owns the URS, the risk assessment and the PQ. OECD No. 17 and draft Annex 11 §9.9 both allow vendor documentation to be used once the user has reviewed it.

**Every maintained open-source comparable is a server application with a database**:

- **SENAITE** (GPLv2, Python/Plone) has QC-lab features: dynamic specifications, out-of-range handling, sample reports and CSV instrument importers. Its last release, 2.6.0, came out in April 2025. Since 2.3.0, its global audit log can be disabled by an administrator, which is exactly what draft Annex 11 §12.3 forbids ([senaite.core releases](https://github.com/senaite/senaite.core/releases); [PyPI](https://pypi.org/project/senaite.core/)).
- **eLabFTW** (containers plus MySQL, release 6.1.2 in December 2026) gives the most honest compliance statement in the field: it "provides a number of features that help with compliance... Ultimately, compliance depends on how the system is configured, validated, and used" ([eLabFTW FAQ](https://doc.elabftw.net/faq.html)).
- **OpenELIS Global** (MPL-2.0, Java/PostgreSQL) serves public-health and clinical labs ([OpenELIS releases](https://github.com/DIGI-UW/OpenELIS-Global-2/releases)).
- **LabKey's** LIMS products are paid layers on an Apache-2.0 platform ([LabKey LIMS](https://www.labkey.com/product-services/lims-software/)).

Smaller commercial tools treat Part 11 as an add-on. LabCollector sells it in a paid "Compliancy Pack" ([LabCollector](https://pr.labcollector.com/blog/best-lims-software-small-biotech-labs)).

**No browser-only, file-share-backed LIMS or ELN was found.** The nearest precedents are PASTA-ELN, a local-first desktop ELN ([RWTH](https://publications.rwth-aachen.de/record/1032997/files/1032997.pdf)), and offline File System Access API applications outside the lab domain, such as Kiwix.

Kiwix's experience exposes two limits of the API. Permissions do not persist across sessions, so the application must ask again. And the API sends no change notifications, so writes by other users of the same folder stay invisible until the files are re-read ([web.dev Kiwix](https://web.dev/case-studies/kiwix)). The API also runs only in Chromium browsers ([Chrome developers](https://developer.chrome.com/docs/capabilities/web-apis/file-system-access)).

The SQLite project's warning about network filesystems is the closest expert statement on the storage pattern. Locking on network filesystems is buggy, and concurrent access "might result" in corruption: "Rely upon it at your (and your customers') peril" ([SQLite over a network](https://sqlite.org/useovernet.html); [SQLite howtocorrupt](https://sqlite.org/draft/howtocorrupt.html)).

The regulatory precedent for file-based lab records is the spreadsheet. FDA letters have cited "non-qualified and uncontrolled Excel spreadsheets" and unlocked formula cells ([Ofni Systems compilation](https://ofnisystems.com/fda-warning-letters/excel-spreadsheets)). Lachman's red flags list "multiple copies floating across teams", "anyone can edit or delete files" and inconsistent backups ([Lachman 2026](https://www.lachmanconsultants.com/2026/01/spreadsheets-problem-or-solution/)).

**Inference.** An inspector would judge A-LIMS by the spreadsheet standard. Its JSON files on a share are records that anyone with write access can edit, copy or delete outside the application. A hash chain can make such edits **detectable**, in the sense of §11.10(a)'s "discern invalid or altered records", but it cannot **prevent** them. The File System Access API has no lock primitive, so concurrent writers need an application-level protocol, such as one file per event or optimistic version checks, to avoid lost updates.

## Conclusion

The research changes the question about A-LIMS. Whether it "complies" was never in doubt: no software complies by itself, and its disclaimer says so as plainly as eLabFTW's does. The useful split is between three kinds of requirement:

- **Requirements the application alone can show.** The audit-entry fields, mandatory reasons, signature manifestation and binding to a record hash, self-review blocking, OOS retest caps and averaging rules, the terminal-5 rounding case, reagent expiry blocks, report fields, and the import hash and duplicate checks are all deterministic. They can be tested against the cited clauses today.
- **Requirements that depend on the environment.** Unique authenticated identity, administrator segregation, tamper prevention, backups that are logically separate with tested restores, and concurrency safety cannot be met by a page reading a shared folder. For these, the honest oracle is that A-LIMS detects the violation and says so, not that it enforces the rule.
- **Requirements that are procedural.** Validation, change control, training and periodic review belong to the organisation, not to the code.

The second category is the prototype's structural ceiling, and it is exactly where FDA's 2025–26 warning letters concentrate. The draft Annex 11 is the right design target even though it is not in force. It is the only text that makes reason-prompting, role, time zone, search/sort export and hash-on-print explicit, and inspectors already ask for most of it through PI 041-1.

## Testable requirements by theme

**How to read these tables.** *Status*: **B** = binding (a regulation, the EU GMP Guide for authorisation holders, or a standard binding through accreditation); **D** = draft, not in force; **P** = persuasive (guidance, inspectorate documents, industry guides, enforcement precedent). *Basis*: **C** = the requirement restates cited text; **I** = inferred from cited text, or a design choice that makes a cited requirement testable. *Layer*: **App** = testable in the A-LIMS file itself; **Env** = depends on the OS, file share or IT and can only be tested as detection or disclosure; **Proc** = organisational. In the source column, § refers to the source's own clause numbering.

**Source key and where the full text is free:**

| Key | Source | Status | Full text |
|---|---|---|---|
| P11 | 21 CFR Part 11 | B (US) | Free: [eCFR](https://www.ecfr.gov/current/title-21/chapter-I/subchapter-A/part-11), [LII](https://www.law.cornell.edu/cfr/text/21/part-11) |
| P211 | 21 CFR Part 211 | B (US) | Free: [LII](https://www.law.cornell.edu/cfr/text/21/part-211) |
| P58 | 21 CFR Part 58 | B (US GLP) | Free: [LII](https://www.law.cornell.edu/cfr/text/21/part-58) |
| DIQA | FDA Data Integrity Q&A, Dec 2018 | P | Free: [fda.gov/media/119267](https://www.fda.gov/media/119267/download) |
| OOS | FDA OOS guidance Rev. 1, May 2022 | P | Free: [fda.gov/media/158416](https://www.fda.gov/media/158416/download) |
| CIQA | FDA clinical-investigations e-systems Q&A, Oct 2024 (not GMP scope) | P | Free: [fda.gov/media/166215](https://www.fda.gov/media/166215/download) |
| WL | FDA warning letters 2025–26 (Ava, Unipack, Wisconsin Pharmacal, NWL) | P (enforcement precedent) | Free: fda.gov (links above) |
| A11 | EU GMP Annex 11 (2011) | B (EU MIA holders) | Free: [EC PDF](https://health.ec.europa.eu/document/download/8d305550-dd22-4dad-8463-2ddb4a1345f1_en?filename=annex11_01-2011_en.pdf) |
| A11d | Draft Annex 11 (July 2025) | D | Free: [EC PDF](https://health.ec.europa.eu/document/download/40231f18-e564-4043-94de-c031f813d38b_en?filename=mp_vol4_chap4_annex11_consultation_guideline_en.pdf) |
| C4d | Draft Chapter 4 (July 2025) | D | Free: [EC PDF](https://health.ec.europa.eu/document/download/fa336a6e-753b-46fc-b53b-9178bacd8878_en?filename=mp_vol4_chap4_consultation_guideline_en.pdf) |
| C6 | EU GMP Chapter 6 (2014) | B (EU MIA holders) | Free: [EC PDF](https://health.ec.europa.eu/document/download/c74c8720-27bf-4252-808f-d65a206a90bb_en?filename=2014-11_vol4_chapter_6.pdf) |
| PI041 | PIC/S PI 041-1 (2021) | P | Free: [picscheme.org](https://picscheme.org/docview/4234) |
| MHRA | MHRA GxP Data Integrity (2018) | P | Free: [gov.uk PDF](https://assets.publishing.service.gov.uk/media/5aa2b9ede5274a3e391e37f3/MHRA_GxP_data_integrity_guide_March_edited_Final.pdf) |
| OECD17 | OECD GLP Advisory No. 17 (2016) | P (applied by GLP monitoring authorities) | Free: [BfR PDF](https://www.bfr.bund.de/cm/349/No17_Application-of-GLP-Principles-to-Computerised-Systems_2022.pdf) |
| 17025 | ISO/IEC 17025:2017 | B (accredited labs) | Free: [Public.Resource.Org](https://law.resource.org/pub/us/cfr/ibr/inc/iec/iec.17025.2017.pdf) (ISO sells it) |
| CLIA | 42 CFR 493 | B (US clinical) | Free: [LII](https://www.law.cornell.edu/cfr/text/42/part-493) |
| USPGN | USP General Notices 7.20 (rounding) | B for compendial articles | Paywalled (USP-NF); free secondary: [PharmTech](https://pharmtech.com/view/rounding-results-comparison-specification) |
| E29 | ASTM E29 | B only when a specification cites it | Paywalled; free 1990 edition: [archive.org](https://archive.org/download/gov.law.astm.e29.1990/astm.e29.1990.pdf) |
| U1058 | USP <1058> | P (informational chapter, cited by FDA) | Paywalled |
| GAMP | ISPE GAMP 5, 2nd ed. | P | Paywalled ([table of contents free](https://ems.ispe.org/sites/default/files/publications/guidance-documents/2022-TOC/ISPE-GAMP5-Ed2_TOC.pdf)) |

### Audit trail

| ID | Oracle (pass condition) | Source clause | Status | Basis | Layer |
|---|---|---|---|---|---|
| AT-1 | Every create, modify and delete of a GxP record writes an audit entry automatically; the user cannot suppress it | P11 §11.10(e); A11 §9; A11d §12.1; DIQA Q1c | B / D / P | C | App |
| AT-2 | Each entry holds user ID, timestamp, record ID, field, old value and new value | P11 §11.10(e); CIQA Q12; A11d §12.2; PI041 §9.6; 17025 §7.5.2 | B / P / D | C | App |
| AT-3 | The entry also records the user's role and the time zone (or UTC offset) | A11d §12.2; CIQA Q12 | D / P | C | App |
| AT-4 | Changing a value forces a non-empty reason before saving | P58 §58.130(e); A11 §9; A11d §12.2 | B / B / D | C | App |
| AT-5 | After an edit, the original value is still visible in the record history | P11 §11.10(e); P58 §58.130(e); 17025 §7.5.2 | B | C | App |
| AT-6 | No user-interface path edits or deletes an audit entry, and no setting disables the audit trail; a change to any audit setting is itself audited | A11d §12.3; PI041 §9.6; CIQA Q12 | D / P / P | C | App |
| AT-7 | An audit entry or record edited outside the app (for example in a text editor on the share) is detected on next load (hash chain or checksum mismatch) and flagged | P11 §11.10(a) "discern invalid or altered records"; WL (Ava audit-trail gap) | B / P | I | App (detection) / Env (prevention) |
| AT-8 | Entries are written when the event happens, one per step; several critical steps never share one timestamp | PI041 §9.6 "true time"; A11d §12.2; MHRA §6.12 | P / D / P | C | App |
| AT-9 | The audit trail can be filtered per result or batch, searched and sorted, and exported electronically (not only as a flat PDF) | A11d §12.4, §12.9; CIQA Q12 | D / P | C | App |
| AT-10 | Release or approval requires a recorded audit-trail-review step by the reviewer | DIQA Q7–Q8; A11d §12.8; PI041 §9.8 | P / D / P | C | App |
| AT-11 | Failed logins or signature attempts and attempted deletions are logged as system-level events | DIQA Q1c; P11 §11.300(d) | P / B | C | App |

### Electronic signature

| ID | Oracle (pass condition) | Source clause | Status | Basis | Layer |
|---|---|---|---|---|---|
| ES-1 | Every displayed or printed signature shows the full printed name, the date and time with time zone, and the meaning (for example "Reviewed" or "Approved") | P11 §11.50; A11 §14; A11d §13.4–13.6 | B / B / D | C | App |
| ES-2 | The signature stores a hash of the record version it signed; changing the record afterwards shows the signature as invalid or the record as "unsigned" | P11 §11.70; A11d §13.8; PI041 §9.5 | B / D / P | C (hash is I) | App |
| ES-3 | Signing requires re-entering credentials, never just the session; at least two components outside a continuous session | P11 §11.200(a); A11d §13.3 | B / D | C | App |
| ES-4 | A signature cannot be copied or transplanted to another record by ordinary means (paste the signature JSON onto another record and it fails verification) | P11 §11.70 | B | C (test is I) | App |
| ES-5 | The meaning of a signature is chosen or prompted at signing, not implied | A11d §13.5 | D | C | App |
| ES-6 | A printed signature page for a hybrid wet-ink sign-off carries the record's hash | A11d §13.9; C4d §4.70 (avoid hybrid) | D | C | App |
| ES-7 | Signature screens and outputs carry the prototype's "not Part 11" disclaimer wherever a signature appears | P11 §11.100(c) (non-repudiation certification absent) | B | I | App |

### Access control and identity

| ID | Oracle (pass condition) | Source clause | Status | Basis | Layer |
|---|---|---|---|---|---|
| AC-1 | Each write action is attributed to one unique individual; there is no shared or generic account that can write | DIQA Q5; A11d §11.1; P11 §11.100(a); WL (all four) | P / D / B / P | C | Env (identity source) / App (no "lab" user) |
| AC-2 | User IDs are never reused; a disabled user keeps the ID in history | P11 §11.100(a), §11.300(a) | B | C | App |
| AC-3 | The administrator role cannot also act as analyst or approver on GxP data | DIQA Q4; PI041 §9.5; A11d §11.10; OECD17 para 27 | P / P / D / P | C | App |
| AC-4 | Role permissions are checked on every action (an analyst cannot approve a specification; a reviewer cannot edit a result) | P11 §11.10(g); A11 §2, §12.1; P211 §211.68(b) | B | C | App |
| AC-5 | Lockout after N failed authentication attempts; unlock only by an administrator; event logged | P11 §11.300(d); A11d §11.7 | B / D | C | App |
| AC-6 | Inactivity logout the user cannot disable; re-authentication required on return | A11d §11.8; PI041 §9.5 | D / P | C | App |
| AC-7 | The administrator cannot learn or set a user's working password without the user changing it at first use | A11d §11.4; PI041 §9.5; P11 §11.200(a)(3) | D / P / B | C | App |
| AC-8 | Granting, changing and revoking privileges is recorded | A11 §12.3; A11d §11.11 | B / D | C | App |
| AC-9 | A read-only QA or inspector view exists | OECD17 para 29; DIQA Q5 | P | C | App |
| AC-10 | Folder-level write access for non-app users is documented as a residual risk (the app cannot prevent out-of-app edits) | PI041 §9.5; A11 §12.1 | P / B | I | Env |

### Records, retention and data lifecycle

| ID | Oracle (pass condition) | Source clause | Status | Basis | Layer |
|---|---|---|---|---|---|
| RR-1 | There is no hard delete for GxP data; "delete" is a status change with a reason and an audit entry | DIQA Q2, Q12; WL (Unipack, Ava, Wisconsin Pharmacal) | P | C | App |
| RR-2 | Invalidated results stay in the record and in the reviewer's view, linked to the justification or investigation | DIQA Q2; MHRA §6.10 | P | C | App |
| RR-3 | Every reprocessed or re-entered result version is retained and visible to the reviewer | DIQA Q14; MHRA §6.9 | P | C | App |
| RR-4 | The test record holds every field of C6 §6.17 (material, batch, specification and method references, results with calculations, test dates, tester, verifier, approve/reject with dated signature, equipment) | C6 §6.17; P211 §211.194(a) | B | C | App |
| RR-5 | Calculations are stored with units, conversion and equivalency factors | P211 §211.194(a)(5) | B | C | App |
| RR-6 | Each entry auto-saves on commit (no end-of-session batch save) | DIQA Q12; PI041 §9.7 | P | C | App |
| RR-7 | Purge is blocked before the retention date (GMP batch: at least expiry + 1 year in US; EU draft: the longer of expiry + 1 year or certification + 5 years) | P211 §211.180(a); C4d §4.77 | B / D | C | App |
| RR-8 | A complete true copy of a record (data, metadata, audit trail, signatures) can be exported in both human-readable and machine-readable form | P11 §11.10(b); DIQA Q9; A11d §12.9 | B / P / D | C | App |
| RR-9 | Sample IDs are unique and immutable, with parent/child (aliquot) lineage | 17025 §7.4.2 | B (accredited) | C | App |
| RR-10 | GLP and non-GLP records are distinguishable | OECD17 paras 13–15 | P | C | App |
| RR-11 | Manual entries of critical data get plausibility checks (range, format), and invalid formats are rejected | A11d §10.1; PI041 §9.7 | D / P | C | App |
| RR-12 | Critical manual entries are verified by a second person or by validated electronic means | A11 §6; PI041 §9.7 | B / P | C | App |

### Review, approval and workflow sequencing

| ID | Oracle (pass condition) | Source clause | Status | Basis | Layer |
|---|---|---|---|---|---|
| RV-1 | A result's performer cannot be its reviewer or approver (self-review blocked) | P211 §211.194(a)(8) "a second person"; C6 §6.17(vii) | B | C (block is I) | App |
| RV-2 | Steps are enforced in order: a result cannot be approved before entry and review; a sample or batch cannot be released while any specified test lacks an approved result | P11 §11.10(f); P211 §211.165(a) | B | C | App |
| RV-3 | Lot status Quarantine to Released or Rejected is settable only by the quality-unit role | P211 §211.84(a) | B | C | App |
| RV-4 | A deviation from the method needs a recorded justification | P211 §211.160(a); 17025 §7.8.2.1(n) | B | C | App |
| RV-5 | Specification and method master data use a draft to QU-approved to effective version cycle; each result references the version used | P211 §211.160(a); C6 §6.17(iii) | B | C | App |
| RV-6 | Critical results are trendable per attribute across batches | C6 §6.9, §6.16; 17025 §7.7.1 | B | C | App |

### Out-of-specification handling

| ID | Oracle (pass condition) | Source clause | Status | Basis | Layer |
|---|---|---|---|---|---|
| OOS-1 | A result outside specification automatically opens an investigation record linked to it, even if the batch is rejected | P211 §211.192; OOS §III | B / P | C | App |
| OOS-2 | The investigation cannot close without a conclusion and follow-up; it can link other affected batches | P211 §211.192 | B | C | App |
| OOS-3 | A Phase I checklist with the seven supervisor-assessment items is completed before Phase II | OOS §III.B | P | C | App |
| OOS-4 | The maximum retest count is configured per method or product in advance and enforced; changing it after an OOS is blocked or audited | OOS §IV.B.1 | P | C | App |
| OOS-5 | The original OOS result stays locked and reported; passing retests cannot replace it unless a laboratory error is documented | OOS §IV.B.1, §V; P211 §211.180 | P / B | C | App |
| OOS-6 | The app never averages an OOS result with retest results to a reportable value | OOS §IV.C.1 | P | C | App |
| OOS-7 | For multi-preparation results where any individual is OOS and the mean is within specification, the reportable result is flagged OOS | OOS §V.B.1 | P | C | App |
| OOS-8 | For replicate injections of one preparation that meet predefined variability, a single replicate outside limits does not by itself make the reportable result OOS | OOS §V.B.2 | P | C | App |
| OOS-9 | Averaging is disabled for content uniformity and blend tests | OOS §IV.C.1 | P | C | App |
| OOS-10 | Outlier tests cannot be used to invalidate a chemical assay result | OOS §IV.C.2 | P | C | App |
| OOS-11 | A retest preference or rule for a second analyst is configurable | OOS §IV.B.1 | P | C | App |
| OOS-12 | An OOS on a distributed NDA/ANDA batch starts a 3-working-day Field Alert Report timer | OOS §V.C (21 CFR 314.81(b)(1)(ii)) | P / B | C | App |
| OOS-13 | Out-of-trend results can be flagged and routed to investigation | C6 §6.9; OOS footnote | B / P | C | App |

### Specifications and rounding

| ID | Oracle (pass condition) | Source clause | Status | Basis | Layer |
|---|---|---|---|---|---|
| SR-1 | Raw full-precision value, rounding rule, rounded reportable value and specification version are all stored with the result | USPGN 7.20; 17025 §7.8.6 | B / B | I | App |
| SR-2 | Under the USP rule, rounding happens only at the final reportable value (intermediates keep full precision) | USPGN 7.20 (secondary source) | B (text paywalled) | C | App |
| SR-3 | Under the USP rule, round to the limit's decimal places with a 5 rounded up: 98.45 against a one-decimal limit gives 98.5 | USPGN 7.20 (secondary) | B | C | App |
| SR-4 | Under the ASTM E29 rule (when the specification cites it), the terminal-5 case follows the edition's rule (the 1990 edition rounds half to even, so 98.45 gives 98.4); the current edition's rule needs checking | E29 | B only if cited | C (edition unconfirmed) | App |
| SR-5 | The conformity statement names the decision rule applied | 17025 §7.8.6 | B (accredited) | C | App |
| SR-6 | Units are stored with every result and shown on reports; a unit mismatch on import blocks the import | P211 §211.194(a)(5); 17025 §7.8.2.1(m) | B | C (block is I) | App |
| SR-7 | Results below the detection or quantitation limit are stored as "< LOQ" or similar, not as 0 | none found in the cited texts; SENAITE bug #2409 shows the failure mode | n/a | I | App |

### Reference standards, reagents and equipment

| ID | Oracle (pass condition) | Source clause | Status | Basis | Layer |
|---|---|---|---|---|---|
| RS-1 | Reference standards record primary or secondary status and, for secondary, traceability to a primary | C6 §6.20; 17025 §6.5 | B | C | App |
| RS-2 | Reagents and standards record preparation or opening date, preparer, expiry and storage; volumetric solutions record last standardisation date and current factor | C6 §6.21–6.22 | B | C | App |
| RS-3 | An expired reagent or standard cannot be selected for a test, or selecting it forces a deviation | C6 §6.21; 17025 §6.4.13(f) | B | I | App |
| RS-4 | Each result links to the standard and reagent lots used (lineage) | P211 §211.194(c) (not read in full); C6 §6.17(iv) | B | I | App |
| EQ-1 | Equipment records hold identity including software and firmware version, serial, location, calibration date, results and next due date, and maintenance | 17025 §6.4.13; P58 §58.63 | B | C | App |
| EQ-2 | An instrument past its calibration due date or failed qualification cannot be assigned to a test (interlock) | P211 §211.160(b)(4) "shall not be used"; U1058 | B / P | C (interlock is I) | App |
| EQ-3 | Each result references the equipment used | C6 §6.17(ix) | B | C | App |

### Reporting and certificate of analysis

| ID | Oracle (pass condition) | Source clause | Status | Basis | Layer |
|---|---|---|---|---|---|
| RP-1 | A 17025 report contains items (a)–(p) of §7.8.2.1, including a unique ID on every page, an end-of-report mark, and "results relate only to the items tested" | 17025 §7.8.2.1 | B (accredited) | C | App |
| RP-2 | A GMP CoA or test report carries the C6 §6.17 fields and a clear approve or reject statement with a dated signature | C6 §6.17(viii) | B | C | App |
| RP-3 | Results are reviewed and authorised before the report is released | 17025 §7.8.1.1; P211 §211.194(a)(8) | B | C | App |
| RP-4 | An amended report is a new, uniquely identified document that references the one it replaces; the original is kept | 17025 §7.8.8; CLIA §493.1291(k) | B | C | App |
| RP-5 | A printout shows whether data changed after original entry | A11 §8.2 | B | C | App |
| RP-6 | Receipt deviations flow to a report disclaimer | 17025 §7.4.3 | B | C | App |
| RP-7 | Every report and CoA output from the prototype carries the "demonstration only, not validated" statement | P11 §11.10(a); A11 Principle | B | I | App |

### Data exchange and instruments

| ID | Oracle (pass condition) | Source clause | Status | Basis | Layer |
|---|---|---|---|---|---|
| DX-1 | Each import runs built-in checks (record count, checksum, value echo) and quarantines the data on failure, with an audit entry | A11 §5; 17025 §7.11.6; PI041 §9.7 | B / B / P | C | App |
| DX-2 | The imported source file is kept unchanged with its hash and linked to the results | DIQA Q10; MHRA §6.2 | P | I | App |
| DX-3 | A duplicate import (same hash) is detected and refused or flagged | A11 §5 | B | I | App |
| DX-4 | An unparseable file raises an alert; it is never skipped silently | A11 §5; PI041 §9.7 | B / P | I | App |
| DX-5 | Units come from the payload, never assumed; a mismatch blocks the import | P211 §211.194(a)(5) | B | I | App |
| DX-6 | Each imported value records instrument ID, parser/adapter version, instrument time, import time and operator | DIQA Q1b; A11d §12.2 | P / D | I | App |
| DX-7 | For dynamic-data instrument types, approval is blocked without a native file or CDS reference | DIQA Q10; MHRA §6.2, §6.7; C4d §4.63 | P / P / D | I | App |
| DX-8 | Manual entry in place of an interface is flagged, needs a reason, and goes to second-person verification | A11d §10.2; A11 §6 | D / B | C | App |
| DX-9 | Only stable balance readings are accepted for GMP weighings (where balance input exists) | MT-SICS command S (vendor) | P | I | App |
| DX-10 | Reprocessing upstream (a CDS result update) creates a new result version, never an overwrite | DIQA Q14 | P | C | App |
| DX-11 | Data migration or export/import between versions keeps values and meaning (round-trip test) | A11 §4.8; A11d §10.3 | B / D | C | App |

### Validation and change control

| ID | Oracle (pass condition) | Source clause | Status | Basis | Layer |
|---|---|---|---|---|---|
| VC-1 | A URS exists and every test traces to a requirement; untraceable tests do not count | A11 §4.4; A11d §6.5, §9.5 | B / D | C | Proc |
| VC-2 | Validation covers the focus areas: access, release, calculations, audit trail, error handling, boundary and negative tests, reports, interfaces, restore | A11d §9.6; A11 §4.7 | D / B | C | Proc / App |
| VC-3 | The app shows its version; every result is traceable to the app and calculation-configuration version in force | OECD17 paras 44–45; P211 §211.68(b) | P / B | C | App |
| VC-4 | Configuration changes (specifications, calculations, roles) are authorised, documented and validated before use | 17025 §7.11.2; A11 §10 | B | C | App / Proc |
| VC-5 | A system-failure log records failures and corrective actions | 17025 §7.11.3(e); A11 §13 | B | C | App |
| VC-6 | No retrospective validation claim; prototype status is disclosed on screen | OECD17 paras 4–6 | P | I | App |
| VC-7 | Risk assessment and category reasoning (configured versus custom code) are documented | A11 §1; GAMP; A11d §9.2 | B / P / D | C | Proc |
| VC-8 | Periodic review of the system, its configuration, audit trail and access | A11 §11; A11d §14 | B / D | C | Proc |

### Storage, backup and concurrency

| ID | Oracle (pass condition) | Source clause | Status | Basis | Layer |
|---|---|---|---|---|---|
| SB-1 | Backups include data and metadata including the audit trail, and a restore is tested and reproduces records and verifies hashes | A11 §7.2; A11d §16.1, §16.6; PI041 §9.9; P211 §211.68(b) | B / D / P / B | C | Env / App (verify) |
| SB-2 | Backups are physically and logically separate from the share | A11d §16.3–16.4 | D | C | Env |
| SB-3 | Two users saving the same record concurrently never lose an update silently: the second writer gets a conflict or a merge, and both events are audited | P211 §211.68(b) "inadvertent erasures, or loss"; 17025 §7.11.3(b) | B | I | App |
| SB-4 | An interrupted write (closed tab, network drop) leaves no half-written record; on reload the app detects it and recovers or flags it | 17025 §7.11.3(d); A11 §7.1 | B | I | App |
| SB-5 | Files changed by another writer are re-read before commit (no stale overwrite), since the File System Access API gives no change notifications | A11 §7.1 | B | I | App |
| SB-6 | Archived records are read-only, verified by checksum before the source is removed, and retrievable in searchable form | A11 §17; A11d §17.1–17.5; P58 §58.190 | B / D / B | C | App / Env |
| SB-7 | Behaviour in a browser without the File System Access API (Firefox, Safari) fails safe, with a clear refusal and no partial write | none (platform fact) | n/a | I | App |
| SB-8 | Business continuity: a documented manual fallback when the share is unavailable | A11 §16; ISO 15189 §7.6.4 | B | C | Proc |
| SB-9 | Clock source and time zone are recorded; skew between client clocks writing to the same share is detectable | A11d §12.2; PI041 §9.5 (synchronised clocks); MHRA §5.1 | D / P / P | I | App / Env |

**Known limits of this evidence.** These were not read in full:

- 21 CFR 211.194(c)–(e) (reference standards, calibration and stability records)
- MHRA pages 14–21
- WHO TRS 1033 Annex 4, clause by clause
- the operational sections of OECD No. 17
- the final 2026 CSA text
- GAMP 5 and the USP chapters (paywalled)

The current ASTM E29 rounding rule and the official status of the revised USP <1058> are unconfirmed. No regulator text was found that addresses a shared network folder as the primary GxP data store. The requirements in the storage table that bear on that question are inferences from general backup, integrity and loss-protection clauses.
