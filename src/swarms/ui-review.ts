/**
 * The Cockpit's Review tab (docs/design.md §3, P8): every pending lane with its reason, size and age,
 * an accept-lane button, per-item accept/reject with a note, and one integrate button that reports
 * what landing did. The routing decisions live in ui.ts; this file is the panel's own surface, so the
 * tab's code is not another thousand lines of ui.ts.
 *
 * The routes call the same core functions the MCP tools call, never a copy of them:
 * - GET /api/review lands buildReviewLanes over core/review-queue.ts's queue;
 * - POST /api/review/decide is core/review-decisions.ts's plan, appended by the same
 *   appendDecisions the tools use;
 * - POST /api/review/integrate is the port call the integrate_accepted tool makes, recorded as the
 *   same integration_landed trace event.
 *
 * Accepting never ships: a decision is a ledger row, and only integrate touches a repo.
 */
import { join } from "node:path";
import { acceptedItemsOf, appendDecisions } from "../adapters/mcp/server.ts";
import { JsonlTrace } from "../adapters/fs/jsonl-trace.ts";
import { integrationLandedEvent } from "../core/integration-trace.ts";
import {
	type IntegrateOutcome,
	integrateOutcomeOf,
	LANE_ORDER,
	type ReviewPanel,
	type ReviewPanelItem,
	type ReviewPanelLane,
} from "../core/review-panel.ts";
import {
	planReviewDecision,
	type ReviewDecideRefusal,
	type ReviewDecisionRow,
	reviewIdsOf,
	reviewRefusalLine,
} from "../core/review-decisions.ts";
import { buildReviewLanes, type LaneItem } from "../core/review-lanes.ts";
import type { ReviewItem } from "../core/review-queue.ts";
import type { AcceptedItem } from "../core/integration-plan.ts";
import type { AcceptedIntegrationPort } from "../core/integration-port.ts";

/** The panel's facts from the lanes core built: one row a lane, oldest first, in the core's order. */
export function reviewPanelOf(lanes: readonly LaneItem[], project: string): ReviewPanel {
	const byLane = new Map<string, ReviewPanelLane>();
	for (const lane of lanes) {
		const group = byLane.get(lane.lane) ?? { lane: lane.lane, items: [] };
		group.items.push(panelItemOf(lane));
		byLane.set(lane.lane, group);
	}
	return {
		project,
		total: lanes.length,
		lanes: LANE_ORDER.filter((name) => byLane.has(name)).map((name) => byLane.get(name)!),
	};
}

/** One lane item as the panel draws it: no ReviewItem internals reach the page beyond what it shows. */
export function panelItemOf(lane: LaneItem): ReviewPanelItem {
	const item = lane.item;
	return {
		id: lane.id,
		runId: item.runId,
		spec: item.spec,
		title: item.title,
		lane: lane.lane,
		reason: lane.reason,
		...(lane.size ? { size: lane.size } : {}),
		ageHours: lane.ageHours,
		...(item.sha ? { sha: item.sha } : {}),
		images: item.images.map((image) => image.agent + "/" + image.file),
	};
}

/** The lanes a queue holds for a project, with the sizes a run's outcome recorded. */
export function lanesOf(items: readonly ReviewItem[], project: string, now: Date): LaneItem[] {
	return buildReviewLanes(items, now, { project });
}

/** `GET /api/review`: the pending lanes of a project, as pure facts the page renders. */
export function reviewPayload(items: readonly ReviewItem[], project: string, now: Date): ReviewPanel {
	return reviewPanelOf(lanesOf(items, project, now), project);
}

/** The answer a decide route gives: the core's refusal line, or what was judged and by whom. */
export interface DecideAnswer {
	ok: boolean;
	/** The line a reviewer reads: `accepted r1:s1 by founder (1 item)` or `refused: no-reviewer`. */
	answer: string;
	/** Why a request was refused, when core said so. */
	reason?: ReviewDecideRefusal;
}

