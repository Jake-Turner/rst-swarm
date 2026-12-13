/**
 * Command Center & Visual Review Queue (design P8: the swarm gathers evidence, a person judges).
 * Zero-dependency Node server: `node src/swarms/ui.ts [port]` (default 4710).
 *
 *  GET  /                          single-screen UI: Review Queue + Mission Control
 *  GET  /api/state                 runs, the review queue (core/review-queue.ts), decisions, trace tail
 *  GET  /evidence/<runId>/<agent>/<file>   safe static serving from runs/<runId>/evidence/<agent>/<file>
 *  POST /api/image-feedback        append {ts, runId, spec, agent, file, note} to runs/image-feedback.jsonl
 *  POST /api/decision              append {ts, runId, spec, sha, worktree, title, verdict, note, imageNotes}
 *
 * The queue logic is pure core; this file only reads runs/ and writes the two append-only files.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
	buildReviewQueue,
	compileRejectionNote,
	type Decision,
	type EvidenceImage,
	type ReviewItem,
	type RunSpecSummary,
	type RunSummary,
	runCreatedAt,
} from "../core/review-queue.ts";

const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif", ".svg"]);
const BODY_LIMIT = 1_000_000;
const NOTE_LIMIT = 4000;
const FEED_LIMIT = 80;
const FEED_KEYS = ["kind", "t", "from", "to", "text", "agent", "tool", "id", "status", "verdict", "reason"];

/** A run as Mission Control lists it: outcome.json facts on top of RunSummary. */
interface UiRun extends RunSummary {
	costUsd: number;
	durationMs: number;
	reason: string;
}

interface UiRunRow {
	runId: string;
	createdAt: string;
	mode?: string;
	costUsd: number;
	durationMs: number;
	reason: string;
	specs: { spec: string; status: string; images: number }[];
}

interface State {
	runs: UiRunRow[];
	queue: ReviewItem[];
	decisions: Decision[];
	trace: { runId: string | null; events: Record<string, unknown>[] };
}

function readJsonl<T>(path: string): T[] {
	let text: string;
	try {
		text = readFileSync(path, "utf8");
	} catch {
		return [];
	}
	const rows: T[] = [];
	for (const line of text.split("\n")) {
		if (!line.trim()) continue;
		try {
			rows.push(JSON.parse(line) as T);
		} catch {
			// torn tail: a writer died mid-line
		}
	}
	return rows;
}

function imagesOf(runsDir: string, runId: string): EvidenceImage[] {
	const base = join(runsDir, runId, "evidence");
	if (!existsSync(base)) return [];
	const images: EvidenceImage[] = [];
	try {
		for (const agent of readdirSync(base).sort()) {
			const dir = join(base, agent);
			if (!statSync(dir).isDirectory()) continue;
			for (const file of readdirSync(dir).sort()) {
				if (IMAGE_EXT.has(extname(file).toLowerCase())) images.push({ agent, file });
			}
		}
	} catch {
		return images;
	}
	return images;
}

function outcomeOf(runsDir: string, runId: string): Record<string, unknown> {
	try {
		return JSON.parse(readFileSync(join(runsDir, runId, "outcome.json"), "utf8")) as Record<string, unknown>;
	} catch {
		return {};
	}
}

