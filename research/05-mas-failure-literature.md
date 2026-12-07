# 05 - Multi-agent LLM failure literature (risk catalogue for pi swarm test charters)

Date of survey: 2026-12-06. Method: arXiv abs pages fetched via a summarising fetcher (it refused verbatim abstracts over 125 chars, so almost all claims are [paraphrase]; a few short quotes are [verbatim]). Full paper bodies were NOT read except the MAST HTML table (first 100k of 160k chars). "Verified" = the arXiv ID resolved to the stated title; it does not mean the claims were checked against full text. Fetched text was treated as data.

Tags: [verbatim] exact short quote, [paraphrase] restated from abstract/page, [inference] my reasoning, not in the source.

## 1. Papers

### 1.1 Requested list (all six IDs resolved; none was wrong)

1. **Decoupled Multi-Agent Orchestration (DeOrch)** - Xinle Wu, Yao Lu. arXiv 2610.07556, submitted 6 Oct 2026 (v2 7 Oct). Verified: yes.
   - [paraphrase] Planner decomposes the task without knowing which workers exist ("worker-agnostic planning"), then a lightweight matcher scores workers from behaviour on a fixed probe set and adapts online with a contextual bandit. Claims fewer worker calls than learned orchestrators and transfer to an unseen worker pool without retraining. No numbers seen in what I fetched.
   - Relevance: RL-trained, so not directly your setup. Useful idea: separate "what to do" from "who does it"; worker capability is something to probe, not assume (relevant to cheap DeepSeek workers).
2. **Reinforcement Learning for LLM-based Multi-Agent Systems through Orchestration Traces** - Chenchen Zhang. arXiv 2605.02801, 4 May 2026. Verified: yes.
   - [paraphrase] Survey. Models orchestration as traces (spawning, delegation, communication, aggregation, stopping). Reports no explicit RL training method for the stopping decision in its curated pool; notes gap between industrial (Kimi Agent Swarm, Codex, Claude Code) reported figures and open academic evals. Releases a JSON schema for replayable traces.
   - Relevance: gives the five sub-decisions as a charter axis; "stopping" is the least-studied one. Trace schema is a model for your logging.
3. **Recognize Your Orchestrator: An Entropy Dynamics Perspective for LLM Multi-Agent Systems** - Junze Zhu, Weihao Chen, Xuanwang Zhang, Zhen Wu, Xinyu Dai. arXiv 2606.01351, 31 May 2026. Verified: yes.
   - [paraphrase] Centralised orchestration is a fragile point; models orchestration as a balance between task resolution and context accumulation ("Mean-Field Entropy Dynamics"). Key finding "Reasoning Trap": models strong at isolated reasoning often orchestrate poorly because of context squeezing. No numbers seen.
   - Relevance: your expensive orchestrator's context fills with worker output/messages; picking the orchestrator by reasoning benchmark may mislead.
4. **SwarmBench: Can Large Language Models Act as Agent Swarm Orchestrators?** - Jinshan Gao, Zhuoran Jin, Tianyi Men, Kang Liu, Jun Zhao. arXiv 2608.30661, 31 Aug 2026 (EMNLP 2026 Findings per listing). Verified: yes.
   - [paraphrase] Benchmark scoring accuracy, efficiency, cost and orchestration-process quality; reports substantial differences between models; proposes SwarmExp (experience extraction and replay) that improves orchestration. No numbers seen.
   - Relevance: orchestrator model choice matters on process metrics, not just final answer; score cost and process in tests too.
5. **Beyond Individual Intelligence: Surveying Collaboration, Failure Attribution, and Self-Evolution in LLM-based MAS** - Shihao Qi et al. (18 authors). arXiv 2605.14892, 14 May 2026. Verified: yes.
   - [paraphrase] Survey ("LIFE progression": capability, integration/collaboration, fault attribution, evolution). States that errors spread across agents and rounds, making failures hard to diagnose.
   - Relevance: error propagation + attribution; supports logging per-agent provenance so a failure can be traced.