/**
 * `POST /api/review/decide`: one verdict over one or more ids, through core/review-decisions.ts. A
 * refusal records nothing; the caller's `append` is only reached when the plan holds.
 */
export function decideReview(input: {
	items: readonly ReviewItem[];
	ids: readonly string[];
	verdict: string;
	note?: string;
	by: string;
	nowIso: string;
	append: (rows: ReviewDecisionRow[]) => void;
}): DecideAnswer {
	const plan = planReviewDecision({
		items: input.items,
		ids: input.ids,
		verdict: input.verdict,
		...(input.note ? { note: input.note } : {}),
		by: input.by,
		nowIso: input.nowIso,
	});
	if (!plan.ok) return { ok: false, answer: reviewRefusalLine(plan.reason), reason: plan.reason };
	input.append(plan.decisions);
	const judged = plan.decisions.map((d) => d.verdict + " " + d.runId + ":" + d.spec).join(", ");
	return { ok: true, answer: judged + " by " + plan.decisions[0]!.by + " (" + plan.decisions.length + " item(s))" };
}

/** `POST /api/review/integrate`: land the accepted, unlanded items, or say why nothing ran. */
export function integrateReview(input: {
	port: AcceptedIntegrationPort;
	tracePath: string;
	project: string;
	repo: string;
	branch: string;
	base: string;
	by: string;
	items: readonly AcceptedItem[];
}): IntegrateOutcome {
	if (input.by.trim() === "") return { ok: false, line: reviewRefusalLine("no-reviewer") };
	if (input.repo === "")
		return { ok: false, line: "no repo for project " + input.project + ": nothing was integrated" };
	if (input.items.length === 0)
		return { ok: false, line: "nothing to integrate onto " + input.branch + ": no accepted build is unlanded" };
	const result = input.port.integrate({
		project: input.project,
		repo: input.repo,
		branch: input.branch,
		base: input.base,
		items: input.items,
	});
	// The same event the integrate_accepted tool writes: one trace, one account of what landed.
	const event = integrationLandedEvent({
		project: input.project,
		branch: input.branch,
		by: input.by,
		base: input.base,
		result,
	});
	new JsonlTrace(input.tracePath).write(event);
	return integrateOutcomeOf(event);
}

/** The accepted, unlanded builds of a queue: what the integrate button may hand the lander. */
export const acceptedOf = (items: readonly ReviewItem[]): AcceptedItem[] => acceptedItemsOf(items);

/** Can't use a boolean helper for a route answer: the body is what the panel shows either way. */
const noReviewer: DecideAnswer = { ok: false, answer: reviewRefusalLine("no-reviewer"), reason: "no-reviewer" };

/** `POST /api/review/decide` from a parsed body: the plan, then the same append the tools use. */
export function decideRoute(
	runsDir: string,
	items: readonly ReviewItem[],
	row: Record<string, unknown>,
	nowIso: string,
): { status: number; body: DecideAnswer } {
	const by = typeof row.by === "string" ? row.by.trim() : "";
	if (by === "") return { status: 400, body: noReviewer };
	const ids = idsOf(row.ids);
	const note = typeof row.note === "string" ? row.note.trim() : "";
	const answer = decideReview({
		items,
		ids,
		verdict: typeof row.verdict === "string" ? row.verdict.toLowerCase() : "",
		...(note ? { note } : {}),
		by,
		nowIso,
		append: (rows) => appendDecisions(runsDir, rows),
	});
	return { status: answer.ok ? 200 : 400, body: answer };
}