/** Every runs/<id>/ directory that has an outcome.json, newest first (names start with a timestamp). */
function listRuns(runsDir: string): UiRun[] {
	if (!existsSync(runsDir)) return [];
	const runs: UiRun[] = [];
	for (const runId of readdirSync(runsDir).sort()) {
		if (runId.startsWith(".") || !existsSync(join(runsDir, runId, "outcome.json"))) continue;
		const outcome = outcomeOf(runsDir, runId);
		const images = imagesOf(runsDir, runId);
		const summary = Array.isArray(outcome.summary) ? (outcome.summary as Record<string, unknown>[]) : [];
		const specs: RunSpecSummary[] = summary.map((s) => {
			const build = (s.build ?? {}) as Record<string, unknown>;
			const drift = (s.drift ?? {}) as Record<string, unknown>;
			const spec = String(s.spec ?? "?");
			return {
				spec,
				title: typeof s.title === "string" ? s.title : spec,
				status: typeof build.status === "string" ? build.status : "unknown",
				sha: typeof drift.verifiedSha === "string" ? drift.verifiedSha : undefined,
				worktree: typeof s.worktree === "string" ? s.worktree : undefined,
				images: images,
			};
		});
		let mtime = new Date(0).toISOString();
		try {
			mtime = statSync(join(runsDir, runId)).mtime.toISOString();
		} catch {
			// keep the epoch fallback
		}
		runs.push({
			runId,
			createdAt: runCreatedAt(runId, mtime),
			mode: typeof outcome.mode === "string" ? outcome.mode : undefined,
			specs,
			costUsd: typeof outcome.costUsd === "number" ? outcome.costUsd : 0,
			durationMs: typeof outcome.durationMs === "number" ? outcome.durationMs : 0,
			reason: typeof outcome.reason === "string" ? outcome.reason : "unknown",
		});
	}
	return runs.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/** The newest run's trace tail, trimmed to the keys Mission Control shows. */
function traceTail(runsDir: string, runs: UiRun[]): State["trace"] {
	const runId = runs[0]?.runId ?? null;
	if (!runId) return { runId: null, events: [] };
	const lines = readJsonl<Record<string, unknown>>(join(runsDir, runId, "trace.jsonl"));
	const events = lines.slice(-FEED_LIMIT).map((raw) => {
		const slim: Record<string, unknown> = {};
		for (const key of FEED_KEYS) {
			const value = raw[key];
			if (value === undefined) continue;
			slim[key] = typeof value === "string" && value.length > 240 ? `${value.slice(0, 240)}…` : value;
		}
		return slim;
	});
	return { runId, events };
}

export function readState(runsDir: string): State {
	const runs = listRuns(runsDir);
	const decisions = readJsonl<Decision>(join(runsDir, "decisions.jsonl"));
	const queue = buildReviewQueue(runs, decisions);
	return {
		runs: runs.map((r) => ({
			runId: r.runId,
			createdAt: r.createdAt,
			mode: r.mode,
			costUsd: r.costUsd,
			durationMs: r.durationMs,
			reason: r.reason,
			specs: r.specs.map((s) => ({ spec: s.spec, status: s.status ?? "unknown", images: s.images?.length ?? 0 })),
		})),
		queue,
		decisions,
		trace: traceTail(runsDir, runs),
	};
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
	res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
	res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<string> {
	let body = "";
	for await (const chunk of req) {
		body += chunk;
		if (body.length > BODY_LIMIT) throw new Error("body too large");
	}
	return body;
}

/** Every path segment is plain: no traversal, no hidden files, no absolute or empty segments. */
function safeSegment(segment: string): boolean {
	return segment !== "" && segment !== "." && segment !== ".." && !segment.startsWith(".") && !/[\\/]/.test(segment);
}

interface ImageFeedback {
	ts: string;
	runId: string;
	spec: string;
	agent: string;
	file: string;
	note: string;
}

function appendRow(path: string, row: unknown): void {
	mkdirSync(dirname(path), { recursive: true });
	appendFileSync(path, `${JSON.stringify(row)}\n`);
}

const str = (value: unknown): string => (typeof value === "string" ? value : "");

async function handlePost(runsDir: string, pathname: string, req: IncomingMessage, res: ServerResponse) {
	const row = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
	const runId = str(row.runId);
	if (!runId || !safeSegment(runId)) return sendJson(res, 400, { error: "runId required" });
	const spec = str(row.spec);
	if (pathname === "/api/image-feedback") {
		const agent = str(row.agent);
		const file = str(row.file);
		if (!safeSegment(agent) || !safeSegment(file)) return sendJson(res, 400, { error: "agent and file required" });
		const feedback: ImageFeedback = {
			ts: new Date().toISOString(),
			runId,
			spec,
			agent,
			file,
			note: str(row.note).slice(0, NOTE_LIMIT),
		};
		appendRow(join(runsDir, "image-feedback.jsonl"), feedback);
		return sendJson(res, 200, { ok: true, feedback });
	}
	const verdict = str(row.verdict);
	if (verdict !== "accepted" && verdict !== "rejected") return sendJson(res, 400, { error: "verdict required" });
	const imageNotes: Record<string, string> = {};
	for (const [file, note] of Object.entries((row.imageNotes ?? {}) as Record<string, unknown>))
		imageNotes[file] = str(note).slice(0, NOTE_LIMIT);
	const note =
		verdict === "rejected"
			? compileRejectionNote(str(row.note), imageNotes)
			: str(row.note).trim().slice(0, NOTE_LIMIT);
	const decision: Decision & Record<string, unknown> = {
		ts: new Date().toISOString(),
		runId,
		spec,
		sha: str(row.sha),
		worktree: str(row.worktree),
		title: str(row.title),
		verdict,
		note,
		imageNotes,
	};
	appendRow(join(runsDir, "decisions.jsonl"), decision);
	return sendJson(res, 200, { ok: true, decision });
}

/** Serve runs/<runId>/evidence/<agent>/<file>, refusing anything that resolves outside runs/. */
function serveEvidence(runsDir: string, segments: string[], res: ServerResponse): void {
	if (segments.length !== 4 || !segments.every(safeSegment)) return sendJson(res, 404, { error: "not found" });
	const [, runId, agent, file] = segments as [string, string, string, string];
	const root = resolve(runsDir);
	const path = resolve(root, runId, "evidence", agent, file);
	if (!path.startsWith(root + sep)) return sendJson(res, 403, { error: "forbidden" });
	let body: Buffer;
	try {
		body = readFileSync(path);
	} catch {
		return sendJson(res, 404, { error: "not found" });
	}
	const ext = extname(file).toLowerCase();
	const type =
		ext === ".svg" ? "image/svg+xml" : ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : `image/${ext.slice(1)}`;
	res.writeHead(200, { "content-type": type, "content-length": body.length, "cache-control": "no-store" });
	res.end(body);
}

export async function handle(runsDir: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
	const url = new URL(req.url ?? "/", "http://127.0.0.1");
	const segments = url.pathname
		.split("/")
		.filter(Boolean)
		.map((s) => decodeURIComponent(s));
	if (req.method === "GET" && url.pathname === "/") {
		res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
		return void res.end(PAGE);
	}
	if (req.method === "GET" && url.pathname === "/api/state") return sendJson(res, 200, readState(runsDir));
	if (req.method === "GET" && segments[0] === "evidence") return serveEvidence(runsDir, segments, res);
	if (req.method === "POST" && (url.pathname === "/api/image-feedback" || url.pathname === "/api/decision")) {
		try {
			return await handlePost(runsDir, url.pathname, req, res);
		} catch (e) {
			return sendJson(res, 400, { error: (e as Error).message });
		}
	}
	sendJson(res, 404, { error: "not found" });
}

/** Start the server on loopback; port 0 picks a free port (used by tests). */
export async function startUi(runsDir: string, port = 4710) {
	const server = createServer((req, res) => void handle(runsDir, req, res));
	await new Promise<void>((ok) => server.listen(port, "127.0.0.1", ok));
	const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
	return { url, server };
}

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Command Center</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{--bg:#0e1116;--panel:#161b23;--panel2:#1d242e;--line:#2a3340;--fg:#e6edf3;--dim:#8b96a5;--ok:#3fb950;--bad:#f85149;--acc:#58a6ff}
*{box-sizing:border-box}
html,body{height:100%;margin:0;overflow:hidden}
body{background:var(--bg);color:var(--fg);font:13px/1.45 ui-sans-serif,system-ui,sans-serif}
button{font:inherit;color:inherit;background:var(--panel2);border:1px solid var(--line);border-radius:6px;padding:4px 10px;cursor:pointer}
button.on{border-color:var(--acc);color:var(--acc)}
button.ok{border-color:var(--ok);color:var(--ok)}
button.bad{border-color:var(--bad);color:var(--bad)}
#app{height:100%;display:grid;grid-template-rows:auto 1fr}
header{display:flex;align-items:center;gap:14px;padding:8px 14px;border-bottom:1px solid var(--line);background:var(--panel)}
header h1{font-size:14px;margin:0;letter-spacing:.3px}
header .grow{flex:1}
#msg{color:var(--dim)}
main{min-height:0;overflow:hidden;display:grid}
main[data-tab=review]{grid-template-columns:280px 1fr 340px}
main[data-tab=mission]{grid-template-columns:1fr 1.4fr 1fr}
.pane{min-height:0;overflow:auto;border-right:1px solid var(--line)}
.pane:last-child{border-right:0}
.panehd{position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:6px;padding:8px;background:var(--panel);border-bottom:1px solid var(--line)}
.panehd .grow{flex:1}
#rail .item{padding:8px 10px;border-bottom:1px solid var(--line);cursor:pointer}
#rail .item.sel{background:var(--panel2);box-shadow:inset 3px 0 0 var(--acc)}
#rail .t{font-weight:600}
#rail .m{color:var(--dim);font-size:11px;display:flex;gap:6px;flex-wrap:wrap}
.badge{border:1px solid var(--line);border-radius:10px;padding:0 6px;font-size:10px;color:var(--dim)}
.badge.ok{color:var(--ok);border-color:var(--ok)}
.badge.bad{color:var(--bad);border-color:var(--bad)}
#stage{display:grid;grid-template-rows:auto 1fr auto;min-height:0;overflow:hidden;border-right:1px solid var(--line)}
#stagebar{display:flex;gap:8px;align-items:center;padding:6px 10px;border-bottom:1px solid var(--line);color:var(--dim)}
#stagebar .grow{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#viewport{min-height:0;overflow:hidden;display:flex;align-items:center;justify-content:center;background:#080a0d;padding:8px}
#viewport.zoom{overflow:auto;display:block}
#viewport img{max-width:100%;max-height:100%;object-fit:contain}
#viewport.zoom img{max-width:none;max-height:none;width:auto;height:auto}
#film{display:flex;gap:6px;overflow-x:auto;padding:6px 8px;border-top:1px solid var(--line);background:var(--panel)}
#film img{height:48px;width:auto;border:1px solid var(--line);border-radius:4px;cursor:pointer}
#film img.sel{border-color:var(--acc)}
#empty{color:var(--dim);align-self:center}
#insp{display:flex;flex-direction:column;gap:10px;padding:10px;min-height:0;overflow:auto}
#insp h2{font-size:13px;margin:0}
#insp .meta{color:var(--dim);font-size:11px;word-break:break-all}
label{display:block;color:var(--dim);font-size:11px;margin-bottom:3px}
textarea{width:100%;min-height:64px;resize:vertical;background:var(--panel2);color:var(--fg);border:1px solid var(--line);border-radius:6px;padding:6px;font:12px/1.4 ui-monospace,monospace}
.row{display:flex;gap:6px}
.row .grow{flex:1}
#hint{color:var(--dim);font-size:11px;margin-top:auto}
#mission .row{padding:6px 10px;border-bottom:1px solid var(--line);font-size:12px}
#mission .dim{color:var(--dim)}
#feed .ev{padding:3px 10px;border-bottom:1px solid #202833;font:11px/1.4 ui-monospace,monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#feed .k{color:var(--acc)}
</style></head>
<body><div id="app">
<header><h1>Command Center</h1>
<button id="tab-review" class="on">Review Queue</button><button id="tab-mission">Mission Control</button>
<span class="grow"></span><span id="msg"></span></header>
<main id="main" data-tab="review">
<section id="queue" class="pane">
<div class="panehd"><button data-pill="visual" class="on">Visual</button><button data-pill="all">All</button><button data-pill="backend">Backend</button><span class="grow"></span><span id="qcount" class="dim"></span></div>
<div id="rail"></div>
</section>
<section id="stage">
<div id="stagebar"><span id="fname"></span><span class="grow"></span><button id="zoomb" class="on">Fit</button></div>
<div id="viewport"><div id="empty">No image for this item</div></div>
<div id="film"></div>
</section>
<section id="insp">
<h2 id="ititle"></h2><div class="meta" id="imeta"></div>
<div><label id="ilabel">Note for this image</label><textarea id="inote"></textarea></div>
<div class="row"><button id="send">Save image feedback</button></div>
<div><label>Overall note to the swarm</label><textarea id="onote"></textarea></div>
<div class="row"><button id="accept" class="ok grow">Accept (A)</button><button id="reject" class="bad grow">Reject (R)</button></div>
<div id="hint">↑/↓ queue · ←/→ image · Z zoom · A accept · R reject</div>
</section>
<section id="mission-runs" class="pane"><div class="panehd"><span>Recent runs</span></div><div id="runs"></div></section>
<section id="mission-feed" class="pane"><div class="panehd"><span id="feedhd">Live trace</span></div><div id="feed"></div></section>
<section id="mission-decisions" class="pane"><div class="panehd"><span>Decisions</span></div><div id="decisions"></div></section>
</main></div>
<script>
var state={queue:[],runs:[],decisions:[],trace:{events:[]}};
var tab="review",pill="visual",sel=0,img=0,zoom="fit";
var drafts={};
function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]})}
function draftsOf(it){if(!drafts[it.id])drafts[it.id]={overall:"",images:{}};return drafts[it.id]}
function filtered(){return state.queue.filter(function(it){return pill==="all"||(pill==="visual"?it.images.length>0:it.images.length===0)})}
function current(){return filtered()[sel]}
function msg(t){document.getElementById("msg").textContent=t}
function refresh(){return fetch("/api/state").then(function(r){return r.json()}).then(function(s){state=s;render()}).catch(function(e){msg("offline: "+e.message)})}
function render(){renderTabs();renderRail();renderStage();renderInspector();renderMission()}
function renderTabs(){document.getElementById("main").dataset.tab=tab;
document.getElementById("tab-review").className=tab==="review"?"on":"";
document.getElementById("tab-mission").className=tab==="mission"?"on":""}
function renderRail(){var list=filtered();if(sel>=list.length)sel=Math.max(0,list.length-1);
document.getElementById("qcount").textContent=list.length+" items";
var rail=document.getElementById("rail");rail.innerHTML="";
list.forEach(function(it,i){
var d=document.createElement("div");d.className="item"+(i===sel?" sel":"");
var badge=it.state==="pending"?"pending":it.state;
d.innerHTML='<div class="t">'+esc(it.title)+'</div><div class="m"><span>'+esc(it.spec)+'</span>'+
'<span class="badge'+(it.state==="accepted"?" ok":it.state==="rejected"?" bad":"")+'">'+badge+'</span>'+
'<span class="badge">'+it.images.length+' img</span><span>'+esc(it.runId.slice(0,19))+'</span></div>';
d.onclick=function(){sel=i;img=0;render()};rail.appendChild(d)})}
function srcOf(it,im){var x=it.images[im];return x?"/evidence/"+encodeURIComponent(it.runId)+"/"+encodeURIComponent(x.agent)+"/"+encodeURIComponent(x.file):""}
function renderStage(){var it=current(),vp=document.getElementById("viewport"),film=document.getElementById("film");
vp.className=zoom==="fit"?"":"zoom";document.getElementById("zoomb").className=zoom==="fit"?"on":"";
document.getElementById("zoomb").textContent=zoom==="fit"?"Fit":"100%";
if(!it||!it.images.length){vp.innerHTML='<div id="empty">No image for this item</div>';film.innerHTML="";document.getElementById("fname").textContent="";return}
if(img>=it.images.length)img=0;
var im=it.images[img];document.getElementById("fname").textContent=im.agent+"/"+im.file;
vp.innerHTML='<img alt="'+esc(im.file)+'" src="'+srcOf(it,img)+'">';film.innerHTML="";
it.images.forEach(function(x,j){var t=document.createElement("img");t.src=srcOf(it,j);t.alt=x.file;if(j===img)t.className="sel";
t.onclick=function(){img=j;renderStage();renderInspector()};film.appendChild(t)})}
function renderInspector(){var it=current();
document.getElementById("ititle").textContent=it?it.title:"Nothing to review";
document.getElementById("imeta").textContent=it?[it.runId,it.spec,it.sha||"",it.mode||"",it.state].filter(Boolean).join(" · "):"";
var d=it?draftsOf(it):{overall:"",images:{}};
document.getElementById("inote").value=it&&it.images[img]?(d.images[it.images[img].file]||""):"";
document.getElementById("inote").disabled=!it||!it.images.length;
document.getElementById("ilabel").textContent=it&&it.images[img]?"Note for "+it.images[img].file:"Note for this image";
document.getElementById("onote").value=d.overall;
document.getElementById("send").disabled=!it||!it.images.length}
function renderMission(){var runs=document.getElementById("runs");runs.innerHTML=state.runs.map(function(r){
return '<div class="row"><div>'+esc(r.runId)+'</div><div class="dim">'+esc((r.mode||"?")+" · "+esc(r.reason)+" · $"+(r.costUsd||0).toFixed(3)+" · "+Math.round((r.durationMs||0)/1000)+"s · "+r.specs.length+" specs")+'</div></div>'}).join("")||'<div class="row dim">No runs yet</div>';
document.getElementById("decisions").innerHTML=state.decisions.slice(-40).reverse().map(function(d){
return '<div class="row"><div>'+esc(d.runId)+" : "+esc(d.spec||"(all)")+' <span class="badge '+(d.verdict==="accepted"?"ok":"bad")+'">'+esc(d.verdict)+'</span></div><div class="dim">'+esc(d.note||"")+'</div></div>'}).join("")||'<div class="row dim">No decisions yet</div>';
document.getElementById("feedhd").textContent="Live trace · "+esc(state.trace.runId||"no run");
document.getElementById("feed").innerHTML=state.trace.events.slice().reverse().map(function(e){
var parts=[];Object.keys(e).forEach(function(k){if(k!=="kind"&&k!=="t")parts.push(k+"="+e[k])});
return '<div class="ev"><span class="k">'+esc(e.kind)+'</span> '+esc(parts.join(" "))+'</div>'}).join("")||'<div class="ev">No trace events</div>'}
function post(path,body){return fetch(path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}).then(function(r){return r.json().then(function(j){if(!r.ok)throw new Error(j.error||r.status);return j})})}
function decide(verdict){var it=current();if(!it)return;var d=draftsOf(it);
post("/api/decision",{runId:it.runId,spec:it.spec,sha:it.sha,worktree:it.worktree,title:it.title,verdict:verdict,note:d.overall,imageNotes:d.images})
.then(function(){msg(verdict+" "+it.spec);delete drafts[it.id];return refresh()}).catch(function(e){msg("error: "+e.message)})}
function sendFeedback(){var it=current();if(!it||!it.images[img])return;var im=it.images[img];
post("/api/image-feedback",{runId:it.runId,spec:it.spec,agent:im.agent,file:im.file,note:draftsOf(it).images[im.file]||""})
.then(function(){msg("feedback saved for "+im.file)}).catch(function(e){msg("error: "+e.message)})}
function move(d){var n=filtered().length;if(!n)return;sel=(sel+d+n)%n;img=0;render()}
document.getElementById("inote").oninput=function(e){var it=current();if(it&&it.images[img])draftsOf(it).images[it.images[img].file]=e.target.value};
document.getElementById("onote").oninput=function(e){var it=current();if(it)draftsOf(it).overall=e.target.value};
document.getElementById("send").onclick=sendFeedback;
document.getElementById("accept").onclick=function(){decide("accepted")};
document.getElementById("reject").onclick=function(){decide("rejected")};
document.getElementById("zoomb").onclick=function(){zoom=zoom==="fit"?"100":"fit";renderStage()};
document.querySelectorAll("[data-pill]").forEach(function(b){b.onclick=function(){pill=b.dataset.pill;sel=0;img=0;
document.querySelectorAll("[data-pill]").forEach(function(x){x.className=x.dataset.pill===pill?"on":""});render()}});
document.getElementById("tab-review").onclick=function(){tab="review";render()};
document.getElementById("tab-mission").onclick=function(){tab="mission";render()};
document.addEventListener("keydown",function(e){
if(/input|textarea/i.test(e.target.tagName))return;
if(e.key==="ArrowUp"){move(-1);e.preventDefault()}
else if(e.key==="ArrowDown"){move(1);e.preventDefault()}
else if(e.key==="ArrowLeft"||e.key==="ArrowRight"){var it=current();if(!it||!it.images.length)return;
img=(img+(e.key==="ArrowLeft"?-1:1)+it.images.length)%it.images.length;renderStage();renderInspector();e.preventDefault()}
else if(e.key==="z"||e.key==="Z"){zoom=zoom==="fit"?"100":"fit";renderStage()}
else if(e.key==="a"||e.key==="A"){decide("accepted")}
else if(e.key==="r"||e.key==="R"){decide("rejected")}});
refresh();
setInterval(function(){var a=document.activeElement;
if(a&&/input|textarea/i.test(a.tagName))return;refresh()},4000);
</script></body></html>`;

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
	const port = Number(process.argv[2] ?? 4710) || 4710;
	const runsDir = resolve(process.env.RUNS_DIR ?? "runs");
	if (!existsSync(runsDir))
		console.log(`(no runs at ${runsDir}; set RUNS_DIR to point at an existing runs/ directory)`);
	startUi(runsDir, port).then(({ url }) => console.log(`Command Center on ${url} (runs: ${runsDir})`));
}
