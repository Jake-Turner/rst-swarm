#!/usr/bin/env python3
"""Builds runs.csv, messages.csv, findings.csv (skeleton) from runs/*. Read-only on runs/."""
import json,glob,os,re,csv,collections
import os; R=os.environ.get('REPO','.'); OUT=R+'/docs/evidence'
def jl(p):
    out=[]
    for l in open(p,errors='replace'):
        try: out.append(json.loads(l))
        except Exception: pass
    return out
def role(a):
    a=a or ''
    return 'tester' if a.startswith('tester') else 'builder' if a.startswith('builder') else 'other'
dirs=sorted(d for d in glob.glob(R+'/runs/*/') if os.path.exists(d+'trace.jsonl') or os.path.exists(d+'outcome.json'))
runs=[];msgs=[];finds=[]
for d in dirs:
    name=os.path.basename(d.rstrip('/'))
    tr=jl(d+'trace.jsonl') if os.path.exists(d+'trace.jsonl') else None
    oc=json.load(open(d+'outcome.json')) if os.path.exists(d+'outcome.json') else None
    kinds=collections.Counter(e.get('kind') for e in tr) if tr else collections.Counter()
    end=[e for e in (tr or []) if e.get('kind')=='swarm_end']
    start=[e for e in (tr or []) if e.get('kind')=='swarm_start']
    src=oc if oc else (end[-1] if end else {})
    notes=[]
    if not oc: notes.append('no outcome.json')
    if tr is None: notes.append('no trace.jsonl')
    m=re.match(r'(\d{4}-\d\d-\d\d)T[\d-]+-(.*)',name)
    date=m.group(1) if m else 'unknown'
    kind=(oc or {}).get('mode') or 'unknown'
    kn=m.group(2) if m else name
    if kind=='unknown':
        kind=kn; notes.append('kind taken from dir name (no mode field)')
    be=(oc or {}).get('backend')
    if not be:
        be='vibe-acp (inferred from acp_tool_call in trace)' if kinds.get('acp_tool_call') else 'unknown'
    reason=src.get('reason','unknown'); cost=src.get('costUsd'); dur=src.get('durationMs')
    dmin=round(dur/60000,2) if dur is not None else 'unknown'
    susp=('yes' if (dur is not None and dur/60000>120 and reason=='deadline') else 'no') if dur is not None else 'unknown'
    agents=list(src.get('perAgent',{}).keys()) or (start[0].get('agents') if start else [])
    if not agents and tr:
        agents=sorted({e.get('agent') for e in tr if e.get('agent')})
    nt=sum(role(a)=='tester' for a in agents); nb=sum(role(a)=='builder' for a in agents)
    tt=tb=0
    for e in tr or []:
        if e.get('kind')=='message':
            f,t=role(e.get('from')),role(e.get('to'))
            if f=='tester' and t=='tester': tt+=1
            elif {f,t}=={'tester','builder'}: tb+=1
            msgs.append([name,e.get('t'),e.get('from'),e.get('to'),e.get('re',''),(e.get('text') or '').replace('\n',' ')[:200]])
    tot=ver=fail=cl=0; ex=collections.Counter(); bu=collections.Counter(); sumlist=None
    if oc and isinstance(oc.get('summary'),list):
        sumlist=oc['summary']; tot=len(sumlist)
        for s in sumlist:
            if 'build' in s: bu[s['build'].get('status')]+=1
            if 'explore' in s: ex[s['explore'].get('status')]+=1
            p=(s.get('build') or s.get('explore') or {}).get('status')
            if p=='verified': ver+=1
            elif p=='failed': fail+=1
            else: cl+=1
        tv=(tot,ver,fail,cl)
    elif oc and 'status' in oc and 'task' in oc:
        tot=1; st=oc['status']; ver=int(st=='verified'); fail=int(st=='failed'); cl=int(st not in('verified','failed')); tv=(tot,ver,fail,cl); notes.append('harness-style outcome (task/status), status='+str(st))
    else:
        tv=('unknown',)*4
        if oc: notes.append('outcome has no per-task summary')
    # findings from rst
    rst=[]; nf=0; ni=0
    for fp in sorted(glob.glob(d+'rst/*/findings.md')):
        tester=fp.split('/')[-2]; txt=open(fp,errors='replace').read()
        items=[x for x in re.split(r'\n(?=- \[)',txt) if x.startswith('- [')]
        probs=[x for x in items if re.match(r'- \[[^\]]*\]\s+Problem:',x)]
        nf+=len(probs)
        # map tester -> task id -> status
        tid=[e.get('id') for e in (tr or []) if e.get('kind')=='claim' and e.get('by')==tester]
        st='unknown'; tkid=tid[0] if tid else 'unknown'
        titles={e.get('id'):e.get('title','') for e in (tr or []) if e.get('kind')=='task_created'}
        if sumlist and tid:
            tt_=re.sub(r'^Explore: ','',titles.get(tkid,''))
            for s in sumlist:
                if s['spec']==tkid or 'X-'+s['spec']==tkid or tkid.endswith(s['spec']) or (tt_ and s.get('title')==tt_):
                    st=(s.get('explore') or {}).get('status','unknown'); break
        for x in probs:
            ts=re.match(r'- \[([^\]]*)\]',x).group(1)
            body=re.sub(r'^- \[[^\]]*\]\s+Problem:\s*','',x).strip()
            first=re.split(r'\n\s+(Example|Oracle|Cost):',body)[0].replace('\n',' ')
            finds.append([name,tester,tkid,first[:300],os.path.relpath(fp,R),st,ts])
    for fp in glob.glob(d+'rst/*/issues.md'):
        ni+=len([1 for l in open(fp,errors='replace') if l.startswith('- [')])
    nrep=kinds.get('report',0)
    bill=(oc or {}).get('billing') or 'unknown'
    runs.append([name,date,kind,be,reason,round(cost,4) if cost is not None else 'unknown',dmin,susp,
      len(agents),nt,nb,*tv,len([m for m in msgs if m[0]==name]),tt,tb,kinds.get('read',0),kinds.get('wake',0),nrep,kinds.get('tool',0),
      ex.get('verified',0),ex.get('failed',0),ex.get('claimed',0)+ex.get('open',0),sum(ex.values()),nf,ni,kinds.get('acp_tool_call',0),
      bill,'outcome.json+trace.jsonl' if oc and tr else 'outcome.json only' if oc else 'trace.jsonl only (swarm_end used)' if end else 'trace.jsonl only; no swarm_end'+('; '+'; '.join(n for n in notes if 'no ' not in n) if False else '')+(' ' if notes else '')+'; '.join(notes)])
H=['run_dir','date','kind_mode','backend','reason','cost_usd','duration_min','suspended_flag','n_agents','n_testers','n_builders','tasks_total','tasks_verified','tasks_failed','tasks_claimed_unverified','n_messages','n_tester_to_tester_messages','n_builder_tester_messages','n_reads','n_wakes','n_reports','n_tool_calls','explore_tasks_verified','explore_tasks_failed','explore_tasks_claimed_or_open','explore_tasks_total','n_rst_findings_md_problems','n_rst_issues_md_entries','n_acp_tool_call_events','billing','source_note']
def w(fn,h,rows):
    with open(OUT+'/'+fn,'w',newline='') as f:
        c=csv.writer(f); c.writerow(h); c.writerows(rows)
w('runs.csv',H,runs)
w('messages.csv',['run_dir','t','from','to','re','text_first200'],msgs)
json.dump(finds,open(OUT+'/scripts/_findings_raw.json','w'))
print(len(runs),len(msgs),len(finds))