/** `POST /api/review/integrate` from a parsed body: what was accepted, handed to the port. */
export function integrateRoute(
	runsDir: string,
	items: readonly ReviewItem[],
	row: Record<string, unknown>,
	deps: { integration?: AcceptedIntegrationPort; projectRepo?: (project: string) => string | undefined },
): { status: number; body: IntegrateOutcome } {
	const by = typeof row.by === "string" ? row.by.trim() : "";
	if (by === "") return { status: 400, body: { ok: false, line: reviewRefusalLine("no-reviewer") } };
	const project = typeof row.project === "string" ? row.project.trim().toLowerCase() : "";
	if (project === "") return { status: 400, body: { ok: false, line: "project required" } };
	if (!deps.integration)
		return { status: 400, body: { ok: false, line: "no integration port: this cockpit cannot land anywhere" } };
	const branch = typeof row.branch === "string" && row.branch.trim() !== "" ? row.branch.trim() : project + "-review";
	const base = typeof row.base === "string" && row.base.trim() !== "" ? row.base.trim() : "main";
	const outcome = integrateReview({
		port: deps.integration,
		tracePath: integrationTracePath(runsDir),
		project,
		repo: deps.projectRepo?.(project) ?? "",
		branch,
		base,
		by,
		items: acceptedOf(items),
	});
	return { status: outcome.ok ? 200 : 400, body: outcome };
}

/** The trace one integration appends its `integration_landed` event to. */
export const integrationTracePath = (runsDir: string) => join(runsDir, "integration-trace.jsonl");

/** The ids a request names: a list or one comma-separated string, each kept once. */
export const idsOf = (raw: unknown): string[] => reviewIdsOf(raw);

/**
 * The panel's stylesheet, appended to the page's own CSS by ui.ts. The Review tab is a fifth nav
 * button, and the header is a single non-wrapping row above 639px: letting the nav wrap from 1024px
 * down keeps every existing control inside the header at the widths the layout guard checks.
 */
export const REVIEW_TAB_CSS = `
@media (max-width:1023px){header{flex-wrap:wrap;row-gap:6px}header nav{order:3;flex-basis:100%;flex-wrap:wrap}header nav button{padding:6px 9px}}
.lanelist{display:grid;grid-template-columns:minmax(0,1fr);gap:14px}
.lane{border:1px solid var(--line);border-radius:10px;background:#fff;padding:12px 14px;min-width:0}
.lanehd{display:flex;flex-wrap:wrap;gap:8px;align-items:baseline;min-width:0}
.lanehd h3{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lanehd .rngn{color:var(--dim);font-size:12px}
.rvitem{border-top:1px solid var(--line);padding:8px 0;min-width:0}
.rvitem:first-of-type{border-top:0}
.rvrow{display:flex;flex-wrap:wrap;gap:8px;align-items:baseline;min-width:0}
.rvrow h4{font-size:13px;margin:0;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rvwhy{color:var(--dim);overflow-wrap:anywhere;margin-top:3px}
.rvrow input{font:inherit;min-width:0;flex:1 1 160px;padding:3px 6px;border:1px solid var(--line);border-radius:6px}
.rvoc{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:10px;min-width:0}
.rvoc .line{color:var(--dim);overflow-wrap:anywhere;min-width:0;flex:1 1 220px}
.checkrow{display:flex;flex-wrap:wrap;gap:6px;align-items:baseline;min-width:0}
`.replace(/\n/g, "");

