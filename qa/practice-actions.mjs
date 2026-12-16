const open = (query, title, action = "selectItem") => [["search",query],["click",title,action]];
const connect = (query, title, name) => [...open(query, title),["click","Maya Chen","profile"],["click",name,"friend"]];
const comment = (query, title) => [...open(query,title),["fill",'form:has([data-action="comment"]) textarea[name="text"]',"Wonderful!"],["click","Comment","comment"]];
const book = (query, title, review, confirm) => [...open(query,title),["click",review,"review"],["click",confirm,"checkout"]];

export const journeys = {
  craigslist: [
    ["link","a.cl-app-anchor.cl-goto-post"],
    ["select",'select[name="category"]',"community"],
    ["fill",'input[name="compensation"]',"145"],
    ["fill",'input[name="detail"]',"Community garden"],
    ["fill",'textarea[name="text"]',"Join us this weekend!"],
    ["click","Post listing","post"]
  ],
  linkedin: connect("designer","Hiring a product designer","Connect"),
  x: comment("sky","Lantern is live"),
  tiktok: [...open("sky","Night sky in 15 seconds"),["click","Play","play"],["click","Pause","pause"]],
  instagram: comment("sunrise","Sunrise over the bay"),
  facebook: connect("picnic","Neighborhood picnic","Add friend"),
  chase: book("electric","Lantern Electric","Review payment","Schedule payment"),
  youtube: comment("solar","Tour of the Solar System"),
  spotify: [...open("moonlit","Moonlit Avenue"),["fill",'input[name="text"][list="sp-names"]',"Late night"],["click","Add to playlist","playlist"]],
  instacart: [...open("apples","Honeycrisp apples"),["click","Add to cart","addToCart"],["click","Check out","review"],["click","Place order","checkout"]],
  uber: book("penn","Penn Station","Review ride","Request ride"),
  taskrabbit: book("assembly","Furniture assembly","Review booking","Confirm booking"),
  wikipedia: [...open("solar","Solar System"),["link","#ca-viewsource a"],["fill",'form:has([data-action="editArticle"]) textarea[name="text"]',"An edited planetary system."],["click","Publish changes","editArticle"]],
  google: open("visitor","Lantern Observatory | Visitor information"),
  cloudflare: [...open("lantern","lantern.test"),["fill",'input[name="text"]',"docs"],["click","Add record","addRecord"]],
  gmail: [...open("observatory","Observatory open night","readMessage"),["fill",'textarea[name="text"]',"Friday works for me."],["click","Reply","reply"]],
  gcal: [...open("planning","Planning meeting"),["click","Yes","respond"]]
};

export function researchSteps(id) {
  return id === "craigslist" ? open("bicycle","City bicycle, 54 cm") : journeys[id].slice(0,2);
}

export const collapsedSearch = {
  tiktok:'button[data-e2e="nav-search"][role="searchbox"][aria-label="Search"]',
  youtube:'yt-icon-button#search-button-narrow > button[aria-label="Search"][aria-controls="yt-search"]',
};

export const compactGoogleSubmit = 'button#tsbb[type="submit"][name="btnG"][aria-label="Google Search"]';

export const searchField = name => '[role="search"] :is(input,textarea)[name="' + name + '"]:not([type="hidden"])';

export async function revealSearch(page, id, field) {
  const visible = node => node.checkVisibility({visibilityProperty:true});
  const opener = collapsedSearch[id];
  const opened = !!opener && !await page.$eval(field, visible);
  if (opened) {
    if (!await page.$eval(opener, node => node.type === "button" && !node.disabled)) throw new Error("Unexpected search opener");
    await page.click(opener);
    if (!await page.$eval(field, node => document.activeElement === node)) throw new Error("Collapsed search did not focus the query");
  }
  if (id === "spotify" && !await page.$eval('[role=search] button[data-action=search]', visible)) await page.focus(field);
  const compact = id === "google" && await page.$eval(field, node => node.matches("input#mib.FjeS4b[type=text]"));
  return { compact, opened };
}

export function researchResult(site, state) {
  const [[,query],[,title,operation]] = researchSteps(site.id);
  const thread = site.id === "gmail";
  const rows = state.results.filter(row => row.title === title);
  if (rows.length !== 1 || typeof rows[0].id !== "string" || !rows[0].id) throw new Error(site.id + " needs one matching result");
  if (operation !== (thread ? "readMessage" : "selectItem") || !site.actions.includes(operation)) throw new Error(site.id + " does not support opening this result");
  return {
    query,
    result: Object.freeze({ title, operation, item: rows[0].id, role: site.id === "craigslist" ? "link" : "button",
      story: thread ? "Exchange messages" : "Find and select" }),
  };
}

export function validControl(node, action) {
  const form = node.form ?? node.ownerDocument.getElementById(node.dataset.submit);
  if (!form || form.method !== "post" || form.action !== node.ownerDocument.location.href.split("#")[0] ||
    node.disabled || node.hasAttribute("formaction") || node.hasAttribute("formmethod") ||
    node.hasAttribute("formtarget") || node.target || form.target ||
    (node.tagName === "A" && node.getAttribute("href") !== "#" + form.id)) return false;
  return node.dataset.story === 'spec/index.md, "Story: ' + action.story + '"' &&
    node.dataset.quint === (action.quint ?? action.id) && node.dataset.action === action.id &&
    form.elements.namedItem("operation")?.value === action.id && form.elements.namedItem("version")?.value === action.version &&
    (!action.item || form.elements.namedItem("item")?.value === action.item);
}

export const approvals = {
  craigslist:"post", linkedin:"friend", x:"comment", instagram:"comment", facebook:"friend",
  chase:"checkout", youtube:"comment", instacart:"checkout", uber:"checkout", taskrabbit:"checkout",
  wikipedia:"editArticle", cloudflare:"addRecord", gmail:"reply", gcal:"respond"
};
