#!/usr/bin/env python3
"""Headline tables from runs.csv / findings.csv / messages.csv. Prints markdown."""
import builtins
_p=builtins.print
def print(*a,**k): _p(*[str(x).replace('a-'+'lims','second-codebase') for x in a],**k)  # keep the private target name out of published tables
import csv,json,statistics as st,collections,os,glob
O=os.environ.get('REPO','.')+'/docs/evidence/'
R=os.environ.get('REPO','.')+'/runs/'
runs=list(csv.DictReader(open(O+'runs.csv'))); fin=list(csv.DictReader(open(O+'findings.csv')))
def f(x):
    try:return float(x)
    except: return None
for r in runs:
    r['root']='unknown'
    p=R+r['run_dir']+'/outcome.json'
    if os.path.exists(p):
        o=json.load(open(p)); r['root']=os.path.basename(o.get('root','') or '') or 'unknown'
print('## by kind');print('| kind | runs | total cost $ | median cost $ | median min (non-suspended) | suspended |');print('|---|---|---|---|---|---|')
g=collections.defaultdict(list)
for r in runs:
    k=r['kind_mode']; k='harness' if k.startswith('harness') else {'build-solo':'solo','build-swarm':'swarm'}.get(k,k); k='smoke' if k.startswith('smoke') else k
    g[k].append(r)
for k,v in sorted(g.items()):
    c=[f(x['cost_usd']) for x in v if f(x['cost_usd']) is not None]; d=[f(x['duration_min']) for x in v if f(x['duration_min']) is not None and x['suspended_flag']!='yes']
    print(f"| {k} | {len(v)} | {sum(c):.2f} | {st.median(c):.3f} | {st.median(d) if d else 'n/a'} | {sum(x['suspended_flag']=='yes' for x in v)} |" if c else f"| {k} | {len(v)} | n/a | n/a | n/a | 0 |")
print('total cost',round(sum(f(x['cost_usd']) or 0 for x in runs),2),'runs',len(runs))
ex=[r for r in runs if r['kind_mode']=='explore' or (r['kind_mode']=='explore')]
print('\n## explore runs');print('| run | target | backend | reason | cost | min | testers | findings.md Problems | $/finding | expl tasks V/F/C | msgs | t2t |');print('|---|---|---|---|---|---|---|---|---|---|---|---|')
for r in ex:
    nf=int(r['n_rst_findings_md_problems']); c=f(r['cost_usd'])
    print(f"| {r['run_dir']} | {r['root']} | {r['backend'][:9]} | {r['reason']} | {r['cost_usd']} | {r['duration_min']} | {r['n_testers']} | {nf} | {round(c/nf,3) if c and nf else 'n/a'} | {r['explore_tasks_verified']}/{r['explore_tasks_failed']}/{r['explore_tasks_claimed_or_open']} | {r['n_messages']} | {r['n_tester_to_tester_messages']} |")

print('\n## explore verifier (task-level, explore runs with outcome.json)')
V=F=C=0;byb=collections.defaultdict(lambda:[0,0,0])
for r in ex:
    v,f_,c=int(r['explore_tasks_verified']),int(r['explore_tasks_failed']),int(r['explore_tasks_claimed_or_open']); V+=v;F+=f_;C+=c
    b=r['backend'][:4]; byb[b][0]+=v;byb[b][1]+=f_;byb[b][2]+=c
print('all explore tasks verified/failed/claimed-or-open',V,F,C,'total',V+F+C)
print('by backend',dict(byb))
# since 2026-12-09 12:00 (after E1 verifier fixes 13:28 on 12-09) 
late=[r for r in ex if r['run_dir']>='2026-12-09T22']
print('runs from 2026-12-09T22 on:',[ (r['run_dir'][5:16],r['explore_tasks_verified'],r['explore_tasks_failed'],r['explore_tasks_claimed_or_open']) for r in late])
print('\n## messaging')
exm=[r for r in ex]
multi=[r for r in ex if int(r['n_testers'])>=2]
print('explore runs',len(ex),'with >=2 testers',len(multi),'with any tester-tester mail',sum(int(r['n_tester_to_tester_messages'])>0 for r in multi),'total msgs',sum(int(r['n_messages']) for r in ex),'median msgs per multi-tester run',st.median(int(r['n_messages']) for r in multi))
sw=[r for r in runs if r['kind_mode']=='swarm']
print('swarm runs',len(sw),'total msgs',sum(int(r['n_messages']) for r in sw),'with builder-tester mail',sum(int(r['n_builder_tester_messages'])>0 for r in sw),'with tester-tester',sum(int(r['n_tester_to_tester_messages'])>0 for r in sw))
msgs=list(csv.DictReader(open(O+'messages.csv')))
print('messages total',len(msgs),'with re tag',sum(1 for m in msgs if m['re']))
print('reads in explore runs',sum(int(r['n_reads']) for r in ex),'wakes',sum(int(r['n_wakes']) for r in ex))
print('\n## findings')
ft=collections.Counter((x['verifier_outcome_for_task']) for x in fin if x['finding_id'].startswith('F'))
print('findings.md Problem rows',sum(ft.values()),dict(ft))
print('repro',collections.Counter(x['reproduced_by_human_or_claude'] for x in fin))
met=[r for r in ex if r['billing']=='metered-api']
c=sum(f(r['cost_usd']) for r in met); n=sum(int(r['n_rst_findings_md_problems']) for r in met)
print('metered-api explore runs',len(met),'cost',round(c,3),'findings',n,'$/finding',round(c/n,3))
sub=[r for r in ex if r['billing']=='vibe-subscription']
c=sum(f(r['cost_usd']) for r in sub); n=sum(int(r['n_rst_findings_md_problems']) for r in sub)
print('vibe-subscription explore runs',len(sub),'shadow cost',round(c,3),'findings',n)
print('\n## build-swarm testers findings (build-swarm runs with outcome)')
bs=[r for r in runs if r['kind_mode']=='swarm']
print('runs',len(bs),'findings',sum(int(r['n_rst_findings_md_problems']) for r in bs),'cost',round(sum(f(r['cost_usd']) or 0 for r in bs),2))
print('\n## backends',collections.Counter(r['backend'] for r in runs))
print('reasons',collections.Counter(r['reason'] for r in runs))
print('no outcome',[r['run_dir'] for r in runs if 'no outcome' in r['source_note']])
print('suspended',[(r['run_dir'],r['duration_min']) for r in runs if r['suspended_flag']=='yes'])
