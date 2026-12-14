export type SeedCity = "nyc" | "sf" | "la" | "chicago" | "miami"
export interface SeedJob {
  readonly id: string;
  readonly city: SeedCity;
  readonly platform: "greenhouse" | "lever" | "ashby" | "indeed" | "adzuna" | "wellfound" | "linkedin" | "hn";
  readonly boardSlug: string;
  readonly company: string;
  readonly title: string;
  readonly location: string;
  readonly remote: boolean;
  readonly team: string;
  readonly compensation?: string;
  readonly description: string;
  readonly url: string;
  readonly postedAtMs: number;
  readonly tags: readonly string[];
}

export interface SeedGig {
  readonly id: string;
  readonly city: SeedCity;
  readonly platform: "taskrabbit" | "thumbtack" | "craigslist" | "rentahuman";
  readonly title: string;
  readonly businessName?: string;
  readonly categorySlug: string;
  readonly summary: string;
  readonly rateCents: number;
  readonly rateUnit: "hour" | "flat";
  readonly neighborhood: string;
  readonly tags: readonly string[];
}

export interface SeedEvent {
  readonly id: string;
  readonly site: "luma" | "meetup" | "partiful" | "eventbrite" | "parks";
  readonly city: SeedCity;
  readonly title: string;
  readonly description: string;
  readonly venueName: string;
  readonly venueAddress: string;
  readonly neighborhood: string;
  readonly startsAtMs: number;
  readonly endsAtMs: number;
  readonly priceCents: number;
  readonly audienceCeiling: "all_ages" | "adult_18" | "adult_21";
  readonly vettedAllAges: boolean;
  readonly isSingles?: boolean;
  readonly orgId?: string;
  readonly calendarId?: string;
  readonly url: string;
  readonly tags: readonly string[];
  readonly guests: readonly never[];
  readonly timezone?: string;
}

export interface SeedHnComment {
  readonly objectID: string;
  readonly storyId: number;
  readonly storyTitle: string;
  readonly threadKind: "hiring" | "seeking";
  readonly city: SeedCity;
  readonly author: string;
  readonly title: string;
  readonly commentText: string;
  readonly url: string;
  readonly points: number;
  readonly createdAtMs: number;
}

export interface SeedUpworkJob {
  readonly id: string;
  readonly city: SeedCity;
  readonly title: string;
  readonly description: string;
  readonly category: string;
  readonly budgetType: "hourly" | "fixed";
  readonly budgetCents: number;
  readonly clientName: string;
  readonly skills: readonly string[];
  readonly remote: boolean;
  readonly url: string;
  readonly postedAtMs: number;
  status: "open" | "awarded" | "completed" | "cancelled";
}

export interface SeedYcJob {
  readonly id: string;
  readonly city: SeedCity;
  readonly company: string;
  readonly batch: string;
  readonly title: string;
  readonly roleType: "engineering" | "product" | "design" | "gtm" | "ops";
  readonly location: string;
  readonly remote: boolean;
  readonly compensation: string;
  readonly salaryMinCents: number;
  readonly salaryMaxCents: number;
  readonly salaryCurrency: "USD";
  readonly equity: string;
  readonly description: string;
  readonly skills: readonly string[];
  readonly url: string;
  readonly postedAtMs: number;
}

export interface SeedCofounder {
  readonly id: string;
  readonly city: SeedCity;
  readonly name: string;
  readonly location: string;
  readonly technical: boolean;
  readonly ideaStatus: "committed" | "exploring";
  readonly commitment: "full-time" | "part-time";
  readonly remoteOk: boolean;
  readonly interests: readonly string[];
  readonly skills: readonly string[];
  readonly intro: string;
  readonly url: string;
}

const cityAliases: readonly (readonly [SeedCity, string, readonly string[]])[] = [
  ["nyc", "nyc", ["new york", "brooklyn", "manhattan"]],
  ["sf", "sf", ["san francisco", "bay area"]],
  ["la", "la", ["los angeles", "santa monica"]],
  ["chicago", "chi", ["chicago"]],
  ["miami", "mia", ["miami"]],
];

export function seedCity(raw: string): SeedCity | "" {
  const text = raw.trim().toLowerCase().replace(/[-_\s]+/g, " ");
  const prefix = text.split(",")[0].trim();
  const hit = cityAliases.find(([code, short, names]) =>
    prefix === short || prefix === code || names.some(name => text.includes(name)) ||
    (/\s/.test(text) && text.split(/[\s,]+/).at(-1) === short));
  return hit ? hit[0] : "";
}

export const discoveryWrites = () => ({
  events: new Map<string,SeedEvent>(), drafts: new Map<string,SeedEvent>(), cancelled: new Set<string>(),
  statuses: new Map<string,string>(), tokens: new Map<string,string>(),
  intros: new Map<string,Record<string,unknown>>(), proposals: new Map<string,Record<string,unknown>>(),
})
export type DiscoveryWrites = ReturnType<typeof discoveryWrites>
export const roomFor = (w: DiscoveryWrites) =>
  w.events.size + w.drafts.size + w.cancelled.size + w.statuses.size + w.tokens.size + w.intros.size + w.proposals.size < 500

