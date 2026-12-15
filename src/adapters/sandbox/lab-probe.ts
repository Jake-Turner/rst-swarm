/** P11 adapter: runs a Lab Contract probe inside the same sandbox the gate uses, with the probe's own timeout. */
import type { ProbeRunner } from "../../core/lab-contract.ts";
import { sandboxedShellFor } from "../ttech/gate.ts";
import { q } from "./bwrap.ts";

export const sandboxProbeRunner =
	(root: string, roOver: string[]): ProbeRunner =>
	(argv, timeoutMs) =>
		sandboxedShellFor(root, { roOver, timeoutMs })(root, `${argv.map(q).join(" ")} 2>&1`);