/** The lane titles the page prints: core/review-panel.ts's LANE_TITLES, inlined because the page cannot import. */
export const REVIEW_TAB_JS = `
var rvPanel=null,rvOutcome=null,rvProject=null;
var RV_TITLES={testability:"Testability",claims:"Claims",look:"Look","other-projects":"Other projects"};
function rvSize(s){if(!s)return "size not recorded";var p=[];
if(s.files!=null)p.push(s.files+(s.files===1?" file":" files"));
if(s.added!=null)p.push("+"+s.added);if(s.deleted!=null)p.push("-"+s.deleted);return p.join(" ")||"size not recorded"}
function fetchReview(){rvProject=project;
return getJson("/api/review?project="+encodeURIComponent(project)).then(function(p){rvPanel=p;rvOutcome=null;if(tab==="review-lanes")renderReview()})
.catch(function(e){msg("review offline: "+e.message)})}
/** One lane: its name, its reason, size and age per item, an accept-lane button, accept/reject each item. */
function renderReview(){var body=document.querySelector("[data-rv=body]");if(!body)return;
var count=document.getElementById("rvcount");if(count)count.textContent=rvPanel?" "+rvPanel.total:"";
if(!rvPanel){body.innerHTML='<div class="empty">Loading the lanes.</div>';return}
if(!rvPanel.lanes.length){body.innerHTML='<div class="empty">Nothing pending for '+esc(rvPanel.project)+'.</div>';renderOutcome();return}
body.innerHTML=rvPanel.lanes.map(function(g){var ids=g.items.map(function(i){return i.id}).join(",");
var rows=g.items.map(function(i){
return '<div class="rvitem" data-rvitem="'+esc(i.id)+'"><div class="rvrow"><h4 title="'+esc(i.title)+'">'+esc(i.title)+'</h4>'+
'<span class="badge plain">'+esc(rvSize(i.size))+'</span><span class="badge plain">'+i.ageHours+'h</span>'+
(i.images.length?'<span class="badge spec">'+i.images.length+' shots</span>':'')+'</div>'+
'<div class="rvwhy">'+esc(i.reason)+'</div>'+
'<div class="rvrow"><input data-rvnote="'+esc(i.id)+'" placeholder="note (optional)" aria-label="note for '+esc(i.id)+'">'+
'<button data-act="rv-accept" data-id="'+esc(i.id)+'">Accept</button>'+
'<button data-act="rv-reject" data-id="'+esc(i.id)+'">Reject</button></div></div>'}).join("");
return '<div class="lane"><div class="lanehd"><h3>'+esc(RV_TITLES[g.lane]||g.lane)+'</h3><span class="rngn">'+g.items.length+' pending</span>'+
'<button class="primary" data-act="rv-accept-lane" data-ids="'+esc(ids)+'">Accept lane</button></div>'+rows+'</div>'}).join("");
renderOutcome()}
/** The integrate button's last answer: landed, conflicted and each check, never just "ok". */
function renderOutcome(){var el=document.getElementById("rvoutcome");if(!el)return;if(!rvOutcome){el.textContent="";return}
if(!rvOutcome.ok){el.textContent=rvOutcome.line;return}
var checks=(rvOutcome.checks||[]).map(function(c){return c.name+" "+c.status+(c.reason?" ("+c.reason+")":"")});
el.textContent=rvOutcome.line+(checks.length?" | "+checks.join(", "):" | no checks declared")}
function rvDecide(ids,verdict){var note="";
if(ids.length===1){var box=null;queryAll("[data-rvnote]").forEach(function(el){if(el.getAttribute("data-rvnote")===ids[0])box=el});if(box)note=box.value}
return post("/api/review/decide",{project:project,ids:ids,verdict:verdict,note:note,by:rvReviewer()})
.then(function(j){msg(j.answer);return fetchReview()}).catch(function(e){msg("decide failed: "+e.message)})}
function rvIntegrate(){return post("/api/review/integrate",{project:project,by:rvReviewer()})
.then(function(j){rvOutcome=j;if(tab==="review-lanes")renderOutcome();msg(j.line);return fetchReview()})
.catch(function(e){msg("integrate failed: "+e.message)})}
/** Who judges: the cockpit names its human, so no verdict is recorded anonymously (core/review-decisions.ts). */
function rvReviewer(){return "cockpit reviewer"}
`.replace(/\n/g, "");

/** The Review tab's markup, spliced into the page by ui.ts. */
export const REVIEW_TAB_HTML = `<section id="review-lanes" class="tab" hidden>
<div class="page">
<div class="sect">
<h2>Review<small id="rvcount"></small></h2>
<div class="muted">Accepting a lane records a verdict; it never ships. Only Integrate accepted touches a repo.</div>
<div id="rvbody" class="lanelist" data-rv="body"></div>
<div class="rvoc">
<button class="primary" data-act="rv-integrate" data-rv="integrate">Integrate accepted</button>
<span class="line" id="rvoutcome" data-rv="outcome" role="status"></span>
</div>
</div>
</div>
</section>`;