export const nowMs = Date.UTC(2026,11,14,17)
export const seed = 7
const hour = 3600000
const cities = [
  ["nyc","New York, NY","West Village"],
  ["sf","San Francisco, CA","Mission"],
  ["la","Los Angeles, CA","Silver Lake"],
  ["chicago","Chicago, IL","West Loop"],
  ["miami","Miami, FL","Wynwood"]
] as const
const boards = [
  ["greenhouse","willow","Willow Demo Lab","Software Engineer","Engineering",["typescript","react","web"]],
  ["lever","tideline","Tideline Demo Works","Data Engineer","Engineering",["python","postgres","data"]],
  ["ashby","bluejay","Bluejay Demo Studio","Product Designer","Design",["design","web","research"]],
  ["indeed","willow","Willow Demo Lab","Project Manager","Operations",["planning","events","writing"]],
  ["adzuna","bluejay","Bluejay Demo Studio","Frontend Engineer","Engineering",["typescript","react","accessibility"]],
  ["wellfound","tideline","Tideline Demo Works","Research Engineer","Research",["python","machine learning","data"]],
  ["hn","bluejay","Bluejay Demo Studio","Platform Engineer","Engineering",["rust","postgres","distributed systems"]]
] as const
const founders = [
  ["Avery","Engineer building developer tools",true,"committed",["developer tools","ai"],["typescript","postgres"]],
  ["Rowan","Operator who has run community programs",false,"exploring",["community","marketplaces"],["sales","operations"]]
] as const
const work = [
  ["furniture-assembly","Furniture assembly","Assemble a desk or bookcase",["furniture","assembly","shelves"]],
  ["moving-help","Moving help","Pack and organize a local move",["packing","moving","lifting"]],
  ["cleaning","Home cleaning","Clean and organize a room",["cleaning","tidying","housekeeping"]]
] as const

export function fixtures(origin:string, writes = discoveryWrites()) {
  const jobs = new Map<string,SeedJob>()
  const events = new Map<string,SeedEvent>()
  const gigs: SeedGig[] = []
  const hnComments: SeedHnComment[] = []
  const upworkJobs: SeedUpworkJob[] = []
  const ycJobs: SeedYcJob[] = []
  const cofounders: SeedCofounder[] = []
  for (const [i,[city,location,neighborhood]] of cities.entries()) {
    for (const [j,[platform,boardSlug,company,title,team,tags]] of boards.entries()) {
      const id = "job-"+(400001 + i*boards.length + j)
      const remote = (i+j)%3 === 0
      const postedAtMs = nowMs - (i*boards.length+j+1)*hour
      const url = origin+"/fixtures/jobs/"+id
      const compensation = "$120,000 - $185,000"
      const description = "Build local tools for "+company+" using "+tags.join(", ")+"."
      jobs.set(id,{id,city,platform,boardSlug,company,title,location,remote,team,tags,postedAtMs,url,compensation,description})
      if (j < 3) {
        ycJobs.push({id,city,company,batch:"W26",title,roleType:j===2?"design":"engineering",location,remote,
          compensation,salaryMinCents:12_000_000,salaryMaxCents:18_500_000,salaryCurrency:"USD",equity:"0.1%",description,skills:tags,url,postedAtMs})
        upworkJobs.push({id,city,title,description,category:j===2?"design":"web_development",budgetType:j===0?"hourly":"fixed",
          budgetCents:j===0?6000:65000,clientName:company,skills:tags,remote,url,postedAtMs,status:"open"})
      }
      if (platform==="hn") {
        const storyId = 771000 + i
        hnComments.push({objectID:String(storyId+50),storyId,storyTitle:"Ask HN: Who is hiring? ("+location+")",
          threadKind:"hiring",city,author:"demo_jobs_"+city,title,commentText:title+" | "+location+" | "+description,
          url,points:70+i,createdAtMs:postedAtMs})
      }
    }
    for (const [j,[categorySlug,title,summary,tags]] of work.entries()) {
      gigs.push({id:"tasker-"+city+"-"+j,city,platform:"taskrabbit",title,categorySlug,summary,
        rateCents:3500+j*500,rateUnit:"hour",neighborhood,tags})
      gigs.push({id:"thumbtack-"+city+"-"+j,city,platform:"thumbtack",title,businessName:"Demo "+neighborhood+" "+title,
        categorySlug,summary,rateCents:6000+j*1500,rateUnit:"flat",neighborhood,tags})
    }
    for (const [j,[first,intro,technical,ideaStatus,interests,skills]] of founders.entries()) {
      const id = "cofounder-"+city+"-"+(j+1)
      cofounders.push({id,city,name:"Demo "+first+" "+neighborhood.split(" ")[0],location,technical,ideaStatus,
        commitment:j ? "part-time" : "full-time",remoteOk:j===0,interests,skills,intro,url:origin+"/jobs/yc/cofounders/"+id})
    }
    for (const site of ["meetup","eventbrite","luma","partiful"] as const) {
      for (const [j,topic] of ["Builders coffee","Community design workshop","Local software meetup"].entries()) {
        const id = site+"-"+city+"-"+(j+1)
        const startsAtMs = nowMs+(2+j)*24*hour
        events.set(id,{id,site,city,title:topic+" in "+neighborhood,description:"A free neighborhood event for local builders.",
          venueName:"Demo Community Hall",venueAddress:"1 Example Plaza",neighborhood,startsAtMs,endsAtMs:startsAtMs+2*hour,
          priceCents:0,audienceCeiling:"all_ages",vettedAllAges:true,orgId:"org-"+city,calendarId:"calendar-"+city,
          url:origin+"/fixtures/events/"+id,tags:["community",topic.toLowerCase()],guests:[]})
      }
    }
  }
  for (const id of writes.cancelled) events.delete(id)
  for (const [id,event] of writes.events) events.set(id,event)
  return {jobs,events,gigs,hnComments,upworkJobs,ycJobs,cofounders,writes}
}
export type Fixtures = ReturnType<typeof fixtures>