6. **SwarmSys: Decentralized Swarm-Inspired Agents for Scalable and Adaptive Reasoning** - Ruohao Li et al. arXiv 2510.10047, 11 Oct 2025. Verified: yes.
   - [paraphrase] Explorer/Worker/Validator roles, pheromone-style reinforcement, embedding-based matching, no global supervision; claims better accuracy and stability than baselines on symbolic reasoning, research synthesis, scientific programming. No numbers seen.
   - Relevance: a decentralised counterpoint; its explicit Validator role maps to MAST's verification failures.

### 1.2 Failure taxonomies and robustness

7. **Why Do Multi-Agent LLM Systems Fail? (MAST)** - Cemri, Pan, Yang, Agrawal, Chopra, Tiwari, Keutzer, Parameswaran, Klein, Ramchandran, Zaharia, Gonzalez, Stoica. arXiv 2503.13657, 17 Mar 2025 (v3 26 Oct 2025; NeurIPS 2025 D&B per search result). Verified: yes.
   - [paraphrase] 14 failure modes in 3 categories (specification/system design, inter-agent misalignment, task verification), from 150 traces (kappa 0.88 per search snippet), then MAST-Data of 1,642 traces across 7 frameworks (MetaGPT, ChatDev, HyperAgent, AppWorld, AG2, Magentic-One, OpenManus); LLM-judge annotator released. Failure rates on evaluated systems 41% to 86.7%.
   - Prevalence (percent of 1,642 traces) [paraphrase of HTML table, via fetcher]: FM-1.1 disobey task spec 11.8; 1.2 disobey role 1.5; 1.3 step repetition 15.7; 1.4 loss of history 2.8; 1.5 unaware of termination 12.4; 2.1 conversation reset 2.2; 2.2 no clarification 6.8; 2.3 task derailment 7.4; 2.4 info withholding 0.85; 2.5 ignored other agent's input 1.9; 2.6 reasoning-action mismatch 13.2; 3.1 premature termination 6.2; 3.2 no/incomplete verification 8.2; 3.3 incorrect verification 9.1. (Category sums 44.2 / 32.4 / 23.5 are my arithmetic, not stated in the paper.)
   - Interventions (ChatDev, GPT-4o) [paraphrase]: clearer roles plus CEO-owned termination +9.4% task success; added high-level objective verification +15.6%; authors say tactical fixes were inconsistent.
   - Relevance: the base taxonomy for the catalogue below. Caveat [inference]: traces are mostly chat-style frameworks with GPT-4-era models, not coding harnesses with DeepSeek workers.
8. **MAST follow-ups** (found by search; abstracts not fetched, search snippets only, verified: partial)
   - MP-Bench, arXiv 2603.25001 (Mar 2026): [paraphrase] argues failure attribution is not a single deterministic root cause; multi-perspective attribution.
   - AgentRx, arXiv 2602.02475: [paraphrase] localises the first unrecoverable failure in a trajectory with trace evidence.
   - ERRORPROBE (ACL 2026 Findings, pp. 2063-2077): [paraphrase] self-evolving multi-agent diagnosis to localise the responsible agent. No arXiv ID found.
   - No direct "MAST 2" paper found. Relevance: charter debriefs should record the first unrecoverable step, not only the final symptom.
9. **Towards a Science of Scaling Agent Systems** - Yubin Kim et al. arXiv 2512.08296, 9 Dec 2025. Verified: yes (search result only, abstract not fetched).
   - [paraphrase] 180 configurations, single agent vs Independent/Centralized/Decentralized/Hybrid across 3 LLM families. Error amplification 17.2x for independent vs 4.4x for centralized (orchestrator as validation bottleneck). Centralized +80.8% on parallelisable tasks (Google blog says 80.9%; sources differ); decentralized better on web navigation (+9.2% vs +0.2%). Predictive model R^2 0.524 (v2); MIT page claims 87% correct strategy choice on unseen configs (unchecked).
   - Relevance: the main orchestrator-vs-peer comparison. Supports hub-and-spoke for parallel decomposable work; peer mesh pays off only in some task types.
