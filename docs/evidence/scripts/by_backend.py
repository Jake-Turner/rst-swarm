"""Spend and mail by backend, from runs.csv. Vibe runs are priced as a shadow cost (subscription), not metered API spend."""
import csv, collections
rows = list(csv.DictReader(open('docs/evidence/runs.csv')))
num = lambda x: float(x) if x.replace('.', '', 1).isdigit() else 0.0
cnt = lambda x: int(x) if x.isdigit() else 0
g = collections.defaultdict(lambda: [0, 0.0, 0, 0])
for r in rows:
    b = r['backend']
    k = 'vibe (shadow-priced)' if b.startswith('vibe') else ('pi (metered)' if b == 'pi' else 'not recorded (pi, INFERRED: vibe first appears 2026-12-09T09-46; later unlabelled runs are harness-task or default-pi)')
    a = g[k]; a[0] += 1; a[1] += num(r['cost_usd']); a[2] += cnt(r['n_messages'])
print('| backend | runs | cost $ | messages |\n|---|---|---|---|')
for k, a in g.items(): print(f'| {k} | {a[0]} | {a[1]:.2f} | {a[2]} |')
print(f'| total | {sum(a[0] for a in g.values())} | {sum(a[1] for a in g.values()):.2f} | {sum(a[2] for a in g.values())} |')
