## by kind
| kind | runs | total cost $ | median cost $ | median min (non-suspended) | suspended |
|---|---|---|---|---|---|
| bestof | 5 | 0.39 | 0.077 | 8.76 | 0 |
| explore | 19 | 21.51 | 0.652 | 6.02 | 2 |
| harness | 24 | 0.82 | 0.026 | 1.06 | 1 |
| scout | 1 | 0.35 | 0.351 | 6.02 | 0 |
| smoke | 1 | 0.01 | 0.012 | 0.15 | 0 |
| solo | 13 | 0.29 | 0.019 | 4.255000000000001 | 0 |
| swarm | 20 | 6.07 | 0.167 | 11.094999999999999 | 0 |
total cost 29.45 runs 83

## explore runs
| run | target | backend | reason | cost | min | testers | findings.md Problems | $/finding | expl tasks V/F/C | msgs | t2t |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 2026-12-07T09-48-48-explore | unknown | unknown | budget | 1.0031 | 10.36 | 4 | 32 | 0.031 | 0/3/1 | 10 | 10 |
| 2026-12-07T10-07-11-explore | unknown | unknown | unknown | unknown | unknown | 4 | 0 | n/a | 0/0/0 | 0 | 0 |
| 2026-12-07T10-07-33-explore | unknown | unknown | done | 0.7675 | 7.36 | 4 | 24 | 0.032 | 2/2/0 | 11 | 11 |
| 2026-12-08T22-00-16-explore | second-codebase | unknown | deadline | 0.3164 | 498.85 | 4 | 0 | n/a | 0/0/4 | 0 | 0 |
| 2026-12-09T06-20-46-explore | second-codebase | unknown | done | 0.7369 | 6.89 | 4 | 33 | 0.022 | 1/3/0 | 16 | 16 |
| 2026-12-09T09-46-10-explore | ttech | vibe-acp | budget | 0.3936 | 2.08 | 1 | 3 | 0.131 | 0/0/1 | 0 | 0 |
| 2026-12-09T10-07-01-explore | second-codebase | vibe-acp | budget | 7.7212 | 4.68 | 4 | 11 | 0.702 | 0/1/3 | 6 | 6 |
| 2026-12-09T10-22-36-explore | second-codebase | vibe-acp | deadline | 4.7221 | 6.01 | 2 | 24 | 0.197 | 0/2/0 | 7 | 7 |
| 2026-12-09T10-29-31-explore | second-codebase | vibe-acp | quiescent | 0.5451 | 5.27 | 2 | 22 | 0.025 | 0/0/2 | 0 | 0 |
| 2026-12-09T10-44-37-explore | second-codebase | vibe-acp | deadline | 0.2943 | 6.02 | 2 | 12 | 0.025 | 0/1/1 | 5 | 5 |
| 2026-12-09T10-51-15-explore | second-codebase | vibe-acp | deadline | 0.5319 | 6.01 | 2 | 23 | 0.023 | 0/0/2 | 4 | 4 |
| 2026-12-09T10-57-39-explore | second-codebase | vibe-acp | quiescent | 0.6523 | 5.38 | 2 | 15 | 0.043 | 0/0/2 | 4 | 4 |
| 2026-12-09T11-03-52-explore | second-codebase | vibe-acp | done | 0.5578 | 4.85 | 2 | 19 | 0.029 | 2/0/0 | 4 | 4 |
| 2026-12-09T11-12-16-explore | unknown | vibe-acp  | unknown | unknown | unknown | 4 | 57 | n/a | 0/0/0 | 9 | 9 |
| 2026-12-09T11-47-30-explore | harness-self | vibe-acp | done | 1.173 | 13.22 | 4 | 43 | 0.027 | 3/1/0 | 19 | 19 |
| 2026-12-09T22-35-31-explore | ttech | pi | done | 0.6687 | 8.86 | 5 | 45 | 0.015 | 4/1/0 | 21 | 21 |
| 2026-12-10T21-02-21-explore | ttech | pi | done | 0.7981 | 9.06 | 5 | 46 | 0.017 | 3/2/0 | 23 | 23 |
| 2026-12-10T23-20-58-explore | ttech | pi | deadline | 0.2308 | 796.6 | 3 | 1 | 0.231 | 0/0/3 | 0 | 0 |
| 2026-12-11T12-38-24-explore | ttech | pi | done | 0.4009 | 7.23 | 3 | 19 | 0.021 | 2/1/0 | 9 | 9 |

## explore verifier (task-level, explore runs with outcome.json)
all explore tasks verified/failed/claimed-or-open 17 17 19 total 53
by backend {'unkn': [3, 8, 5], 'vibe': [5, 5, 11], 'pi': [9, 4, 3]}
runs from 2026-12-09T22 on: [('12-09T22-35', '4', '1', '0'), ('12-10T21-02', '3', '2', '0'), ('12-10T23-20', '0', '0', '3'), ('12-11T12-38', '2', '1', '0')]

## messaging
explore runs 19 with >=2 testers 18 with any tester-tester mail 14 total msgs 148 median msgs per multi-tester run 6.5
swarm runs 18 total msgs 186 with builder-tester mail 18 with tester-tester 4
messages total 338 with re tag 11
reads in explore runs 171 wakes 132

## findings
findings.md Problem rows 535 {'failed': 202, 'verified': 187, 'claimed': 78, 'unknown': 68}
repro Counter({'unknown': 440, 'partly': 81, 'yes': 37, 'no': 1})
metered-api explore runs 4 cost 2.099 findings 111 $/finding 0.019
vibe-subscription explore runs 9 shadow cost 16.591 findings 172

## build-swarm testers findings (build-swarm runs with outcome)
runs 18 findings 106 cost 6.07

## backends Counter({'unknown': 64, 'vibe-acp': 9, 'pi': 9, 'vibe-acp (inferred from acp_tool_call in trace)': 1})
reasons Counter({'done': 65, 'deadline': 8, 'unknown': 5, 'budget': 3, 'quiescent': 2})
no outcome ['2026-12-07T10-07-11-explore', '2026-12-07T20-26-55-build-swarm', '2026-12-07T20-27-13-build-swarm', '2026-12-09T11-12-16-explore', '2026-12-10T21-27-08-build-solo']
suspended [('2026-12-08T22-00-16-explore', '498.85'), ('2026-12-09T23-12-11-harness-H8', '605.71'), ('2026-12-10T23-20-58-explore', '796.6')]