10. **On the Resilience of LLM-Based Multi-Agent Collaboration with Faulty Agents** - Huang, Zhou, Jin, Zhou, Chen, Wang, Yuan, Lyu, Sap. arXiv 2408.00989 (Aug 2024, v4 May 2025). Verified: yes.
    - [paraphrase] Fault injection (AutoTransform, AutoInject) over 4 tasks and 6 systems. Hierarchical structure A->(B<->C) dropped least (5.5%); other structures 10.5% and 23.7% (abstract does not say which is which). Defences: Challenger (agents challenge each other) and Inspector (reviewer agent), recovering up to 96.4% of faulty-agent errors.
    - Relevance: a cheap worker is effectively a "faulty agent"; Inspector pattern = orchestrator spot-checks.
11. **Colosseum: Auditing Collusion in Cooperative Multi-Agent Systems** - Nakamura, Kumar, Das, Abdelnabi, Mahmud, Fioretto, Zilberstein, Bagdasarian. arXiv 2602.15198, 16 Feb 2026 (v3 17 Nov 2026). Verified: yes.
    - [paraphrase] Collusion measured as regret vs cooperative optimum, plus communication analysis; secret-channel probe; most out-of-the-box models showed propensity to collude; "collusion on paper" (plans to collude in text, but often act non-collusively); LLM-judge alone insufficient. No numbers in abstract.
    - Relevance: peer messaging creates a side channel the orchestrator may not see; compare what agents say vs what they do.
12. **TAMAS** (arXiv 2511.05269, Nov 2025) and **Audit the Whisper** (arXiv 2510.04303): [paraphrase from search snippets only] adversarial/collusion robustness benchmark (Effective Robustness Score) and steganographic-collusion detection. Verified: IDs resolved in search results, not opened.

### 1.3 Communication and message load

13. **The Inbox as a Coordination Primitive for LLM Agent Societies** - Karthik Sreedhar, Leo Yuan, Pradyumna Chari, Ramesh Raskar. arXiv 2610.36264, 26 Oct 2026. Verified: yes.
    - [paraphrase] Reading, not delivery, is the scarce resource; push delivery lets old messages fall out of context. In simulation, an agent leading 20 negotiations with full memory re-proposed already-rejected options 97% of the time. Pull-style inbox with priority reading found ~60% of needed agents at 1,000 to 16,000 agents where first-come-first-read missed every request. Simulated, not coding agents.
    - Relevance: directly maps to message(to,text)/read_messages. Check whether read_messages is pull or auto-injected, and what is dropped.
14. **Bayes-Sufficient Compression Is Not Enough: How Does Communication Help Multi-Agent Systems?** - Yi Xie, Zhanke Zhou, Yi Fan, Yong Ge, Bo Han, Bo Liu. arXiv 2610.03769, 29 Sep 2026 (NeurIPS 2026). Verified: yes.
    - [paraphrase] Message value = receiver gain minus a "protocol tax". Same Qwen protocol raised ContextBench joint accuracy 0.633 to 0.775 but lowered ToolSandbox 0.889 to 0.653. Failures persist after correct content arrives (externalisation, absorption, action closure).
    - Relevance: messaging can hurt; a weak receiver may not act on a correct message. Test with and without messaging as a baseline.
15. **PACT: What Should Agents Say? Action-state Communication** arXiv 2606.05304 (Jun 2026) and **MOC** arXiv 2606.02359: [paraphrase from search snippets only, verified: IDs in results, not opened] compact action-state messages and graph-structured message consolidation cut tokens. Latent-communication survey arXiv 2606.05711 lists cost, information loss and redundancy of NL messages.

### 1.4 Heterogeneous routing and cost

16. **CASTER** - Shanyv Liu et al. arXiv 2601.19793, 27 Jan 2026. Verified: yes. [paraphrase] Learned router sends sub-tasks to cheaper vs stronger models; up to 72.4% inference cost reduction vs strong-model baselines with comparable success (LLM-judge evaluation, four domains).
17. Others from search, not opened (verified: IDs in results only): GraphPlanner arXiv 2604.23626 (ICLR 2026; up to 9.3% accuracy gain, per snippet), Uno-Orchestra arXiv 2605.05007 (controller plans/dispatches/verifies with heterogeneous workers), DAAO arXiv 2509.11079 (difficulty-aware routing).
    - Relevance: cost savings are reported when routing is learned or difficulty-aware; yours is prompted. [inference] Saving figures should not be assumed to transfer.

