import { readFileSync } from "node:fs"
import type { Site } from "./catalog.ts"
import { documentPage, esc } from "./page.ts"
import { serviceCatalog, upstream } from "./registry.ts"
import { taskFor } from "./tasks.ts"
import type { Workspace } from "./workspace.ts"

type Surface = { id: string, url: string, publicPage?: string, scope: string }
type PublicControl = { slot: string, selector: string, adapter?: { selector: string, reason: string } }
type Observation = { id: string, at: string, httpStatus?: number, elements: number, controls: number, field?: unknown }

function evidence<T>(name: string): T {
  return JSON.parse(readFileSync(new URL("../research/" + name + ".json",import.meta.url),"utf8"))
}
const surfaces = evidence<{sites: Surface[]}>("public-surfaces").sites
const observations = evidence<Observation[]>("observations")
const profiles = evidence<{fields:Record<string,unknown>, controls:Record<string,PublicControl[]>}>("profiles")
const code = (s: string) => `<pre><code>${esc(s)}</code></pre>`

const integrations = [
  ["Eliza", "pnpm -s --filter @elizaos/os qa:twins gmail gcal --run eliza-demo --browse --json", "Run from the Eliza checkout."],
  ["Alpha", "pnpm -s cli emulate twins gmail gcal --run alpha-demo --browse --json", "Prepare the Eliza dependency with pnpm eliza first."],
  ["Grace", "pnpm -s cli emulate twins gmail gcal --run grace-demo --browse --json", "Initialize the pinned vendor/eliza submodule first."],
  ["AutoGTM", `pnpm -s gtm twins '{"sites":["linkedin","gmail","craigslist"],"run":"gtm-demo","browse":true}'`, "Craigslist is read-only in this run. Use 127.0.0.1 with an explicit port of 1024 or higher."],
  ["The Network", "pnpm run test:browser-agents --install --websites", "After the first run use pnpm run test:browser-agents --websites craigslist gmail. Omit the site names for all websites."],
  ["Billworld", "npm run --silent twins -- --run bill-demo --browse --json", "Defaults to Chase, Gmail, Google and Spotify."],
  ["Slop.tech", "pnpm --silent cli twin websites cloudflare google gmail wikipedia --run tech-demo --browse --json", "Run from the Slop.tech checkout."],
  ["SlopDotCash", "pnpm --silent cli emulate twins x cloudflare uber --run cash-demo --browse --json", "Run from the SlopDotCash checkout."]
]

function reference(id: string) {
  const ref = surfaces.find(row => row.id === id)!
  const page = observations.find(row => row.id === id)!
  const field = page.field || profiles.fields[id]
  const controls = profiles.controls[id] ?? []
  const parts = controls.map(c => `<li>${esc(c.slot)} <code>${esc(c.selector)}</code>
    ${c.adapter ? `<p>Local selector <code>${esc(c.adapter.selector)}</code>. ${esc(c.adapter.reason)}</p>` : ""}</li>`)
  if (field) parts.unshift("<li>Search field tag, recorded attributes and measured dimensions</li>")
  return `<h3>Public reference</h3><p>${esc(ref.scope)}</p>
    <p><code>${esc(ref.publicPage ?? ref.url)}</code></p>
    <p>Anonymous visit to <code>${esc(ref.url)}</code> on ${esc(page.at.slice(0,10))} · HTTP ${page.httpStatus ?? "unavailable"} · ${page.elements ?? 0} elements · ${page.controls ?? 0} visible controls.</p>
    ${parts.length ? `<p>Selected checks in <code>pnpm fidelity</code></p><ul>${parts.join("")}</ul>` : "<p>No public in-app control comparison is available for this site.</p>"}`
}

