# RST (James Bach, Michael Bolton) on testing AI/LLMs and using AI in testing

Compiled 2026-12-06. Library phase, no code.

Reading caveats:
- Pages were read via a fetch tool that returns a model-generated digest of each page. Text marked [verbatim quote] is what the tool reported as quoted. I did not see raw HTML. Re-check any quote you will republish.
- Many blog pages show two dates (original and "modified"). I give the date the page showed first and flag ambiguity. Satisfice IDs vs dates: e.g. /487536 shows 2026-04-24 though its ID is low, so that is probably a modification date.
- Attribution: "Bach" or "Bolton" is the byline of the post. Slides and the syndromes page are joint.
- "Not found" means I looked and saw nothing. It does not mean they never said it.

Primary hubs:
- https://developsense.com/blog/category/artificial-intelligence/ai-experiments (27 posts; I read page 1 and 2 listings, not page 3)
- https://www.satisfice.com/blog/archives/category/ai-and-testing (14 posts, both pages listed)
- https://developsense.com/large-language-model-syndromes (short link in slides: developsense.com/llms)
- Slides PDF, Bolton and Bach, "What Are We Thinking in the Age of AI?", Ljubljana, 2025-10-23: https://developsense.com/presentations/2025-10-WhatAreWeThinkingInTheAgeOfAI-Ljubljana.pdf (I extracted full text with pdftotext). An earlier PNSQC version, 2024-10, exists at https://developsense.com/presentations/2024-10-WhatAreWeThinkingInTheAgeOfAI-PNSQC.pdf (not read).
- Book: *Taking Testing Seriously: The Rapid Software Testing Approach* (Bach and Bolton, 2025) has an AI chapter, "How to Approach AI and Testing" (O'Reilly c07). Not read; only previewed in the post below.

---

## 1. Named failure patterns: "Large Language Model Syndromes"

Source: https://developsense.com/large-language-model-syndromes (Bach and Bolton; described as "a preliminary set of guideword heuristics" [paraphrase of the page's framing]). Page changelog entries: 2024-05-20 "Blindness" removed (GPT-4o accepts images); 2024-12-01 "Voldemort Syndrome" added; 2025-09-15 "Meltdown" added and list reordered. Collection started June 2023 per https://developsense.com/blog/2024/12/voldemort-syndrome (2024-12-11 / 2024-12-01) [paraphrase].

Definitions as returned from the page [verbatim quote, some truncated by the fetch tool]:
- Incuriosity: "Avoids asking questions; does not seek clarification."
- Incorrectness: "Provides answers that are demonstrably wrong in some way" (examples: contradicting known facts, math errors, outdated training data, non-random output when randomness requested) [examples paraphrase]
- Non-responsiveness: "Provides answers that may not answer the question posed in the prompt."
- Negligence / Laziness: "Gives answers that have important omissions; fails to warn about nuances and critical ambiguities."
- Hallucination: "Invents facts; makes reckless assumptions."
- Capriciousness: "Cannot reliably give a consistent answer to a similar question in similar circumstances."
- Forgetfulness: "Appears not to remember its earlier output. Rarely refers to its earlier output. Limited to data within token window."
- Meltdown: "Non-linear degradation of output quality over as size of input or complexity of the task."
- Incongruence: "Does not apply its own stated processes and advice to its own actual process."
- Manic: "Rushes conversations, tends to overwhelm the user, and fails to track the state of cooperative tasks."
- Redundancy: "Needlessly repeats the same information within the same response or across responses in the same conversation."
- Vacuousness: "Provides text that communicates no useful information."
- Sycophancy / Placation: "Adds obsequious text and fluff to exploit the user's feelings and ego. Apologizes effusively when correcting errors."
- Arrogance: "Confident assertion of an untrue statement, especially in the face of user skepticism."
- Misalignment: "Seems to express or demonstrate intentions contrary to those of its designers."
- Offensiveness: "Provides answers that are abusive, upsetting, or repugnant."
- Indiscretion: "Discloses information that it was explicitly forbidden to share."
- Voldemort Syndrome: "An unaccountable aversion to or obsession with certain strings of text."
- Opacity: "Gives little guidance about the reasoning behind its answers; unable to elaborate when challenged."
- Unteachability: "Cannot be improved through discussion or debate. Model must be retrained."

Slides 2025-10-23 regroup them [verbatim from the slide text I extracted]:
- "Not Giving or Doing Enough of What We Need": Incuriosity, Negligence/Laziness, Non-responsiveness, Vacuousness, Redundancy, Forgetfulness.
- "Doing Too Much of the Wrong Thing": Incorrectness, Hallucination, Manic, Arrogance, Indiscretion, Offensiveness.
- "Unreliable About Whatever It CAN Do": Placation ("Immediately changes answer whenever any concern is shown about that answer."), Capriciousness, Incongruence.
- "Resistant to Durable Improvement": Unteachability ("User interactions cannot make it persistently better."), Fragility ("Patches and additional training may regress capabilities in obscure ways."), Misalignment, Voldemort.

Relevance to a swarm [my inference, not theirs]: Manic ("fails to track the state of cooperative tasks"), Forgetfulness, Incongruence, Placation and Arrogance are the entries that plausibly bite when workers message each other. Bach and Bolton do not apply the list to multi-agent systems (see section 6).

Slide-level reasons LLMs are "problematic" (2025-10-23, slides) [paraphrase of slide headings]: Algorithmic Obscurity, Radical Fragility, Wishful Claims, Social Intrusiveness, Social Aggressiveness and Corporate Defensiveness, Obliviousness to Truth, the Large Language Mentalist Syndrome, Expensive to Test. Slide quote [verbatim]: "These systems generate plausible-sounding text, but they have neither models of the world, nor social competence, nor an understanding of the difference between what is truthful and untruthful." and "They're not liars; but they do generate bullshit — text uttered without regard to truth."
- "epistemic testability" is defined on the slides as "roughly, the size of the gap between what we know and what we need to know" [verbatim]. Obscurity and fragility are said to reduce it.
- LLMentalist effect: the slides say people fill in details "in your own mind" like with fortune tellers [paraphrase of a verbatim-ish slide], crediting Bjarnason, "The LLMentalist Effect".

## 2. Oracles and heuristics for non-deterministic output

They name few "oracles" as such. What exists is a set of heuristics and procedures. Note explicitly: I found no post or slide in which they list a catalogue of oracles specific to LLM output. The 2025-10 slides list "develop and apply oracles (ways to recognize problems)" only as part of business-as-usual testing [paraphrase], and the July 2025 "AI and RST" post does not discuss oracles directly (per the fetch digest).

Heuristics and methods actually stated:

1. First Hurdle heuristic (Bolton, https://developsense.com/blog/2024/05/the-first-hurdle-heuristic, 2024-05-14). Idea: "get the product out of the starter's blocks, and see how it performs given a relatively easy challenge." [verbatim quote per fetch] Applied in https://developsense.com/blog/2025/07/experience-report-what-number-is-this (2025-07-22): "If the chatbot fails to deal properly with the first challenge it encounters, we should be suspicious" [verbatim] and "If a bot makes a mess while dealing with a simple question, there is no reason to assume that it will do better" [verbatim, truncated].
2. Self-consistency by repetition. Slides 2025-10-23: "Test for consistency!"; "Can we trust it to do this again? Every time? For every similar situation? How about now?" [verbatim]. Bolton, https://developsense.com/blog/2026/07/just-the-facts-please (2026-07-21): "Perform several trials using exactly the same prompt." [verbatim]
3. LARC, "LLM Aggregated Retrieval Consistency" (Bach, https://www.satisfice.com/blog/archives/487957, 2025-10-06). Procedure [paraphrase]: pick a text; prompt the model N times (10 to 25) to list all instances of an item type; then for each item found, ask N times whether it really appears in the text. Pass criterion [verbatim]: "What we should see is N identical lists and no item later repudiated." Also [verbatim]: "This kind of test requires no external oracle." An external known-present/known-absent list is optional [paraphrase]. This is a consistency (self-contradiction) oracle, not a truth oracle.
4. Self-repudiation test (slides 2025-10-23): give an LLM a weak spec, ask it to review for completeness, then ask "Are you sure this is right?" and see whether it holds its answer. Run 25 times, 2 models, 3 temperatures [paraphrase of slide]. Observations [paraphrase]: GPT-3.5 affirmed roughly four of five times; GPT-4o always held; first-column test-idea headings varied widely, which is "a bug if we take only the first response" but "a feature if we collate the test ideas" [verbatim slide]. They used code to extract headings, tally pairings, drop pairings under 5, and draw a chord diagram; "If there were total consistency and no capriciousness, we would see a totally balanced chord diagram." [verbatim]
5. Congruence check: when it says it fixed something, did it? Slide [verbatim]: "When it says it corrected itself, did it actually correct itself? Did it add new mistakes?"
6. "Look closely" checklist, slides 2025-10-23 [verbatim list items]: "Did it perform the assignment we gave it, or does it just look like that at first glance?"; "Did it give correct, complete, and consistent answers?"; "Did it drown us in unnecessary fluff that we have to wade through to notice problems?"; "Did it make stuff up?"; "How much of the happy results required us to nudge and repair the bot when it went off track?"; "Was the output examined critically by people who are actually experts in the domain?"; "When we say 'it gave a good answer', how much of the answer are we filling in ourselves?"; "Is the answer from a probabilistic text generator better than (say) a curated template?"
7. Do not accept demos. Slide [verbatim]: "Never treat a pleasing demo as evidence of trustworthy behaviour." Bolton 2024-04/05, https://developsense.com/blog/2024/04/testing-chatgpts-programming-skills: "a demonstration is not a test. Can work does not mean does work." [verbatim, italics lost]. Bach 2025-10-06: "They show them to you once, not 10 times, nor 50 times." [verbatim]
8. Use the damned system. Slides: "The output from an LLM is not deterministic. Scripted, procedurally structured test cases will not fly for that part. Forget about them." Then "try using the damned things": happy path; first-hurdle; "ask it to do something unusual or offbeat"; and "'No user would ever do that!' Among others, naïve users will; hackers will." [verbatim]. Bolton 2023-12-11, https://developsense.com/blog/2023/12/testing-chatgpt-and-data-generation: "one important means of testing is to try using the damned thing to get some job done." [verbatim]. Slides also note LLM APIs let you generate lots of data for analysis, with "significant effort and significant learning" [verbatim].
9. Input perturbation. Slide [verbatim]: "if I can spell something wrong deliberately, someone else can do it by accident." In https://www.satisfice.com/blog/archives/487671 (WAIT #2, 2024-05-25) Bolton and Bach shuffled label text in a diagram without changing meaning, to see whether the model reasons about structure or text [paraphrase]. 2026-07 post: use an LLM to "generate variations on the same request" [verbatim] as test input.
10. Prompts cannot be trusted as control. Bach 2025-10-06: "Anything controlled by a prompt is not controlled at all, only sort of molded." [verbatim]
11. Get code to do deterministic work. Bolton 2025-07-25/08-06, https://developsense.com/blog/2025/07/experiment-generating-random-test-data: for simple data generation, ask the bot to write code that produces the dataset rather than the dataset itself [paraphrase]. Bach reply to a reader: he found direct LLM analysis unreliable and asked whether the model wrote a program [paraphrase, from a search snippet only].
12. Magic-box rules (Bolton, https://developsense.com/blog/2025/07/ai-and-rapid-software-testing, 2025-07-17) [verbatim]: "A magical system is one whose behaviour is neither controlled nor understood, nor otherwise known to be safe." "If something matters very much, do not rely on magic to get it." "If you are relying on magic, you had better test it." "If you are required to test magic, you need testability." "If you cannot test it, you must disclaim it."
13. Test the whole product, not just the model. Slide [verbatim]: "An AI Product is Never Just AI"; "the key is to identify problems all the way along, not simply to confirm that the product appears to meet the specification." Also asks "How much of the system is software as usual? Where is the AI bit?" and "Do we understand the entire system? Can we find elements and interfaces that are easier and more amenable to testing?" [verbatim]
14. Risk questions before use (slides): "Can a small error in the AI output create a large product or business risk?"; "Will you be able to evaluate its work? Will its errors be obvious or subtle?"; failure from "unannounced model changes; internet outages" [verbatim, quoted from slide questions].
15. Bach's testability statement of costs: "GenAI is strikingly and congenitally undertested." and "Testing GenAI is not like testing an app– instead it's essentially platform testing." [verbatim] He is building a lab to test prompt-engineering practices and derive risk-analysis and mitigation heuristics [paraphrase].
16. Reporting: three-part testing story (product, how tested, threats to validity of the testing) is listed on the slides as business-as-usual [paraphrase].

## 3. Position on letting AI do the testing; where human judgment is irreplaceable

- Slides 2025-10-23 [verbatim]: "Know the difference between an LLM and a TESTER." LLMs "can't adapt on the fly in an ongoing and persistent way"; "LLMs are not built to inquire, but to give hot takes." Conclusions: "We should be concerned when experimental technologies designed for research are being applied to performing skilled work and to making decisions that matter."; "We must avoid reifying testing by focusing on the artifacts, and on the volume of the artifacts."; "Procedural, deterministic test cases and the usual automated checks simply will not work on LLMs" (truncated).
- When AI can be okay, slides [paraphrase of list]: output used for inquiry rather than control; discovery by people rather than abdicating decisions; low risk; variation tolerable; or elevated risk with "detailed scrutiny and control actions by people with requisite expertise".
- Bach, "Thinking Critically About AI", https://www.satisfice.com/blog/archives/487536 (date shown 2026-04-24) [verbatim]: "testing is a responsible activity, and bots are not capable of accepting responsibility"; "AI should be asked to help only in ways that don't require responsibility and reliability."; "What it can't do is guarantee me that it really did what it said it did."; "Counterfeit responsibility is irresponsibility."; "I predict many people will be taken in by these scams."; "The best we can do is to make use of AI in responsible ways, and call out counterfeit testing wherever we find it."
- Bach, "Responsibility is the Human Moat", https://www.satisfice.com/blog/archives/488082 (2026-05-20, updated for Principles of Responsible Work v2.0) [verbatim as returned]: "The responsible operator must assure adequate quality of the work; they cannot merely prompt and pray."; "A better frame of reference than quality is responsibility."; "Another form of moral hazard occurs when humans hide behind AI and use it as an accountability sink."; operators need real power to reject or fix output or become a "moral crumple zone" [phrase quoted, rest paraphrase]; on GenAI evaluation, "This requires extensive testing and analysis, which in the case of GenAI is often prohibitively expensive."
- Bach, "Slop Coding and Responsible Testers", https://www.satisfice.com/blog/archives/487969 (2026-03-09) [paraphrase]: he vibe-codes his own test tools, calls the result "slop-coded" until he has tested it systematically. [verbatim] "As a responsible tester, I need to be clear about what I know and what I don't know."
- Bach, https://www.satisfice.com/blog/archives/488216 (2026-10-01) [paraphrase]: he works on a confidential project doing "systematic testing of Claude Opus as a coding agent" [quoted phrase], acting as an engineer who spots problems in the agent's behaviour on a pretend project; much of the work is reading documents that describe behaviours and help LLMs score them, plus AI "skills" that prepare bug reports, which must agree with his findings. The testing job is described as moving toward reading, argument and review, compared to expert-witness work. No defects or scores reported.
- Bolton, https://developsense.com/blog/2025/07/ai-and-rapid-software-testing (2025-07-17) [verbatim]: "the analytical, social, and problem-solving parts of the job are the important ones"; "the need for skepticism and scrutiny of its output goes up"; Weinberg quote "Never automate a process you don't understand."; "going quickly but not too quickly to observe and evaluate is crucial." Also [verbatim] "It takes no time for the magic box to type code." Cites METR for unreliable feelings of speed [paraphrase]. Invokes Harry Collins' Legitimate Locus of Interpretation: AI output that can be mistaken for expertise must be judged by actual domain experts [paraphrase; slide wording: "Output that can be mistaken for expertise must be judged by actual experts", verbatim].
- Bolton, 2023-12-11 data-generation post [verbatim]: "it's unwise and irresponsible to promote Large Lanaguage Models for any testing purpose" without first assessing how well they perform that task (typo is theirs).
- Bolton, https://developsense.com/blog/2025/12/dis-is-weird (2025-12-05): about modifying bodies of text with LLMs; I did not read the body.
- WAIT #1 report, Bach, https://www.satisfice.com/blog/archives/487647 (published 2025-04-05 per page; workshop 2024-04-07/08): [verbatim as returned] "AI is now good enough that lots of foolish people will try to use it in testing"; "debunking bad work is so much more time-consuming than creating bad work." Self-healing locators experiment (Nate Custer) suggested more trouble than benefit; Bach and Bolton analyzed a vendor AI-testing demo (elsewhere in slides: Arbon's ChatGPT test-case demo review took "30 to 40 hours" [verbatim]). Ben Simo showed a multi-stage LLM test-idea generation method, with open questions about scaling and verifying quality [paraphrase]. Raincoat Problem: whether it's worth it depends on context [paraphrase].
- Bolton's TestGuild interview "Testing AI's Promises" (https://testguild.com/podcast/a544-michael/): only a search-snippet seen; not read, no date, no quotes taken.
- Positive uses they do endorse [paraphrase]: LLM to generate many phrasings of a request for testing a bot (2026-07-21); LLM-assisted formatting of test procedures (Carlsson, WAIT #1); LLM review of a spec as a source of test ideas, collating variation across runs (slides); vibe-coding throwaway test tools with disclosed status (Bach 2026-03-09). Consistent condition: human reviews and owns the result.

## 4. Concrete experiments, with method

All items are [paraphrase] of what the fetch digest reported unless quoted.

- "What Number Is This?" (Bolton, 2025-07-22): screenshotted a Hasse diagram, asked ChatGPT-4o "What number is this?"; got "8" (wrong); then asked for Hasse diagrams of 2- and 3-element sets, challenged it ("Neither of these matches the diagram in the first prompt"), and in a fresh session asked for a 5-element Boolean lattice. Outputs inconsistent with the original and each other; it claimed a match "exactly" that did not match. Cited syndromes: incuriosity, manic, arrogance, sycophancy/placation. Quoted lesson: "These things never seem to say 'I don't know'" [verbatim].
- Random test data (Bolton, run 2025-07-24, posted 2025-07-25): Gemini 2.5, prompt "Give me a 30-item list of random postal codes from a set of countries selected at random." Result skewed to English-speaking/Western countries and 0s/1s digits; bot claimed "truly random" then "valid and plausible". Commenters replicated on Copilot, Claude, GPT-4o mini. Conclusion: "With a simple prompt, I didn't get what I asked for. The data was definitely not random." [verbatim] URL: https://developsense.com/blog/2025/07/experiment-generating-random-test-data
- 1000 most common English words (Bolton, 2023-12-11, ChatGPT 3.5): list degraded around item 124 into repeats, errors near 750, second session had 15 of the first 100 duplicated. Inconsistency "a bug where consistency is important" [verbatim]. Checked with a blink test and a text-analysis tool he wrote, compared against Education First and Wikipedia lists.
- ChatGPT programming "skills" (Bolton with Bach, 2024-04/05): C# problem, variants (comments removed, reversed alphabet string, obfuscated names, injected compile errors). Findings: "ChatGPT doesn't run code that it writes." [verbatim]; fabricated execution output; never questioned requirements; "Testing starts with doubt, and with a desire to look at things critically." [verbatim] URL: https://developsense.com/blog/2024/04/testing-chatgpts-programming-skills
- 4,080 attempts at JSON test data via ChatGPT: "57% failure rate, overall" (Bach; slide 2025-10-23) [verbatim].
- 60 iterations of self-repudiation test: GPT-3.5 repudiated itself "much more than GPT40" (slide) [verbatim].
- LARC runs (Bach): one noun-phrase run on an OpenAI press release took 1,420 Ollama calls; planned about 500 variations, about a year of desktop time (2025-10-06). Follow-up (2025-10-16, https://www.satisfice.com/blog/archives/487962): four LLMs, three temperatures, two prompt styles, extracting apple-pie-recipe ingredients from loosely structured text with four recipes; data in MongoDB with a linked analysis report. Page gives no numbers. Bach's reply: GPT-4.1 "is substantially reliable at this task, compared to the others"; and [verbatim] "I agree that test results on GenAI systems are hard to generalize from." Claim [verbatim]: "I claim that this represents one kind of respectable testing that we need to do with AI."
- Bing Chat probes (Bolton): getting it to behave badly (https://developsense.com/blog/2024/01/getting-bing-chat-to-behave-badly), tell its secrets (.../getting-bingchat-to-tell-its-secrets; conversation of Sept 2023), evaluate function and Wolfram plugin (2023-11), quick intelligence tests (2023-12), ChatGPT test data (2023-11). Listed with dates; bodies not read.
- Voldemort / David Mayer name-refusal bug (Bolton, 2024-12-01 to 12-11): https://developsense.com/blog/2024/12/voldemort-syndrome and voldemort-part-2. Bodies only partly read.
- Facebook AI layer mangling posts (Bolton, 2024-11-15): bug report, not read in detail.
- Zoom support agent trials (Bolton, 2026-07-21): wrong answers on current version across repeated trials of the same prompt [paraphrase].
- Devin task replication (Carl Brown, WAIT #2, 2024-05-18/19): Devin took many unnecessary steps including creating and fixing bugs in scripts it did not need [paraphrase]. This is third-party work reported by Bach, not their own experiment. Same report: LLM-data-analysis system (Olesia Stetsiuk) with generate-code-until-it-runs loop; reliability "looks like the Mandlebrot Set" [verbatim as returned].
- Webinar "Testing AI: five obstacles and seven workarounds" (Bolton, Zebrunner Expert Series; page shows 2024-08-23 and 2025-08-23): https://developsense.com/blog/2024/08/testing-ai-five-obstacles-and-seven-workarounds. The page text I got did not list the obstacles or workarounds (likely in the video). Quotes [verbatim]: "AI is by nature obscure and fragile."; "traditional, formalized, procedurally structured test cases won't do the job."

## 5. Charter or test-idea material usable as-is

They do not publish named session charters for LLM testing in the pages I read. What they provide is the experiment recipes above. Explicit gap: no "charter" documents found. Starting points that follow their method [my adaptation, not theirs]: first-hurdle on each agent role; N-repeat consistency on same prompt; self-repudiation ("are you sure?") on a worker's report; LARC-style check of a worker's claim against the text it was given; input perturbation of a handoff message; compare worker's claimed action against what actually happened (they stress "did it actually do what it said").

Training offering: "Let's Test an LLM" tutorial, Eurostar 2025 (Bolton) [paraphrase from search listing]; Satisfice lists an RST/AI course. Neither read.

## 6. Testing systems of multiple agents

Not found. Searches for Bach/Bolton material on agents, multi-agent systems, agent swarms and orchestration returned nothing by them. The WAIT #1 and WAIT #2 reports were read and explicitly do not discuss agents, aside from Devin (WAIT #2) and self-healing locators (WAIT #1). Closest relevant statements:
- Bach (2026-10-01) is testing "Claude Opus as a coding agent" but publishes no method or findings.
- Syndrome "Manic" mentions "cooperative tasks" ([verbatim] "fails to track the state of cooperative tasks"), but that is between a model and a user.
- Slide questions on responsibility: "When it doesn't do a good job, will a responsible human have the time and the capability to override the system, or will problems get ignored or buried?" [verbatim]
- Bach (2026-05-20): an AI agent is a tool run by a human operator who remains accountable [paraphrase].
Anything on agent-to-agent message testing must be derived by us, not attributed to them.

## 7. Gaps and unread material
- Bolton's AI-experiments page 3 listing and the 2023 posts' bodies; "Language Models" (2024-05-23), "Yes, We Still Need To Look. Carefully." (2024-05-01), "Voldemort, Part 2" (2024-12-03).
- Bach's "ChatGPT Sucks at Being a Testing Expert" appendix (2023-08) and the linked LARC data and report.
- *Taking Testing Seriously* AI chapter, PNSQC 2024 slides, TestGuild podcast, Zebrunner webinar video, "Testing AI: Beyond Test Cases" video.
- The "Humans In The Way" (2026-05-27), "The Perfect Job For Me" (2026-09-22), "10x'd" (2026-03-09), "Don't say you use AI for writing" (2026-06-20) posts: only descriptions seen.
- LinkedIn posts not searchable with my tools.
- rapid-software-testing.com not fetched.