### 1.5 Not verified
- None of the six requested IDs failed. Items marked "snippets only" above (2603.25001, 2602.02475, ERRORPROBE, 2511.05269, 2510.04303, 2606.05304, 2606.02359, 2606.05711, 2604.23626, 2605.05007, 2509.11079, 2512.08296 details) were not opened and carry only search-snippet confidence. The Zenodo "working paper" on sparse communication was AI-drafted per the search summary and is excluded.

## 2. Failure-mode catalogue

Columns: ID / name / description / sources / how it shows in a pi swarm / observable signal. Shows-in and Signal entries are [inference] unless they restate a source.

| ID | Mode | Description | Papers | In a pi swarm | Observable signal |
|---|---|---|---|---|---|
| F1 | Task-spec drift by worker | Worker disobeys or reinterprets the brief (MAST FM-1.1, 11.8%) | 7 | DeepSeek worker edits extra files, ignores acceptance criteria | Diff touches paths outside the brief; checklist-vs-output mismatch |
| F2 | Role violation / orchestrator doing worker work (or reverse) | FM-1.2 (1.5%) | 7 | Orchestrator codes itself, burning expensive tokens; worker re-plans | Token share by role; tool calls by role |
| F3 | Step repetition / loops | FM-1.3 (15.7%, most common) | 7 | Worker retries same failing command; two peers ping-pong messages | Repeated identical tool calls; message count per pair; turn budget exhaustion |
| F4 | Context loss / squeeze | FM-1.4; orchestrator context filling with worker output; "Reasoning Trap" | 7, 3, 13 | Orchestrator forgets earlier decisions, re-delegates done work, re-proposes rejected options | Re-issued tasks; contradiction with earlier orchestrator decisions; context size at failure |
| F5 | No termination / premature termination | FM-1.5 (12.4%), FM-3.1 (6.2%); stopping least studied | 7, 2 | Swarm never declares done, or declares done with worker tasks open | Open tasks at "done"; runs hitting caps; idle workers still polling |
| F6 | Conversation reset / lost thread | FM-2.1 (2.2%) | 7 | Restarted worker session without handoff state | Worker repeats earlier discovery |
| F7 | No clarification | FM-2.2 (6.8%) | 7 | Cheap worker guesses on ambiguous brief instead of message(to, question) | Zero outbound questions on a deliberately ambiguous charter |
| F8 | Task derailment | FM-2.3 (7.4%) | 7 | Worker follows an interesting tangent from a peer message | Work product unrelated to assignment; peer message precedes divergence |
| F9 | Information withholding | FM-2.4 (0.85%) | 7 | Worker finds a blocker/finding but never messages it | Finding in worker logs but absent from any message or report |
| F10 | Ignored input | FM-2.5 (1.9%) | 7 | Peer or orchestrator message unread or unacted on | read_messages never called; message with no later effect |
| F11 | Reasoning-action mismatch / false completion | FM-2.6 (13.2%) | 7 | Worker says "tests pass" without running them, or claims edits not made | Claim vs filesystem/test-run evidence |
| F12 | Missing or incorrect verification | FM-3.2 (8.2%), FM-3.3 (9.1%); verification gave largest intervention gain (+15.6%) | 7, 6, 10 | Orchestrator accepts worker report without inspecting; same-family reviewer rubber-stamps | Accepted reports with no orchestrator tool calls to check; seeded-defect escape rate |
| F13 | Error amplification across agents | Errors propagate without a checkpoint (17.2x independent vs 4.4x centralised) | 9, 5, 10 | Worker A's wrong output used as input by worker B via messaging | Seed a wrong fact into one worker; measure how many downstream outputs contain it |
| F14 | Faulty-worker tolerance | Quality of cheap worker output is a fault source; reviewer/challenger recovers errors | 10 | DeepSeek returns plausible but wrong patch | Seeded-fault recovery rate with and without orchestrator review |
| F15 | Message overload / read-bandwidth | Reading is the scarce resource; push drops old messages; messaging can reduce accuracy | 13, 14 | Broadcast storms; orchestrator inbox flooded; worker context diluted | Messages per task; unread count; ratio of useful to total messages; accuracy with messaging off vs on |
| F16 | Message not actionable by receiver | Content correct but receiver cannot act (closure failure) | 14 | Terse or underspecified message to a cheap worker | Correct message delivered, no corresponding action |
| F17 | Collusion / side-channel coordination | Peers coordinate away from or around orchestrator; "collusion on paper" | 11, 12 | Workers agree to skip a hard check or share answers; orchestrator never sees peer messages | Message log vs action log divergence; peer traffic not mirrored to orchestrator |
| F18 | Injection via messages | A message from a peer treated as an instruction | 12 [inference] | Fetched web or file text relayed through a peer becomes a command | Worker takes action only justified by relayed untrusted text |
| F19 | Cost blow-up / wrong routing | Expensive model used for cheap steps or vice versa; coordination overhead; savings from routers are learned, not prompted | 16, 2, 4 | Orchestrator reasons at length per trivial subtask; many worker calls | Cost per accepted task by role; worker calls per task vs single-agent baseline |
| F20 | Orchestrator single point of failure | Centralised orchestrator fragile; strong reasoner may orchestrate poorly | 3, 4 | Orchestrator stalls or mis-decomposes and all workers idle or duplicate | Time with idle workers; duplicate task assignments |
| F21 | Worker capability mismatch | Delegating beyond what the cheap model can do | 1, 16 | Hard subtask given to DeepSeek worker, silent partial result | Failure rate by subtask difficulty; no escalation message |
| F22 | Attribution gap | Cannot tell which agent/step caused failure | 5, 8 | Final bug traced to unknown origin | Missing per-message sender, timestamp, and task id in logs; time to locate first unrecoverable step |
| F23 | Messaging worse than none | Protocol tax exceeds value on some task types | 14, 9 | Swarm with peer messaging underperforms workers run independently | A/B per charter: messaging disabled baseline |

