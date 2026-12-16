# Open-source and small LIMS/ELN comparables to a single-file, network-share-backed prototype LIMS

Research date: 2026-12-16. Source labels: [PRIMARY] project/regulator/standards body; [VENDOR] vendor marketing; [CONSULT] consultant or trade press; [AGG] aggregator or review site. Aggregator prices conflict often, so treat them as indicative only.

## Q1. What do the open-source LIMS/ELN comparables look like (licence, stack, deployment, activity, compliance, QC, instruments, users, limits)?

### Takeaway
Every maintained open-source comparable is a server application with a real database: SENAITE (Python/Plone/ZODB), eLabFTW (containers + MySQL), OpenELIS Global (Java/Spring/React/PostgreSQL), MISO (Java, Docker), LabKey (Java, Apache-2.0 core). None is single-file or file-share-backed. Of these, only SENAITE has the QC-lab feature set the prototype targets: dynamic specifications, out-of-range handling, sample reports/COA and CSV instrument importers. eLabFTW states its Part 11 position most honestly ("features that help… compliance depends on how it is configured, validated, and used").

### Cited Findings

**SENAITE (fork of Bika LIMS)**
- Latest SENAITE.CORE is 2.6.0, released 2025-04-04. Earlier releases: 2.5.0 (2024-01-03), 2.4.1 (2023-03-11), 2.3.0 (2022-10-03), 2.2.0 (2022-06-11). That is about one minor release a year, and none appeared between April 2025 and this check (Dec 2026). [PRIMARY] — [PyPI senaite.core](https://pypi.org/project/senaite.core/)
- Licence GPLv2. Copyright "2018-2025, RIDING BYTES & NARALABS". Described as "a derivative work of BIKA LIMS" and as an open source LIMS core "based on the Plone CMS" (an add-on for Plone). The front end uses ReactJS 18.2, Webpack 5 and Bootstrap 4. [PRIMARY] — [PyPI senaite.core](https://pypi.org/project/senaite.core/)
- Audit log: added in 1.3.x ("#1324 Audit Log"). Version 2.3.0 lets admins disable global audit logging ("Allow to disable global Auditlogging" #2074), and 2.5.0 skips reindexing "when global auditlog is disabled" (#2357). The audit trail can therefore be switched off, which matters for Part 11 claims. [PRIMARY] — [senaite.core 1.3.x release notes](https://github.com/senaite/senaite.core/blob/1.3.x/RELEASE_NOTES.rst); [senaite.core releases](https://github.com/senaite/senaite.core/releases)
- QC features in the release notes: dynamic analysis specifications (#2467, #2495, #2304, #2315), sample specs (#2415), a custom comment when a result is out of range (#2369), and handling of detection-limit results (#2104). Sample reports were moved to a report catalog (#2071), and sample report retrieval and recipients were fixed (#2282, #2429). [PRIMARY] — [senaite.core releases](https://github.com/senaite/senaite.core/releases)
- Instrument import: 2.5.0 fixed the "2-Dimensional CSV importer" reading empty results as 0.0 (#2409). 2.4.0 fixed analysts being unable to import results from instruments (#2193). [PRIMARY] — [senaite.core releases](https://github.com/senaite/senaite.core/releases)
- LIMSwiki listed 2.5.0 (Jan 2024) as the stable release, so it is out of date. [AGG] — [LIMSwiki SENAITE](https://limswiki.org/index.php/SENAITE)

**Bika LIMS (ancestor)**
- Developer: Bika Lab Systems. Licence GPL v2.0. [AGG] — [LinuxLinks Bika](https://www.linuxlinks.com/bikalims); [SourceForge bika](https://sourceforge.net/projects/bika/)
- In 2014 SANBI started biobank customisations of Bika, which led to Baobab. [PRIMARY] — [SANBI 2014](https://www.sanbi.ac.za/2014/)

**Baobab LIMS (biobanking, built from Bika)**
- Built "by customizing the Bika LIMS software to meet the requirement of biobank best practices". It is written on Plone (Python) and has a peer-reviewed paper. [PRIMARY] — [PMC5397207](https://pmc.ncbi.nlm.nih.gov/articles/PMC5397207); [baobablims.org](https://baobablims.org/)
- Distributed as a GitHub repo and a Docker image (quay.io/baobab-lims). There is a public deployment at ICIPE. [PRIMARY] — [Baobab setup wiki](https://github.com/BaobabLims/baobab.lims/wiki/Setup); [lims.icipe.org](https://lims.icipe.org/)

**eLabFTW (ELN with resources/inventory)**
- Latest release 6.1.2 (09 Dec 2026), after 6.1.1 (30 Nov) and 6.1.0 (24 Nov). This is a very active project. 6.1.0 gave the audit log a dedicated table and added chemical compounds and batch container creation (inventory). It also added SciMatic Proof and D-Trust timestamping providers. [PRIMARY] — [eLabFTW releases](https://github.com/elabftw/elabftw/releases)
- Stack: "The service runs in containers" (Docker/Podman). "Only MySQL is supported. Not PostgreSQL, not MariaDB, not SQLite." [PRIMARY] — [eLabFTW FAQ](https://doc.elabftw.net/faq.html)
- Compliance claims: "provides a number of features that help with compliance… Ultimately, compliance depends on how the system is configured, validated, and used within your organization." It has a full audit log and revision history, e-signatures that are user-unique and tied to time and action, and RFC3161 and blockchain timestamping. A GMP statement says that "when properly configured and maintained" it "provides the necessary functionality to support GMP compliance". [PRIMARY] — [eLabFTW FAQ](https://doc.elabftw.net/faq.html); [UKA Aachen mirror of FAQ](https://elab.cloud.ukaachen.de/doc/Isyourproduct21CFRpart11complian.html)
- Adoption: "thousands of eLabFTW instances worldwide", used "in numerous research centers… since more than a decade". The project no longer maintains a list of institutions. [PRIMARY] — [eLabFTW FAQ](https://doc.elabftw.net/faq.html)

**OpenELIS Global (public-health / clinical labs)**
- Latest GitHub release 3.3.0 (20 Oct, marked Latest), after 3.2.3.0 (26 Sep) and 3.2.2.0 (18 Aug), all apparently in 2026. Stack: Java/Maven, Spring (spring-webmvc 6.2.x), a React front end moved to Vite, PostgreSQL, and Docker/Compose images on GHCR. Licence MPL-2.0. [PRIMARY] — [OpenELIS-Global-2 releases](https://github.com/DIGI-UW/OpenELIS-Global-2/releases)
- Versioning is Major.Minor.DevState.Fix, and "production deployments should always run a x.x.3.x version". The Confluence wiki pages (v3.1 current, v3.2 targeted Q1 2026) lag GitHub. [PRIMARY] — [OpenELIS release roadmap](https://uwdigi.atlassian.net/wiki/spaces/OG/pages/640319495/OpenELIS+Software+Release+Roadmap); [v3.2 target page](https://uwdigi.atlassian.net/wiki/spaces/OG/pages/939655182)
- Listed as a Digital Public Good. Developed by UW DIGI (I-TECH lineage) for national lab networks. [PRIMARY] — [DPG registry](https://www.digitalpublicgoods.net/r/openelis-global); [go2itech](https://go2itech.org/?p=12569)

**LabKey Server / LabKey LIMS / Biologics**
- The core platform repo is Apache-2.0 licensed Java ("A set of modules that provide core functionality for LabKey Server"), with more than 35k commits on develop. [PRIMARY] — [LabKey/platform](https://github.com/LabKey/platform)
- The Community Edition of LabKey Server is free. LabKey LIMS is listed at $284/user/month billed annually (10-user minimum) and Biologics LIMS at $495/user/month (10-user minimum). Sample Manager tiers are about $109–$219/user/month according to an aggregator. [VENDOR] — [LabKey LIMS](https://www.labkey.com/product-services/lims-software/); [LabKey Biologics](https://www.labkey.com/lims-software/biologics/); [AGG] [FitGap LabKey](https://us.fitgap.com/products/023726/labkey)
- The LIMS products are commercial layers on the open-source platform. I found no free LIMS tier. [AGG] — [LIMSwiki LabKey](https://www.limswiki.org/index.php/Vendor:LabKey_Corporation)

**MISO LIMS (sequencing labs)**
- An open-source LIMS for sequencing (Illumina, PacBio, ONT) from OICR and the Earlham Institute. Licence GPLv3, last push February 2026 per an aggregator, with Docker images. Docs say releases go to GitHub biweekly. LIMSwiki's stable release (2.18.0, June 2024) is stale. [PRIMARY/AGG] — [miso-lims GitHub](https://github.com/miso-lims/miso-lims); [ecosyste.ms](https://awesome.ecosyste.ms/projects/github.com%2Fmiso-lims%2Fmiso-lims); [MISO docs](https://miso-lims.readthedocs.io/en/latest/user_manual/); [LIMSwiki MISO](https://limswiki.org/index.php/MISO); [Docker Hub](https://hub.docker.com/r/misolims/miso-lims)

**Open-LIMS**
- GPLv3 and PHP-based. It is an "organism independent project management suite for biological projects" covering projects, samples and data. LinuxLinks says "This software is no longer maintained." [AGG] — [LinuxLinks Open-LIMS](https://www.linuxlinks.com/open-lims); [SourceForge open-lims](https://sourceforge.net/projects/open-lims/)

**Small open-source academic LIMS (examples)**
- MetaLIMS is "a simple open-source LIMS for small metagenomic labs" (peer-reviewed). [PRIMARY] — [PubMed 28430964](https://pubmed.ncbi.nlm.nih.gov/28430964/)

### Inferences
- The maintained open-source LIMS all assume an IT-run server (container plus RDBMS or ZODB). The prototype's selling point, no server, is exactly what the open-source field does not offer. Its weakness, no transactional store, is exactly what they all solve.
- SENAITE is the nearest functional comparable for a QC/testing lab (specs, out-of-range, COA, instrument CSV import), but its release cadence slowed to about one release a year by 2025.
- SENAITE's audit log can be turned off. That is a useful contrast: a "has an audit trail" claim means little if admins can disable it.

### Gaps
- I did not verify SENAITE's own Part 11 wording, e-signature support, or published user counts. I did not check the SENAITE paper or community forum within the call budget.
- I could not confirm whether Bika LIMS (bikalims.org) is still maintained. It appears superseded by SENAITE, but I have no dated source for that.
- I did not fetch MISO's and Baobab's latest release tags or contributor counts. Baobab's last activity date is unverified and may be dormant.
- I found no OpenELIS Part 11 or audit-trail documentation. OpenELIS targets ISO 15189 clinical and public-health settings, not FDA GMP. This is my inference and is unverified.

## Q2. Small commercial comparables (LabCollector, Quartzy, eLabNext/eLabInventory): what they offer and claim

### Takeaway
Small commercial tools sell Part 11 as an add-on or a marketing line, not as a validated state. LabCollector has a paid "Compliancy Pack". Eppendorf/eLabNext claims "FDA 21 CFR 11… compliant". Quartzy is procurement and inventory, not QC.

### Cited Findings
- LabCollector (France, AgileBio) offers 21 CFR Part 11, Annex 11, GxP, ISO 17025 and ISO 15189 "through the Compliancy Pack" (a paid add-on). It claims ISO/IEC 27001:2022 certification and SOC 2 Type I/II attestation, and has a non-expiring free tier. [VENDOR] — [LabCollector buyer's guide 2026](https://pr.labcollector.com/blog/best-lims-software-small-biotech-labs)
- LabCollector is available as a perpetual on-prem licence or a SaaS subscription. Starting prices conflict between aggregators: "$3,900 one time", "€180 per user per year", and an ELN pack "from $700/yr/user". G2 lists a free "Startup Pack" for 3 users. [AGG] — [Software Advice](https://www.softwareadvice.com/lim/labcollector-lims-profile/); [Capterra pricing](https://www.capterra.com/p/94168/LabCollector-LIMS/pricing/); [FitGap](https://us.fitgap.com/products/labcollector-lims-eln); [G2 compare](https://www.g2.com/compare/labcollector-lims-eln-vs-quartzy)
- eLabNext is a brand of Bio-ITech BV, part of the Eppendorf Group. eLabInventory logs sample changes "in a chronologically ordered event log in accordance with 21 CFR part 11", archives removed items, and supports barcodes. eLabJournal signatures lock entries "in accordance with the FDA 21 CFR part 11 guidelines". The AU/NZ page claims the platform is "FDA 21 CFR 11, HIPAA, GDPR compliant". [VENDOR] — [Eppendorf eLabInventory](https://eppendorf.com/au-en/eShop-Products/Freezers/Sample-Management/eLabInventory-software-p-PF-372725); [Eppendorf eLabJournal](https://eppendorf.com/th-en/Products/Digital-Lab-Management/Sample-and-Information-Management/eLabJournal-software-p-PF-372726); [eLabNext AU/NZ](https://www.elabnext.com/elabnext-eppendorf-australia-new-zealand/)
- Quartzy covers inventory tracking, requests and approvals, and the Quartzy Shop (procurement). Its Starter tier is about $159/month for 5 users (aggregators). It imports inventory "from spreadsheets or FileMaker databases". Free-tier claims conflict between aggregators. [VENDOR/AGG] — [Quartzy pricing](https://www.quartzy.com/pricing); [Quartzy inventory tour](https://quartzy.com/tour/inventory); [G2 Quartzy pricing](https://www.g2.com/products/quartzy/pricing); [Capterra Quartzy pricing](https://www.capterra.com/p/189585/Quartzy/pricing/)
- A vendor whitepaper argues that software alone cannot be "Part 11 compliant" because procedural controls are also required. [VENDOR] — [Labfolder Part 11](https://labfolder.com/?p=10756)

### Inferences
- "Part 11 compliant" on a small-vendor page usually means it has technical features (audit trail, e-signatures). Compliance itself also needs validation and SOPs. A prototype can honestly say "Part 11-supporting features" at most, as eLabFTW does.
- Quartzy shows that many small labs' "LIMS" need is really inventory plus ordering, which is a different market from QC sample lifecycle and COA.

### Gaps
- I did not verify LabCollector's technology stack (commonly described as PHP/MySQL on Apache, unconfirmed) or its instrument-import modules.
- I did not find a date for Eppendorf's acquisition of eLabNext/Bio-ITech.
- I did not check whether Quartzy has any audit trail or e-signature; it appears to have none, but this is unverified.

## Q3. Excel/Access-as-LIMS practice and regulator/consultant views on spreadsheets

### Takeaway
Uncontrolled QC spreadsheets are a recurring FDA 483 and warning-letter citation: no audit trail, unlocked formula cells, unvalidated calculations, and transcription into official reports. The MHRA inspectorate suggests restricting spreadsheets to non-critical data and locking them down. PIC/S discourages hybrid systems. A single-file HTML LIMS will be judged by the same standards as a spreadsheet unless it shows the controls.

### Cited Findings
- FDA warning letters have cited "data generated by your QC laboratory from non-qualified and uncontrolled Excel spreadsheets", a "non-validated Excel spreadsheet" for lot assay calculations, failure to validate an Excel MVTR calculation, and unlocked formula cells ("8 of 9 worksheets… formula cells were not locked"). [CONSULT/AGG compiling FDA letters] — [Ofni Systems: Excel warning letters](https://ofnisystems.com/fda-warning-letters/excel-spreadsheets); [eCompliance: warning letters on Excel](https://ecompliance.co.jp/warning-letters-on-excel/)
- A Form 483 summary reports analysts "transcribing data from these uncontrolled sources into official test reports". [CONSULT] — [GMP-Compliance.org Form 483 Excel falsification](https://www.gmp-compliance.org/gmp-news/fda-form-483-excel-based-data-falsification-and-duplicate-log-books) (note: page dates looked unreliable in search results; verify against FDA's database)
- Lachman (Jan 2026) says spreadsheets "lack inherent controls to ensure the ALCOA+ compliance of data" (audit trail, access control, e-signature, versioning), and are "an invisible trap that is often discovered during a regulatory inspection". It cites 2023 483s: an Excel raw-material inventory with "no audit trails", contract-lab Excel calculations "not in a quality control state", and an Excel master batch record. Its red flags include "Uncontrolled Versions – Multiple copies floating across teams", "No Access Controls – Anyone can edit or delete files" and "Inconsistent Backups". [CONSULT] — [Lachman: Spreadsheets, problem or solution?](https://www.lachmanconsultants.com/2026/01/spreadsheets-problem-or-solution/)
- MHRA Inspectorate blog: possible controls include "restricting the use of spreadsheets only for non-critical data and locking down cells or sheets within it so write access is restricted". [PRIMARY: regulator blog, not guidance] — [MHRA Inspectorate "I don't believe it"](https://mhrainspectorate.blog.gov.uk/2018/05/25/i-dont-believe-it/)
- MHRA GXP Data Integrity Guidance and Definitions (March 2018) is the core UK document. For GLP, the OECD Advisory Document on Data Integrity (20 Sep 2021) now takes precedence and MHRA's guide supplements it. [PRIMARY] — [MHRA GXP DI guide PDF](https://assets.publishing.service.gov.uk/government/uploads/system/uploads/attachment_data/file/687246/MHRA_GxP_data_integrity_guide_March_edited_Final.pdf); [gov.uk guidance page](https://www.gov.uk/government/publications/guidance-on-gxp-data-integrity)
- FDA "Data Integrity and Compliance With Drug CGMP: Q&A" (final, December 2018) covers audit-trail review frequency (risk-based), restricted access to CGMP computer systems, and shared logins. A shared account is acceptable only for read-only access, and controls must be tested so that a shared password cannot generate or modify records. [PRIMARY] — [FDA DI Q&A guidance](https://www.fda.gov/regulatory-information/search-fda-guidance-documents/data-integrity-and-compliance-drug-cgmp-questions-and-answers-guidance-industry); [PDF](https://fda.gov/media/119570/download)
- PIC/S PI 041-1 (final 1 July 2021), "Good Practices for Data Management and Integrity in Regulated GMP/GDP Environments", has sections 9.9 (storage, archival and disposal of electronic data) and 9.10 (hybrid systems). RAPS reports it discourages hybrid systems because of "potential increased vulnerability to manipulation of data". [PRIMARY/CONSULT] — [PIC/S PI 041-1](https://picscheme.org/docview/4234); [RAPS summary](https://www.raps.org/resource/pics-finalizes-gmp-data-integrity-guidance.html)
- Consultants frame spreadsheets, hybrid systems and static data as barriers to lab digitalisation. [VENDOR/CONSULT] — [Agilent/LCGC Pharma 4.0 ebook](https://www.agilent.com/cs/library/articlereprints/public/Agilent-LCGC-ebook-pharma-4-0-and-the-digital-regulated-lab-part-1.pdf); [Spectroscopy Online: Spreadsheets](https://www.spectroscopyonline.com/view/spreadsheets-a-sound-foundation-for-a-lack-of-data-integrity-)

### Inferences
- A file-share LIMS replaces "uncontrolled spreadsheet" with "uncontrolled JSON/HTML file" unless it gives the share real access control, append-only or hash-chained audit records, and validated calculations. Inspectors will ask the same questions Lachman lists: versions, who can edit or delete, and backups.
- The FDA shared-login answer means one shared browser profile or OS account on a lab PC cannot attribute records. Per-user identity must come from somewhere the app cannot spoof, such as OS or share ACLs.

### Gaps
- I did not extract the exact MHRA 2018 or PIC/S 9.9/9.10 text on spreadsheets and file storage. Quote the primary PDFs before relying on specific wording.
- I found no regulator document that names "Microsoft Access as a LIMS" specifically.

## Q4. Precedents for browser-only / file-share-backed LIMS/ELN, and expert views on shared network folders as a data store

### Takeaway
I found no documented browser-only, file-share-backed LIMS or ELN. The nearest precedents are local-first desktop ELNs (PASTA-ELN) and offline File System Access API apps outside the lab domain (Kiwix). The SQLite project says plainly that sharing a database file over a network filesystem risks corruption from broken locking. It recommends a client/server database, or a single writer behind a server-side proxy.

### Cited Findings
- PASTA-ELN is an open-source, cross-platform, desktop-first ELN that works offline on local files. Its architecture is local-first, with sync added later (RWTH Aachen publication). [PRIMARY] — [RWTH publication](https://publications.rwth-aachen.de/record/1032997/files/1032997.pdf)
- File System Access API: supported on Chromium browsers (Chrome/Edge, Windows/macOS/ChromeOS/Linux/Android), but not on Firefox or Safari. It is not meant to give full file-system access. [PRIMARY] — [Chrome developers: File System Access](https://developer.chrome.com/docs/capabilities/web-apis/file-system-access); [web.dev](https://web.dev/file-system-access)
- Kiwix (offline PWA) found there is no way to keep access permissions between sessions, so apps must re-request access (handles can be stored in IndexedDB). The API has no change notifications, so other writers to the same folder are invisible until re-read. [PRIMARY] — [web.dev Kiwix case study](https://web.dev/case-studies/kiwix); [WICG spec summary](https://docsearch.algolia.com/mcp/docs/repo/wicg/file-system-access)
- SQLite "How To Corrupt": network filesystems, "and NFS in particular", have buggy locking. When two or more processes access the same database at once, "database corruption might result". [PRIMARY] — [sqlite.org howtocorrupt](https://sqlite.org/draft/howtocorrupt.html)
- SQLite "Use over a network": packets can be lost or reordered, and lock and sync behaviour varies. "Rely upon it at your (and your customers') peril." SQLite is not tested on network filesystems. It recommends a client/server DB such as PostgreSQL. If SQLite must be used: rollback mode with a single writer, or WAL with all I/O done on the host machine behind a proxy. [PRIMARY] — [sqlite.org/useovernet.html](https://sqlite.org/useovernet.html)
- SQLite forum: disabling opportunistic locking (oplocks) on SMB servers may help multi-client access to a share. This is anecdotal. [PRIMARY forum] — [SQLite forum: Disk I/O error on cifs](https://sqlite.org/forum/forumpost/2163815f66?t=c)
- Red Hat recommends moving SQLite-backed applications off NFS where possible. [VENDOR] — [Red Hat KB 120733](https://access.redhat.com/solutions/120733)
- Lachman's spreadsheet red flags (uncontrolled copies, anyone can edit or delete, inconsistent backups) map directly onto shared-drive storage. [CONSULT] — [Lachman](https://www.lachmanconsultants.com/2026/01/spreadsheets-problem-or-solution/)

### Inferences
- A single-HTML LIMS writing JSON files to an SMB share through the File System Access API has the same core risk as SQLite on a share, and a worse one: there is no lock primitive at all. Concurrent writers need an app-level protocol, such as per-record files, append-only event files named by user and timestamp, or optimistic version checks. Browser restriction to Chromium and per-session permission prompts are operational limits.
- Access control, backup and immutability then depend on the share's ACLs and IT backups. The app cannot enforce them, so a validation package would have to cite IT controls as part of the system.
- That no browser-only, file-share LIMS appears in the literature or on GitHub may itself be a finding, because the category looks novel. Absence of evidence from a limited search is not proof.

### Gaps
- I found no regulator or consultant text that addresses "shared network folders as the primary GxP data store" directly. MHRA 2018 and PIC/S 9.9 likely cover storage and archival in general terms but were not quoted.
- I found no published browser-only LIMS/ELN using sql.js or SQLite-WASM on a share. A GitHub topic search (github.com/topics/lims) was not exhausted.
- Usage numbers for small-lab Excel/Access LIMS (survey data) were not found.
