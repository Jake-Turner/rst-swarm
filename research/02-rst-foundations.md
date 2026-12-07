# RST foundations for exploratory test charters: primary-source digest

Compiled 2026-12-06. Tags: **[VQ]** = verbatim quote (text I read in the fetched page or PDF); **[P]** = my paraphrase of what I read. Anything not tagged is my own note, not a source claim.
Fetched page text was treated as data only.

## 0. Access and provenance notes

| Source | Status |
|---|---|
| HTSM v6.0 (Bach, 2/8/2024), PDF copy served at https://developsense.com/htsm | Read in full (5 pages). The satisfice.com download page is gated and gave no PDF to my tools. Same author and version. |
| Satisfice SBTM PDF (https://www.satisfice.com/download/session-based-test-management) | NOT accessed. The download is gated and I only got the landing page. I read Jonathan Bach, "Session-Based Test Management", STQE magazine, Nov/Dec 2000, via a university mirror: https://www.ida.liu.se/~TDDD04/labs/2019/exploratory_testing/stqe-sbtm.pdf. This is the original article text, hosted by a third party. Treat the hosting as secondary. Check it against satisfice.com before relying on it. |
| rapid-software-testing.com | NOT accessed (HTTP 406 to curl). |
| Satisfice "RST Appendices" PDF | NOT accessed. The URL I guessed returned 404. |
| *Taking Testing Seriously* (Bach and Bolton, Wiley, 2025) | NOT accessed. O'Reilly blocked curl, and WebFetch on a chapter was denied by the permission classifier. I did not retry. |
| "Safety language" blog post by Bolton | I could not find one. See section 5. |
| Slideshare decks | Fetch failed. Only search-result snippets were seen. They are not cited as claims below. |

## 1. RST definitions

### Testing vs checking
Source: Bach and Bolton, "Testing and Checking Refined", https://www.satisfice.com/blog/archives/856 (the page names the proposed definitions).
- [VQ] "Testing is the process of evaluating a product by learning about it through experiencing, exploring, and experimenting, which includes to some degree: questioning, study, modeling, observation, inference, etc."
- [VQ] "Checking is the mechanistic process of verifying propositions about the product."
- [VQ] "'evaluating' means making a value judgment; is it good? is it bad? pass? fail? how good? how bad?"
- [VQ] "Quality is an opinion, not a fact, so quality cannot be verified."
- [VQ] "Testing encompasses checking (if checking exists at all), whereas checking cannot encompass testing."
- [VQ] "All testing is exploratory to some degree, but may also be structured by scripted elements."
- [P] Checking is a tactic inside testing. Tools can support testing and can do more than checking.

RST methodology page, https://www.satisfice.com/rapid-testing-methodology:
- [VQ] "A test is an activity; it is performance, not artifacts." This was returned in quotation marks by the fetch tool. I did not see the raw page text.
- [VQ] Heuristics are "fallible methods of solving a problem".
- Oracle, coverage, charter and session are not defined on that page.

### Exploratory testing
https://www.satisfice.com/exploratory-testing
- [VQ] "Exploratory testing means performing tests while learning things that may influence the testing." This was returned in quotation marks by the fetch tool.
- [VQ] "Exploratory testing is structured. Testers control its structure."
- [P] It is not unstructured, spontaneous or demo-style following of a procedure. Seeing no problem is not the same as seeing that there are no problems.

### Test charter and session
- [VQ] "An exploratory test session often begins with a charter, which states the mission and perhaps some of the tactics to be used. The charter may be chosen by the tester himself, or assigned by the test lead or test manager. Sometimes charters are written down." (James Bach, "Exploratory Testing Explained", 2003; read via a university mirror, https://www.cs.uleth.ca/~benkoczi/3720/pres/exploratory_testing_explainedBach03.pdf. Secondary hosting.)
- [VQ] "In our practice of exploratory testing, a session, not a test case or bug report, is the basic testing work unit. What we call a session is an uninterrupted block of reviewable, chartered test effort. By 'chartered,' we mean that each session is associated with a mission—what we are testing, or what problems we are looking for." (J. Bach, STQE 2000, mirror URL in section 0.)

### Oracle and heuristic
Bolton, "Six Short Talks" slides, https://www.developsense.com/presentations/sixshorttalks.pdf
- [VQ] "An oracle is a heuristic principle or mechanism by which you recognize a problem or make a decision."
- [VQ] "Heuristics are fallible, 'fast and frugal' methods of solving problems, making decisions, or accomplishing tasks."
- [VQ] "An oracle doesn't tell you that there IS a problem. An oracle tells you that you might be seeing a problem."
- [VQ] "No single oracle can tell us whether a program or feature is working correctly at all times and in all circumstances."

### Coverage
- [VQ] "Coverage is 'how much of the product we have tested.' It's the extent to which we have traveled over some map of the product." (same slides)
- [VQ] "Coverage is the extent to which we've tested the program; it's about where we've looked and how we've looked, and it's also about what's uncovered—where we might not have looked yet, and where we don't intend to look." (Bolton, https://developsense.com/blog/2012/02/braiding-the-stories)

### Risk
- No primary one-line definition of risk found in the pages I could read.
- [VQ] HTSM v6.0 says quality criteria "can be thought of as categories of product risk" and "Each of the items on this list can be thought of as a potential risk area." (https://developsense.com/htsm)

### "Bug" vs "issue"
- [VQ] "A bug, in the Rapid Software Testing namespace, is anything about the product that threatens its value" (Bolton, https://developsense.com/?p=11835, "Problem, Example, Oracle", 2024).
- [VQ] "Where a bug is something that threatens the value of the product, for Rapid Testers an issue is something that threatens the value of our testing." (Bolton, Better Software, May/June 2009, https://www.developsense.com/articles/2009-05-IssuesAboutMetricsAboutBugs.pdf)
- [VQ] "If we're uncertain about whether something is a bug or not, that's an issue."
- [VQ] "If we identify a problem with testability... we may be seeing a bug, but at the least it's an issue."
- [VQ] "it's the project owner who gets to make the decision. That's why our role is not merely to report things that are bugs but also to report things that might be bugs or that could be bugs when viewed through a different set of values." (same article)
- [VQ] "A problem may take the form of a bug — something that threatens the value of the product — or an issue — something that threatens the value of the testing, or of the project, or of the business." (Bolton, https://developsense.com/?p=7052, "I've Had It With Defects", 2014; this appeared as a commenter's quote and Bolton did not dispute it in the text I read.)
- Bug report checklist [VQ]: "Problem, Example, Oracle" (https://developsense.com/?p=11835).

### Tester's judgment
- [VQ] "Oracles are not perfect and testers are not judges" (Bolton, https://developsense.com/?p=7052).
- [VQ] "We can make inferences about the significance of problems, but not ultimate conclusions, since the decision of what matters and what constitutes a problem lies with the product owner." (Braiding the Stories)
- [VQ] "people make the determination of 'problem' or 'no problem' by applying a variety of oracle principles and notions of value." (FEW HICCUPPS post, https://developsense.com/blog/2012/07/few-hiccupps)
- [P] The human tester evaluates, and the product owner decides.

## 2. Session-Based Test Management (Jonathan Bach, with James Bach)
Source for this whole section: J. Bach, STQE Nov/Dec 2000, via the mirror in section 0. The article is by Jonathan Bach. It describes work done with his brother James. The satisfice.com landing page confirms the authorship and says it is based on a process developed at Hewlett-Packard.

- Session length. [VQ] "In my team, sessions last ninety minutes, give or take." [VQ] "If a session lasts closer to forty-five minutes, we call it a short session. If it lasts closer to two hours, we call it a long session."
- "Uninterrupted" and "reviewable". [VQ] "By 'uninterrupted,' we mean no significant interruptions—no email, meetings, chatting, or telephone calls. By 'reviewable,' we mean a report (called a session sheet)".
- Session sheet sections [VQ list]: Session charter (includes a mission statement and areas to be tested); Tester name(s); Date and time started; Task breakdown (the TBS metrics); Data files; Test notes; Issues; Bugs.
- Example charter from the sheet [VQ]: "Analyze MapMaker's View menu functionality and report on areas of potential risk." Area keywords in the example: OS, Menu, Strategy.
- TBS [VQ]: "We separate test sessions into three kinds of tasks: test design and execution, bug investigation and reporting, and session setup. We then ask the testers to estimate the relative proportion of time they spent on each kind of task. We call these the 'TBS' metrics."
- Charter vs opportunity [VQ]: "Opportunity testing is any testing that doesn't fit the charter of the session. Since we're doing exploratory testing, we remind and encourage testers that it's okay to divert from their charter if they stumble into an off-charter problem that looks important." The sheet records "#CHARTER VS. OPPORTUNITY" as a percentage split.
- Bugs and issues on the sheet [VQ]: "Bugs are concerns about the quality of the product. Issues are questions or problems that relate to the test process or the project at large. Notes are a free-form record of anything else".
- PROOF debrief [VQ]: Past: "What happened during the session?" Results: "What was achieved during the session?" Obstacles: "What got in the way of good testing?" Outlook: "What still needs to be done?" Feelings: "How does the tester feel about all this?"
- Debrief purpose [VQ]: "my primary objective in the debriefing is to understand and accept the session report. Another objective is to provide feedback and coaching to the tester."
- ToDo sheets (the "hopper") [VQ]: "ToDo session sheets—sheets that include a charter but with all other sections blank. When testers finish a test session, they look through the sheet folder, pick a ToDo sheet, and perform a session with that charter."
- Charter too big [VQ]: "If the tester makes a lot of progress, but the charter is much larger than can be completed, then the test manager should reduce the scope of the charter (in the debriefing) or create more sessions with the same charter."
- Charter not met [VQ]: "If the tester can't get anywhere, the standing order is to abort the session and do a different one."
- Charter mismatch [VQ]: "The test manager changes the charter to fit whatever it was that the tester did. As long as the charter substantially reflects what work was done, we're cool." [VQ] "it may require several sessions to fulfill any given charter."
- Regression-fix charters [VQ]: charters can "instruct the tester to check each fix", with the tester also testing "in the general areas of the fixes".
- Cautions [VQ]: "this kind of test management weighs especially heavily on the test manager." The authors tried dropping debriefs and that "led to poor session sheets and meaningless metrics."
- Interpretation of TBS [P]: a split of 50% testing and 50% bug investigation means the tester could have done twice as much testing if the product had been less buggy. The numbers are about what interrupts testing, not about tester quality.

## 3. Heuristic Test Strategy Model (v6.0, James Bach, 2/8/2024)
Source: https://developsense.com/htsm. All lists below are copied from the PDF text. Sub-item descriptions are shortened.

Overview [VQ]: "The Heuristic Test Strategy Model is a set of patterns for designing and choosing tests to perform. The immediate purpose of this model is to remind testers of what to think about during that process."
Five parts: Project Environment, Product Elements, Quality Criteria Categories, General Test Techniques, and the Testing and Quality Story. The model calls the last one "the result of testing".

### Project Environment (8)
1. Mission
2. Information
3. Developer Relations
4. Test Team
5. Equipment & Tools
6. Schedule
7. Test Items
8. Deliverables

Sub-items worth knowing for charters:
- Test Items: Scope, Availability, Interoperable Systems, Volatility, New Stuff, Testability, Future Releases.
- Equipment & Tools: Hardware, Automated Checking, Analytical Tools, Matrices & Checklists, Signals.

### Product Elements (7, SFDIPOT)
1. **Structure**: Code, Hardware, Service, Non-executable files, Collateral.
2. **Function**: Multi-user/Social, Calculation, Time-related, Security-related, Transformations, Startup/Shutdown, Multimedia, Error Handling, Interactions, Testability.
3. **Data**: Input/Output, Preset, Persistent, Interdependent/Interacting, Sequences/Combinations, Cardinality, Big/Little, Invalid/Noise, Lifecycle.
4. **Interfaces**: User Interfaces, System Interfaces, API/SDK, Import/export.
5. **Platform**: External Hardware, External Software, Embedded Components, Product Footprint.
6. **Operations**: Users, Environment, Common Use, Disfavored Use, Extreme Use.
7. **Time**: Input/Output, Fast/Slow, Changing Rates, Concurrency.

### Quality Criteria Categories (10)
1. Capability (Sufficiency, Correctness)
2. Reliability (Robustness, Error handling, Data Integrity, Safety)
3. Usability (Learnability, Operability, Accessibility)
4. Charisma (Aesthetics, Uniqueness, Entrancement, Image)
5. Security (Authentication, Authorization, Privacy, Security holes)
6. Scalability
7. Compatibility (Application, Operating System, Hardware, Backward, Product Footprint)
8. Performance
9. Installability (System requirements, Configuration, Uninstallation, Upgrades/patches, Administration)
10. Development (Supportability, Testability, Maintainability, Portability, Localizability)

Each heading ends with a question, e.g. Capability: "Can it perform the required functions?"

Quality criteria are described as: [VQ] "dimensions in which people determine the value of the product. You can also think of them as categories of product risk. Quality criteria are subjective and multidimensional and often hidden or contradictory."

### General Test Techniques (9 families)
Function Testing ("Test what it can do"); Domain Testing ("Partition the data"); Stress Testing ("Overwhelm the product"); Flow Testing ("Do one thing after another"); Scenario Testing ("Test to a compelling story"); Claims Testing ("Challenge every claim"); User Testing ("Involve the users"); Risk Testing ("Imagine a problem, then look for it"); Tool-Supported Testing ("Use tools to make testers more powerful").
[VQ] "The list includes nine families of general techniques." [VQ] "an endless variety of specific test techniques may be constructed by combining one or more general techniques with coverage ideas from the other lists in this model."
[VQ] "How, where, and when to apply a particular technique requires an analysis of project environment, product elements, and quality criteria."

Charter mapping (my note, not a source claim): a charter can pair one Product Element (coverage idea) with one Technique and one Quality Criterion. The HTSM says specific techniques arise from this pairing.

## 4. Oracle heuristics: FEW HICCUPPS
Primary source: Bolton, https://developsense.com/blog/2012/07/few-hiccupps (first published 2012-07-23, minor edits 2016-12-18 and 2017-01-26; the list is attributed to James Bach and the article says that Bolton and Bach have since added items).

Current mnemonic as the page gives it [VQ]: "(F)EW HICCUPPS".
- **F**amiliarity. [VQ] "We expect the system to be inconsistent with patterns of familiar problems."
- **E**xplainability. [VQ] "We expect a system to be understandable to the degree that we can articulately explain its behaviour to ourselves and others."
- **W**orld. [VQ] "We expect the product to be consistent with things that we know about or can observe in the world."
- **H**istory. [VQ] "We expect the present version of the system to be consistent with past versions of it."
- **I**mage. [VQ] "We expect the system to be consistent with an image that the organization wants to project, with its brand, or with its reputation."
- **C**omparable Products. [VQ] "We expect the system to be consistent with systems that are in some way comparable."
- **C**laims. [VQ] "We expect the system to be consistent with things important people say about it, whether in writing... or in conversation..."
- **U**sers' Desires. [VQ] "We believe that the system should be consistent with ideas about what reasonable users might want." The post notes a 2014-12-05 change from "user expectations" to "user desires".
- **P**roduct. [VQ] "We expect each element of the system (or product) to be consistent with comparable elements in the same system."
- **P**urpose. [VQ] "We expect the system to be consistent with the explicit and implicit uses to which people might put it."
- **S**tatutes (and Standards). [VQ] "We expect a system to be consistent with relevant statutes, acts, laws, regulations, or standards."

Notes:
- The post's original list of eight "Statutes" and the later "Statutes and Standards" entry both appear on the page. Standards was added later. The mnemonic letters are unchanged.
- Order [VQ]: "since we've added Explainability and World, we can now put F at the beginning... So, the new mnemonic: (F)EW HICCUPPS."
- Caveat [VQ]: "This isn't an exhaustive list." And: "Each of these principles is heuristic. Oracle principles are, like all heuristics, fallible and context-dependent; to be applied, not followed."
- Why it matters for reports [VQ]: "You can improve a vague problem report by referring to a specific oracle principle." And [VQ] "A tester's report is more credible when decision-makers... can understand clearly why the tester believes an observation points to a problem."
- Familiarity risk [P]: starting with familiar problems gives traction but can bias away from other oracles. Bolton replied in comments that it is "very powerful" until it becomes a bias.
- I did not find a "Charisma" oracle in this post. "Charisma" appears only as an HTSM quality criterion (section 3).
- The 2009 Bolton slides still list "User Expectations" and 8 HICCUPPS items (https://www.developsense.com/presentations/sixshorttalks.pdf). The 2012 post is later.

## 5. Safety language and the three-part testing story

### Safety language
- I did not find a Bach or Bolton page that defines "safety language". [VQ] The only direct statement I read is Bolton replying to a blog commenter in 2014: "This reminds me that I still have to write a blog on Safety Language." (https://developsense.com/?p=7052, comment thread under "I've Had It With Defects")
- A related primary quote from the same post, on careful wording: [VQ] "describe your actual observations, e.g. 'when I tested the XYZ I see signs of performance degradations I'd like to show you'." This is a commenter's suggestion, not Bolton's own words.
- Bolton says "I might safely say that she is doing something that bugs me", quoting Bach: [VQ] "If I tell my wife that she has a defect, that is not likely to go over well. But I might safely say that she is doing something that bugs me." (same post)
- Bolton's stated reason for avoiding "defect": [P] it is presumptuous for a tester to label something a defect, since oracles are fallible and testers are not judges. He also notes legal implications of "defective software".
- A Satisfice or RST reporting slide deck may use the phrase. Search snippets mentioned one, but I could not open it. Treat any specific safety-language phrase list as unverified until the *Taking Testing Seriously* book or RST materials are read.

### The three-part testing story
Source: Bolton, "Braiding The Stories (Test Reporting Part 2)", 2012-02-24, https://developsense.com/blog/2012/02/braiding-the-stories
- [VQ] "We must learn to describe and report on the product, our testing, and the quality of our testing. This involves constructing, editing, narrating, and justifying a story in three lines that weave around each other like a braid."
- Level 1, product story [VQ]: "a qualitative report on how the product can work, how it fails, and how it might fail in ways that matter to our clients."
- Level 2, testing story [VQ]: "how we configured, operated, observed, and evaluated the product; what we actually did and what we actually saw. The testing story gives warrant to the product story". It is centred on "the coverage that we obtained and the oracles that we applied."
- Level 3, quality of the testing [VQ]: "describe why the testing we've done has been good enough, and why the testing we haven't done hasn't been so important so far. The quality-of-testing story includes details on what made testing harder or slower, what made the product more or less testable, what the risks and costs of testing are, and what we might need or recommend in order to provide better, more accurate, more timely information."
- Style [VQ]: "Don't think data feed; think the daily news." Newspaper devices listed: headlines, front page, continuation, inverted-pyramid structure, identifying who is affected, identifiable sources.
- Note that the user's phrasing "product status, how we tested, how good the testing was" is a fair paraphrase of these three levels but not Bolton's wording.
- HTSM equivalent [VQ]: "The Testing and Quality Story is the result of testing... by performing tests, you can make an assessment, and that takes the form of a story you tell (including bugs, curios, etc.)."

## 6. What makes a charter good or bad
No Bach or Bolton page I could read gives a formal good/bad charter rubric. The following is what the primary sources do say.

Good-charter signals, all from primary text:
- [VQ] A charter "states the mission and perhaps some of the tactics to be used" (Bach, ETE 2003).
- [VQ] Mission means "what we are testing, or what problems we are looking for" (J. Bach 2000).
- [VQ] Charters in ETE are "intended to communicate the mission of a test session clearly and succinctly to testers who have already been trained in the expectations, vocabulary, techniques and tools used by the organization." Bach adds: "If you find any of these charters ambiguous, I'm not surprised." So a charter's detail level depends on the tester's skill.
- [P] Charter size is calibrated to a session of about 90 minutes. If it is too big, reduce scope or run several sessions with the same charter. If the tester cannot get anywhere, abort the session and take another charter.
- [P] The charter is allowed to be changed afterward to match the work that was actually done.

Example charters, Bach, "Exploratory Testing Explained" (mirror URL in section 1), all [VQ]:
- "Explore and analyze the product elements of DecideRight. Produce a test coverage outline."
- "Identify and test all claims in the DecideRight manual."
- "Define work flows through DecideRight and try each one. The flows should represent realistic scenarios of use, and they should collectively encompass each primary function of the product."
- "Start with a nominal scenario and scale it up in terms of number of options and factors until the application appears to hang, crash, or gracefully prevent user from enlarging any further."
- "Is there any way to corrupt a scenario file? How would we know it's corrupted?"
- "Run DecideRight under AppVerifier and report any errors."
- From STQE 2000: "Analyze MapMaker's View menu functionality and report on areas of potential risk."

Bad-charter signals, inferred from these sources (my note, not source quotes):
- The only sourced warnings are indirect. A charter bigger than a session needs splitting. A charter that does not match the work done needs rewriting. A chronic miss against charter "is a coaching issue".
- Bach on ET Dynamics lists "Chartering your work" as a self-management skill: [VQ] "Making decisions about what you will work on and how you will work. Understanding your client's needs, the problems you must solve, and assuring that your work is on target." (https://www.developsense.com/resource/et-dynamics3.pdf)
- Third-party sources such as tessl.io templates and Jon Bach slide decks give an "Explore X with Y to discover Z" pattern. I did not verify these and they are not Bach/Bolton primary material. Do not attribute that template to RST.

## 7. Misreadings that Bach and Bolton explicitly reject
Primary source for most: Bach, "A Public Service Announcement About Exploratory Testing", 2013-09-21, https://www.satisfice.com/blog/archives/924. Others as marked.

- "ET is an excuse to skip planning or explanation". [VQ] "I do not teach evasiveness or obscurantism. I do not ever tell a tester that he can get away with refusing to explain his test process. Explaining testing is an important part of being a professional."
- "No test plan document means no plan". [VQ] "In RST, a plan is not a document, it's a set of ideas." [VQ] "the lack of a test plan (a guiding set of ideas) probably represents an immature and possibly inadequate test process, but the lack of a test plan document is not necessarily a problem."
- "No test documents means no accountability". [VQ] "In RST, a test is not a document, it's a performance."
- "RST has no reporting duty". [VQ] "In RST, we have no templates for reporting. But reporting is crucial... We teach the art of telling a testing story. Therefore, anyone who declines to explain himself when asked about his testing is not practicing RST. I disavow such testers."
- "RST is anti-tool". [VQ] "No, I am against bad work." and [VQ] "a tester who refuses to learn and use tools in general is not practicing RST."
- "Distinguishing checking from testing means checks are bad". [VQ] "when we criticize a checking-only test strategy, some people get confused and think we are criticizing the presence of checking rather than the lack of testing." The same post says a tester "who refuses to design or perform checks that are actually economical and helpful is not doing RST." The Testing and Checking Refined article adds that the definitions are not a moral judgment (I read this only as a fetch-tool summary, so treat it as [P]).
- "RST rejects all metrics". [P] RST supports "inquiry-focused metrics (which inspire questions rather than dictating decisions)" and opposes counting test cases as control. Phrase in quotes is [VQ].
- "ET freedom means irresponsibility". [VQ] "anyone who accepts the freedom of exploratory testing and cannot or will not manage that testing appropriately is an incompetent or irresponsible tester."
- "RST equals exploratory testing". [VQ] "Rapid Software Testing methodology (RST) is not the same thing as exploratory testing... RST is a methodology for doing testing (including scripted and exploratory testing) well. Therefore, anyone doing ET badly is not doing my methodology."
- "Exploratory and scripted are opposites". [P] Satisfice ET page: the testing process is always some mix. HTSM-era Bach and Bolton: "all testing is exploratory to some degree". See also "Exploratory Testing 3.0" at https://www.satisfice.com/blog/archives/1509, where the authors say exploratory testing ought to be called testing [VQ: "exploratory testing ought to be called testing"].
- "ET means unstructured". [VQ] "Exploratory testing is structured. Testers control its structure." (https://www.satisfice.com/exploratory-testing, as returned by the fetch tool.)
- "Bugs are concrete, countable things". [VQ] "'Bug' is a label for a construct, an idea." and [VQ] "bugs are not tangible, countable things; they're expressions of part of a relationship between some person and some product." (Better Software 2009)
- "Any oracle failure proves a defect". [VQ] "An inconsistency with one of the principles above doesn't guarantee that there's a problem". (FEW HICCUPPS post)
- "Passing checks prove the product works". [P] Satisfice ET page: seeing no problem is not seeing that there are no problems. [VQ] "Quality is an opinion, not a fact, so quality cannot be verified."
- Charters equal exploratory testing: I saw a commenter on the satisfice.com PSA post make this point (that SBTM and ET are different things). That is a comment, not Bach's own words, so I do not attribute it to him. I could not confirm Bach's own statement of this distinction. Treat as unverified.

## 8. Takeaways for writing charters (my synthesis, not source claims)
1. A charter is a mission for one reviewable session of about 90 minutes: what to test, or what problems to look for.
2. Name coverage by HTSM product element, and name the oracle families the tester should lean on (FEW HICCUPPS). Report coverage as the testing story.
3. Allow opportunity: record on-charter vs off-charter time and allow the charter to be rewritten to match what was done.
4. Output should be three stories: product (problems and risks), testing (coverage and oracles), and the quality of the testing (obstacles, testability, what was not covered and why).
5. Split any charter bigger than a session. Abort and replace if the tester cannot get anywhere.
6. Report "bug" only for product value threats the tester has an oracle for. Report uncertainty and test-process concerns as issues. Give a Problem, Example, Oracle.
7. Gaps: no primary guidance found on safety language, no formal good/bad charter rubric, no primary definition of risk.