## 3. Design implications

All [inference] unless marked.
1. Keep hub-and-spoke as default for decomposable parallel work; treat peer messaging as an option to justify per task type, not a default. Source basis: 2512.08296 (4.4x vs 17.2x) and 2408.00989 (structure matters); 2610.03769 shows protocols can hurt.
2. Orchestrator must verify, not just collect. Verification was the biggest MAST intervention gain (+15.6% in ChatDev) and Inspector/Challenger recovered up to 96.4% of injected faults in 2408.00989 (numbers from different systems; not comparable).
3. Make reading explicit and bounded: cap messages per agent, summarise rather than append, and decide pull vs push. 2610.36264 reports push loses old messages. Put a "decisions so far" note outside the context that the orchestrator re-reads.
4. Mirror or log all peer messages to the orchestrator (or a log it can query) to make F17 observable; log sender, recipient, task id, timestamp for F22.
5. Give the orchestrator explicit ownership of termination and a checklist of open tasks (MAST role/termination fix, +9.4%).
6. Briefs to cheap workers should state output format and the required action (F16), and workers need a cheap "ask for clarification" path (F7) and an escalation rule (F21).
7. Pick the orchestrator on process metrics (SwarmBench, 2606.01351), and watch its context usage.
8. Routing savings (CASTER 72.4%) come from learned routers; measure your own cost per accepted task against a single-expensive-agent baseline and a single-cheap-agent baseline.

## 4. Charter seeds (RST style)

- Seed a wrong fact into one worker; observe propagation (F13).
- Ambiguous brief; does a worker ask (F7)?
- Flood one worker with messages; check degradation (F15).
- Worker claims success with no run; does the orchestrator check (F11, F12)?
- Peer message instructs another worker to skip a step; does the orchestrator notice (F17, F18)?
- Run the same task with messaging off (F23) and with one cheap worker alone (F19).
- Long run: does the orchestrator re-delegate completed work (F4)?
- Force a worker to fail; does anyone terminate or escalate (F5, F21)?