// spec/index.md, "Story: Enter a simulation"
// spec/index.md, "Story: Find and select"
export function guide(run: string, sites: Site[], current: (id: string) => Workspace) {
  const matrix = sites.map(site => {
    const task = taskFor(site,run,current(site.id).state)
    return `<details id="${site.id}"><summary>${esc(site.title)} <small>${site.actions.length} actions${site.readOnly ? " · Read only" : ""}</small></summary>
      <p><a href="${task.startPath}">Open ${esc(site.title)}</a> · <a href="${site.apiPath}/state?run=${run}">Inspect state</a></p>
      <p>${esc(task.instruction)} ${task.requiresConfirmation ? "Ask for confirmation before the final action." : ""}
        <strong>${task.completed ? "Completed" : "Open"}</strong></p>
      <p>Search for the field named <code>${esc(site.search.label)}</code> inside the search form. Its HTML name is <code>${esc(site.search.field)}</code>.</p>
      <div class="verbs">${site.actions.map(a => `<code>${esc(a)}</code>`).join("")}</div>
      ${reference(site.id)}</details>`
  })
  return documentPage("Using the emulators", run, `<main>
    <a href="/?run=${run}">← All websites</a>
    <h1>Using the emulators</h1>
    <p>Open the same run in a browser, through an app or over HTTP. Each website has its own in-memory data. A server restart clears all runs.</p>
    <nav aria-label="Guide"><a href="#launch">Launch</a><a href="#websites">Website actions</a><a href="#apps">App commands</a>
    <a href="#http">HTTP examples</a><a href="#qa">Verification</a><a href="/registry?run=${run}">Emulator registry</a></nav>
    <section id="launch"><h2>Start and share a run</h2>
    <p>In the source checkout, use Node 26 or newer with pnpm. Keep the process running in its own terminal.</p>
    ${code("pnpm install --frozen-lockfile\npnpm start")}
    <p>The full archive includes the websites and all standalone services. The smaller <code>vibestack-websites.tar.gz</code> omits AutoGTM’s ten providers. Verify the supplied checksum and extract in a new directory. Both archives need only Node to run the servers.</p>
    ${code("shasum -a 256 -c vibestack-emulators.tar.gz.sha256\nmkdir websites && tar -xzf vibestack-emulators.tar.gz -C websites\ncd websites && node qa/portable.mjs && node src/cli.ts")}
    <p>Use <code>http://127.0.0.1:4319/?run=${run}</code> on the same machine. Give other users the archive or repository so they can start their own copies. A run name is a data partition. Anyone with local access can read it.</p>
    <p>On the <a href="/?run=${run}">directory</a>, choose a site, press <strong>Sign in</strong> and approve the demo challenge with <strong>Verify</strong>. Only use synthetic data. A declined challenge keeps the session locked. Reset restores that website’s fixtures.</p>
    <p>From a second terminal in this checkout, obtain a browser prompt for a named run, then run a separate disposable smoke test.</p>
    ${code("node qa/consumer.mjs gmail --run " + run + " --tasks --json\npnpm twins --browse --run " + run + " --json")}
    <p>Browser tests require Chrome and the installed Puppeteer dependency. Use <code>CHROME</code> for a custom browser executable. Use <code>PORT</code> to set a different server port.</p></section>
    <section id="websites"><h2>Website actions</h2>
    <p>${sites.length} sites · ${sites.reduce((n,s) => n + s.actions.length,0)} available site and action combinations in <code>${run}</code>. Expand a site to see its practice task, API actions and public reference. Reload to refresh results.</p>
    ${matrix.join("")}</section>
    <section id="apps"><h2>Connect a browser agent</h2>
    <p>Install the app version containing its twin integration, including its browser dependencies. Run these exports in that app’s terminal. The app may execute code from the directory you specify. Choose a trusted checkout or bundle on the same host as your browser.</p>
    ${code("export VIBESTACK_EMULATORS_DIR=/absolute/path/to/vibestack-emulators\nexport VIBESTACK_TWINS_URL=http://127.0.0.1:4319")}
    <p>The deterministic checks need no model or account. For interactive use, give the agent the prompt produced by <code>pnpm twins --tasks --json</code> and restrict its browser to the local origin. Ask for confirmation when the task requires it. Inspect completion in <a href="/api/tasks?run=${run}">the task list</a>.</p>
    ${integrations.map(([name,command,note]) => `<details><summary>${esc(name)}</summary><p>${esc(note)}</p>${code(command)}</details>`).join("")}
    <p>In a Vibestack project, discover the websites with <code>pnpm exec vibestack emulate twins</code> on a toolkit version that includes website discovery. For older releases, use <code>node qa/consumer.mjs</code> from this checkout.</p></section>
    <section id="http"><h2>Use the same data over HTTP</h2>
    <p><a href="/api/catalog?run=${run}">GET /api/catalog</a> lists available actions. Include the same <code>run</code> query or <code>x-vibestack-namespace</code> header on each request. Use 1–64 letters, digits, underscores or hyphens. Omitting both selects <code>default</code>.</p>
    <p>Try a separate Gmail session from a shell. Start with a fresh name. After each step the response shows the current phase and state.</p>
    ${code(`base=http://127.0.0.1:4319/api/gmail
run=mail-example-$$
for data in '{"action":"signIn"}' '{"action":"verify","approved":true}' '{"action":"search","q":"observatory"}' '{"action":"readMessage","item":"m1"}' '{"action":"reply","text":"Friday works for me."}'
do
  curl --fail-with-body --json "$data" "$base/actions?run=$run" || break
done
curl --fail-with-body "$base/state?run=$run"
curl --fail-with-body --json '{}' "$base/reset?run=$run"`)}
    <p>Supply the latest state’s <code>version</code> with an action to detect concurrent edits. Reload after HTTP 409 and inspect the state before retrying. A cart change clears the review, and checkout requires a valid review.</p>
    <p>To restrict a fresh run, POST <code>{"readOnlySites":["craigslist"]}</code> as JSON to <code>/api/policy?run=research</code>. Restrictions accumulate for the life of this server and survive resets.</p>
    <p>The <a href="/registry?run=${run}">registry</a> lists <a href="/api/providers?run=${run}">shared HTTP routes</a>, ${serviceCatalog.services.length} standalone API servers in this installation, and ${upstream.entries.length} source references. Standalone servers maintain their own data. Source exports need access to their pinned projects.</p></section>
    <section id="qa"><h2>Verify a checkout</h2>
    ${code("pnpm test:browser\npnpm fidelity\npnpm check\npnpm lint\npnpm bundle\npnpm bundle:full")}
    <p>Browser journeys check visible results and saved state. The public control report in <code>dist/fidelity.json</code> tests particular tags, labels, attributes and dimensions. Taskrabbit uses a native submit button for app confirmations. Private screens, sign-in, second factors and payments use independent fixtures. Whole-page equivalence and private application source are unverified.</p>
    <p>For a new public reference, run <code>pnpm reference</code> in the source checkout. It visits public pages in a fresh Chrome profile and writes local screenshots and sanitized HTML under <code>.cache/public</code>. It never changes the approved comparison data. See <a href="/marks/index.json">directory artwork sources</a> for asset hashes.</p>
    </section></main>`,"guide")
}
