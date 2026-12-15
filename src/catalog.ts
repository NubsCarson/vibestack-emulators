// spec/index.md, "Story: Find and select"
import { readFileSync } from "node:fs"
import { isBrowsing } from "../gen/index.ts"

type Attributes = Record<string,string>
type Surface = { tag:"input" | "textarea",attrs:Attributes,wrappers:Attributes[],form:Attributes,evidence:string }
export const surfaces: Record<string,Surface> = JSON.parse(readFileSync(new URL("./surfaces.json",import.meta.url),"utf8"))

export type Item = { id: string, title: string, author: string, body: string, cents: number, city?: string, category?: string }
export type Site = {
  id: string, title: string, category: string, heading: string, prompt: string,
  search: {label:string,field:string}, actions: string[], items: Item[], messages: Item[], path: string, apiPath: string, hosts: string[], readOnly?: true, jobs?: Item[]
}

export const headlines: Record<string,string> = { "Maya Chen":"Design lead at Lantern Labs", "Sam Rivera":"Product engineer", "Alex Morgan":"Community builder", "Riley Park":"Product designer" }

const row = (id: string, title: string, author: string, body: string, cents = 0): Item =>
  ({ id, title, author, body, cents })
// spec/index.md, "Story: Participate on a site"
const ad = (category: string, item: Item, city = "sfbay"): Item => ({ ...item, city, category })

const inbox = [
  row("m1", "Observatory open night", "Maya Chen", "Would you like to meet at the Lantern Observatory on Friday at 6 pm?"),
  row("m2", "Revised itinerary", "Sam Rivera", "I moved our book club to the garden room on Thursday at 10 am."),
  row("m3", "Farmers market", "Alex Morgan", "I can pick up the apples on the way. Anything else?")
]
const mail = [
  ...inbox, row("m4", "Your order is ready", "Harbor Market", "Pickup is available at the front desk until 5 pm."),
  row("m5", "Quarterly planning", "Lantern Labs", "Please share your priorities for next quarter.")
]
// spec/index.md, "Story: Enter a simulation / Only this machine reaches a site, by a loopback name or a hostname the catalog lists"
const hostnames: Record<string,string> = {
  craigslist:"craigslist.org www.craigslist.org sfbay.craigslist.org", linkedin:"linkedin.com www.linkedin.com",
  x:"x.com www.x.com twitter.com www.twitter.com mobile.x.com", tiktok:"tiktok.com www.tiktok.com",
  instagram:"instagram.com www.instagram.com", facebook:"facebook.com www.facebook.com m.facebook.com",
  chase:"chase.com www.chase.com secure.chase.com", youtube:"youtube.com www.youtube.com m.youtube.com",
  spotify:"open.spotify.com", instacart:"instacart.com www.instacart.com", uber:"uber.com www.uber.com m.uber.com",
  taskrabbit:"taskrabbit.com www.taskrabbit.com", wikipedia:"wikipedia.org www.wikipedia.org en.wikipedia.org",
  google:"google.com www.google.com", cloudflare:"dash.cloudflare.com", gmail:"mail.google.com", gcal:"calendar.google.com"
}
const messaging = "messages readMessage reply compose writeMessage"
const social = `${messaging} profile follow unfollow post comment like unlike save unsave`
const media = "play pause"
const order = "review checkout"
function site(id: string, title: string, category: string, heading: string, prompt: string, extra: string, items: Item[], messages: Item[] = inbox): Site {
  return {
    id, title, category, heading, prompt, items,
    search: {label:surfaces[id]?.attrs["aria-label"] ?? "Search",field:surfaces[id]?.attrs.name ?? "q"},
    messages: extra.includes("messages") ? messages : [],
    path: `/sites/${id}/`, apiPath: `/api/${id}`, hosts: hostnames[id]?.split(" ") ?? [],
    actions: ["signIn", "verify", "signOut", "reset", "search", "selectItem", ...extra.split(" ")]
  }
}

export const taskFamilies = [
  { label:"Assembly", author:"Maya Chen", rate:42, alt:"Image of a Tasker assembling furniture",
    intro:"Choose shelves, a new desk or a crib. Your tasker brings common assembly tools.",
    links:["General Furniture Assembly","IKEA Assembly","Crib Assembly","Bookshelf Assembly","Desk Assembly","Patio Furniture Disassembly"] },
  { label:"Mounting", author:"Taylor Moore", rate:65, alt:"Image of a Tasker mounting a picture frame",
    intro:"Pick what needs mounting and review the tasker’s rate before booking.",
    links:["Hang Art, Mirror & Decor","Install Blinds & Window Treatments","Mount & Anchor Furniture","Install Shelves, Rods & Hooks","Other Mounting","TV Mounting","Hanging String Lights"] },
  { label:"Moving", author:"Sam Rivera", rate:55, alt:"Image of a Tasker moving boxes",
    intro:"Plan a move, rearrange a room or get help lifting heavy items.",
    links:["Help Moving","Flat-Rate Move","Trash & Furniture Removal","Heavy Lifting & Loading","Rearrange Furniture","Junk Haul Away","Patio Furniture Removal & Storage","Yard Waste Haul Away"] },
  { label:"Cleaning", author:"Alex Morgan", rate:39, alt:"Image of a Tasker cleaning in the kitchen",
    intro:"Find help with a single room, an apartment or a move-out clean.",
    links:["Cleaning","Apartment Cleaning","Deep Clean","Garage Cleaning","Move Out Clean","Carpet & Upholstery Cleaning"] },
  { label:"Outdoor Help", author:"Skylar Miles", rate:47, alt:"Image of a Tasker raking leaves.",
    intro:"Make time for yard work, seasonal cleanup or clearing a walkway.",
    links:["Lawn Mowing","Yard Work","Lawn Care","Branch & Hedge Trimming","Pressure Washing","Gutter & Roof Cleaning","Winter Yard Work"] },
  { label:"Home Repairs", author:"Parker Lane", rate:74, alt:"Image of a Tasker providing plumbing help for a sink",
    intro:"Choose the repair and a time that works for you.",
    links:["Door, Cabinet, & Furniture Repair","Wall Repair","Sealing & Caulking","Appliance Installation & Repairs","Window & Blinds Repair","Flooring & Tiling Help","Electrical Help","Plumbing Help","Light Carpentry","Fence Repair & Installation"] },
  { label:"Painting", author:"Quinn Harper", rate:54, alt:"Image of a Tasker painting a wall",
    intro:"Plan a room, an accent wall or outdoor painting.",
    links:["Indoor Painting","Wallpapering","Outdoor Painting","Concrete & Brick Painting","Accent Wall Painting","Wallpaper Removal"] },
  { label:"Trending", author:"River Davis", rate:48, alt:"A man on a ladder cleaning out gutters on a house.",
    intro:"Explore popular projects for the season.",
    links:["Garage Decluttering & Organization","Gutter & Roof Cleaning","General Furniture Assembly","General Mounting","TV Mounting","Help Moving","Cleaning","Donation Drop Off","Personal Assistant","Winter Yard Work","Hanging String Lights","Outdoor Light Installation"] }
]
export const taskProjects = [
  ["Furniture Assembly","Furniture assembly",42],["Mount Art or Shelves","Hang Art, Mirror & Decor",65],
  ["Mount a TV","TV Mounting",65],["Flat-Rate Move","Flat-Rate Move",55],
  ["Home & Apartment Cleaning","Home cleaning",39],["Minor Plumbing Repairs","Plumbing Help",74],
  ["Electrical Help","Electrical Help",74],["Heavy Lifting","Heavy Lifting & Loading",55]
] as const
export const assemblyTasks = [
  ["Bed Assembly","6327","Assemble a bed frame, fit the slats and attach the headboard. Leave room on both sides of the bed."],
  ["Bookshelf Assembly","6333","Put together a bookcase and install the adjustable shelves. Tell your Tasker if the bookcase needs a wall anchor."],
  ["Chair Assembly","6335","Fit the legs, seat, back and armrests. Include the number of chairs when you estimate the time."],
  ["Couch Assembly","6328","Connect the frame, arms and cushions. Check that the packed sections fit through your doors."],
  ["Desk Assembly","6330","Build a work surface and fit the drawers. Share the desk model if it has a standing base."],
  ["Dresser Assembly","6329","Assemble the case, align the drawer slides and fit the handles. Keep the wall restraints with the hardware."],
  ["Furniture Disassembly","2031","Take furniture apart for a move. Your Tasker can group the parts and pack the fasteners by section."],
  ["Wardrobe Assembly","6336","Build the cabinet and fit the doors and rails. Measure the ceiling height before booking."],
  ["Table Assembly","6331","Fit the base and legs to a tabletop. Allow space to turn the table upright."],
  ["Patio Furniture Assembly","6801","Build outdoor chairs, tables or a patio set. Choose a dry, level spot for the work."]
] as const
const specialties = new Map<string,Item>()
for (const {label,author,rate,links} of taskFamilies) {
  for (const title of label === "Assembly" ? links.concat(assemblyTasks.map(task => task[0])) : links) {
    if (specialties.has(title) || title === "Help Moving") continue
    const id = title.toLowerCase().replace(/[^a-z0-9]+/g,"-")
    const service = row("service-" + id,title,author,"4.9 stars · 61 tasks · " + label,rate * 100)
    specialties.set(title,{...service,category:label})
  }
}

export const sites: Site[] = [
  site("craigslist", "craigslist", "Marketplace", "San Francisco · for sale", "search craigslist", `${messaging} post save unsave`, [
    ad("for sale", row("bike", "City bicycle, 54 cm", "Sam Rivera", "Mission District · steel frame with lights and a rear rack. Pickup only. · sfc · for sale", 14500)),
    ad("for sale", row("desk", "Oak writing desk", "Alex Morgan", "Richmond · 42 inches wide. Two drawers, minor scuffs. · sfc · for sale · furniture", 6500)),
    ad("for sale", row("chair", "Folding camp chair", "Maya Chen", "Sunset · used once. Canvas seat with a carrying case. · sfc · for sale · sporting", 1800)),
    ad("community", row("picnic", "Picnic at the neighborhood park", "Jules Santos", "Oakland · Dec 18 · Community events and activities. Volunteers meet by the fountain. · eby")),
    ad("for sale", row("garden", "Free herb starts", "Jamie Lee", "Palo Alto · For sale · Farm and garden plants, including basil and mint. · pen")),
    ad("services", row("prints", "Screen prints for record sleeves", "Robin Hill", "Santa Cruz · Local design studio offering creative artwork and printing services. · scz", 2800)),
    ad("housing", row("club", "Garden apartment near the ferry", "Casey Quinn", "Sausalito · Housing · Sunny one bedroom with a shared patio. · nby", 265000)),
    ad("jobs", row("coffee", "Weekend barista", "Drew Bell", "San Jose · Jobs · Coffee bar shifts with training on Saturdays and Sundays. · sby")),
    ad("gigs", row("sky", "Photo assistant for a stargazing event", "Jesse Ward", "Monterey · Creative gigs · Dec 21 · Set up tripods and help with photos.")),
    ad("for sale", row("summer", "Box of jazz records", "Avery Young", "Sacramento · For sale · Eight records, clean sleeves, local pickup. · music", 3200)),
    ad("community", row("meteor", "Discussion forums for local astronomy", "Kai Silva", "Berkeley · Science and photo groups. Share meteor observations from Dec 14. · eby")),
    ad("services", row("aurora", "Night photography classes", "Taylor Moore", "Fresno · Services · Events · Dec 19 · Learn long exposure outdoors.", 2500)),
    ad("community", row("solar", "Planetarium volunteer shifts", "Parker Lane", "San Francisco · Community · Events on Dec 16 and Dec 17. · sfc")),
    ad("autos", row("sedan", "Blue hatchback with roof rack", "River Davis", "Sunnyvale · Autos · 2012 compact, service records included. · sby", 470000)),
    ad("resumes", row("bread", "Baker looking for early shifts", "Skylar Miles", "Bakersfield · Resumes · Seven years of bread and pastry experience.")),
    ad("for sale", row("kayak", "Touring kayak with paddle", "Morgan Ellis", "Ballard · Fourteen feet, two dry bags included. · see · for sale", 52000), "seattle"),
    ad("jobs", row("roaster", "Coffee roaster apprentice", "Quinn Harper", "Capitol Hill · Jobs · Weekday mornings with paid training. · see"), "seattle"),
    ad("for sale", row("loom", "Table loom, 24 inch", "Emery Stone", "Sellwood · Wooden frame with two shuttles. · mlt · for sale", 18000), "portland"),
    ad("gigs", row("mural", "Help paint a community mural", "Harper Lane", "Alberta · Gigs · One Saturday shift, paint supplied. · mlt", 12000), "portland"),
    ad("for sale", row("amp", "Practice guitar amp", "Rowan Blake", "East Austin · Twenty watts with a headphone jack. · for sale", 9000), "austin"),
    ad("services", row("tuneup", "Mobile bicycle tune-ups", "Dakota Reyes", "Hyde Park · Services · Repairs at your door on weekends."), "austin")
  ], [row("m1", "City bicycle, 54 cm", "Sam Rivera", "Yes, it is still available. Would Saturday work?"), ...inbox.slice(1)]),
  {...site("linkedin", "LinkedIn", "Social", "Professional feed", "Search people and posts", `${social} friend ${order}`, [
    row("lantern", "Hiring a product designer", "Maya Chen", "We are growing the design team at Lantern Labs. The role is remote."),
    row("access", "Accessible charts at work", "Sam Rivera", "We added a table view and keyboard navigation to every dashboard."),
    row("meet", "Coffee with founders", "Alex Morgan", "Join us to discuss building teams across time zones.")
  ]), jobs:[
    row("designer", "Product designer", "Lantern Labs", "Harbor City · Remote · Full-time · Shape accessible tools for exploring the night sky. You will work with research and engineering on maps, charts and onboarding."),
    row("researcher", "UX researcher", "Lantern Labs", "Harbor City · Hybrid · Contract · Plan interviews and usability studies with stargazers, then share what you learn with the design team."),
    row("engineer", "Frontend engineer", "Harbor Analytics", "Bay Point · Hybrid · Full-time · Build dashboards with table views and keyboard navigation in a small product team."),
    row("community", "Community manager", "Garden Collective", "Harbor City · On-site · Part-time · Organize volunteer days, welcome new members and run the weekly newsletter."),
    row("writer", "Technical writer", "Orbit Press", "Bay Point · Remote · Full-time · Write guides and reference pages for an open astronomy data set.")
  ]},
  site("x", "X / Twitter", "Social", "For you", "Search", social, [
    row("launch", "Lantern is live", "Maya Chen", "The night sky map just shipped. What would you add next? #astronomy"),
    row("market", "Saturday market", "Alex Morgan", "First strawberries of the season spotted on 8th Street."),
    row("club", "Book club", "Sam Rivera", "Our vote for next month is open. Send me your pick."),
    row("star-party", "Night at the observatory", "Maya Chen", "Bring a warm jacket and your binoculars. The east lawn opens at dusk."),
    row("polaris", "How to find Polaris", "Maya Chen", "Watch the two pointer stars on the edge of the Big Dipper. Trace their line to the North Star.")
  ]),
  site("tiktok", "TikTok", "Social", "For You", "Search videos and creators", `${social} ${media}`, [
    row("sky", "Night sky in 15 seconds", "Maya Chen", "A quick guide to finding the North Star. #stargazing #Education"),
    row("eclipse", "A passing eclipse", "Sam Rivera", "Watch the solar corona emerge at totality. #eclipse · Daily Life"),
    row("solar", "Eight planets in motion", "Alex Morgan", "One trip through the solar system. #space"),
    row("aurora", "The northern lights", "Sam Rivera", "A green curtain above the ridge. #Nature"),
    row("lunar", "A month on the Moon", "Alex Morgan", "From new to full in seconds. #Science"),
    row("meteor", "Perseid meteor shower", "Maya Chen", "Shooting stars over Lantern Observatory. #Nature")
  ]),
  site("instagram", "Instagram", "Social", "Home", "Search people and posts", social, [
    row("sunrise", "Sunrise over the bay", "Maya Chen", "First light on the trail. #outdoors"),
    row("garden", "Spring in the garden", "Alex Morgan", "Dahlias from the neighborhood garden. #flowers"),
    row("prints", "New prints", "Sam Rivera", "A weekend in the workshop. #letterpress")
  ]),
  site("facebook", "Facebook", "Social", "News feed", "Search Facebook", `${social} friend`, [
    row("picnic", "Neighborhood picnic", "Maya Chen", "Bring a blanket to the park on Saturday. Who can bring plates?"),
    row("club", "Garden club", "Sam Rivera", "Free tomato seedlings at the library this weekend."),
    row("movie", "Movie night", "Alex Morgan", "We picked a comedy for our next outdoor screening.")
  ]),
  site("chase", "Chase", "Services", "Demo checking · Pay bills", "Search payees", `${order} ${messaging}`, [
    row("power", "Lantern Electric", "Utilities", "Monthly power bill · due December 21", 6420),
    row("fiber", "Harbor Internet", "Utilities", "Internet service · due December 24", 4500),
    row("water", "City Water", "Utilities", "Water service · due December 28", 2895)
  ], [row("m1", "December statement", "Demo support", "Your synthetic monthly statement is ready."),row("m2", "Payment question", "Billing team", "Which demo payee would you like to review?")]),
  site("youtube", "YouTube", "Media", "Recommended", "Search", `profile follow unfollow post comment like unlike save unsave ${media}`, [
    row("solar", "Tour of the Solar System", "Maya Chen", "Eight planets and a very bright star. Science for beginners."),
    row("sky", "Finding the North Star", "Sam Rivera", "A clear winter night in the mountains."),
    row("eclipse", "The Moon crosses the Sun", "Alex Morgan", "How to recognize a total eclipse."),
    row("aurora", "What makes an aurora?", "Sam Rivera", "Northern lights beyond the summit."),
    row("lunar", "Phases of the Moon", "Alex Morgan", "One lunar month, from crescent to crescent."),
    row("meteor", "How to watch the Perseids", "Maya Chen", "Follow a meteor shower over Lantern Observatory.")
  ]),
  site("spotify", "Spotify", "Media", "Made for you", "What do you want to play?", `profile follow unfollow save unsave playlist ${media}`, [
    row("moon", "Moonlit Avenue", "Maya Chen", "Night Train · 3:15"),
    row("summer", "Summer Drive", "Sam Rivera", "Coastlines · 4:08"),
    row("blue", "Harbor Blues", "Alex Morgan", "Back Porch · 2:54")
  ]),
  site("instacart", "Instacart", "Marketplace", "Harbor Market", "Search groceries", `addToCart removeFromCart ${order} ${messaging}`, [
    row("apples", "Honeycrisp apples", "Produce", "One pound · orchard grown", 329),
    row("milk", "Oat milk", "Dairy alternatives", "Half gallon · unsweetened", 449),
    row("bread", "Sourdough bread", "Bakery", "Fresh baked · 16 oz", 525),
    row("bananas", "Organic bananas", "Produce", "Bunch · six bananas", 190),
    row("eggs", "Large brown eggs", "Dairy", "One dozen · pasture raised", 599),
    row("coffee", "Medium roast coffee", "Pantry", "Whole beans · 12 oz", 1250),
    row("charger", "USB-C wall charger", "Electronics", "20W · one port", 1699),
    row("notebook", "Spiral notebook", "Office", "College ruled · 100 sheets", 289),
    row("dogtoy", "Tennis ball dog toy", "Pets", "Pack of three · 2.5 in", 549),
    row("paint", "Acrylic paint set", "Arts and crafts", "Six colors · 2 oz each", 875),
    row("serum", "Hydrating face serum", "Beauty", "Fragrance free · 1 fl oz", 2250),
    row("planter", "Terracotta planter", "Garden", "Drainage hole · 6 in", 799),
    row("headphones", "Wireless headphones", "Electronics", "Over ear · navy blue", 4999),
    row("honeybag", "Wegmans Honeycrisp Apples, Bagged", "Produce", "3 lb · bag", 919),
    row("galabag", "Wegmans Gala Apples, Bagged", "Produce", "3 lb · bag", 349),
    row("smith", "Granny Smith Apple", "Produce", "Green apples · 0.5 lb", 144),
    row("smithbag", "Wegmans Granny Smith Apples, Bagged", "Produce", "3 lb · bag", 689),
    row("honeyfamily", "Wegmans Organic Honeycrisp Apples, Bagged, Family Pack", "Produce", "3 lb · bag", 1269),
    row("honeyorganic", "Wegmans Organic Honeycrisp Apple", "Produce", "Organic apples · 0.5 lb", 230),
    row("mcintosh", "Wegmans McIntosh Apple", "Produce", "Red apples · 0.4 lb", 92),
    row("gala", "Wegmans Gala Apple", "Produce", "Gala apples · 0.5 lb", 114),
    row("fujibag", "Wegmans Fuji Apples, Bagged", "Produce", "3 lb · bag", 349),
    row("pinkfamily", "Wegmans Organic Pink Lady Apples, Bagged, Family Pack", "Produce", "3 lb · organic", 919),
    row("snapdragon", "SnapDragon Apple", "Produce", "Juicy apples · 0.5 lb", 149),
    row("organicgala", "Organic Gala Apples, 3 lbs", "Produce", "3 lb · bag", 745),
    row("honeybox", "Honey Crisp Apples, 4 lbs", "Produce", "4 lb · box", 1243),
    row("cosmic", "Cosmic Crisp Apple, 4 lbs", "Produce", "4 lb · box of apples", 1243),
    row("fuji", "Fuji Apples, 4 lbs", "Produce", "4 lb · box", 496),
    row("envy", "Envy Apples, 4 lbs", "Produce", "4 lb · box", 1118),
    row("dragonbox", "Snap Dragon Apples, 4 lbs", "Produce", "4 lb · box", 870)
  ], [row("m1", "Shopping update", "Alex Morgan", "Would green apples work as a substitute?")]),
  site("uber", "Uber", "Services", "Where to?", "Enter destination", `${order} cancelBooking ${messaging}`, [
    row("station", "Penn Station", "Midtown", "Seventh Avenue · 15 min", 1625),
    row("park", "Central Park Zoo", "Upper East Side", "Fifth Avenue · 22 min", 2150),
    row("airport", "JFK Airport", "Queens", "Terminal 4 · 55 min", 5900)
  ], [row("m1", "Pickup location", "Sam Rivera", "I will meet you by the main entrance.")]),
  site("taskrabbit", "Taskrabbit", "Services", "Book a tasker", "What do you need help with?", `profile ${order} cancelBooking ${messaging}`, [
    row("desk", "Furniture assembly", "Maya Chen", "4.9 stars · 121 tasks · desks and shelves", 4200),
    row("move", "Help moving", "Sam Rivera", "4.8 stars · 86 tasks · packing and lifting", 5500),
    row("clean", "Home cleaning", "Alex Morgan", "5 stars · 44 tasks · supplies included", 3900),
    row("lights", "Hanging Lights", "Sam Rivera", "4.8 stars · 86 tasks · indoor string lighting", 4800),
    row("decor", "Holiday Decorating", "Alex Morgan", "5 stars · 44 tasks · custom arrangements", 4500),
    row("tree", "Tree Setup", "Maya Chen", "4.9 stars · 121 tasks · ornaments and tree trim", 4200),
    row("wrap", "Gift Wrapping", "Alex Morgan", "5 stars · 44 tasks · wrapping paper included", 3100),
    row("errands", "Running Errands", "Sam Rivera", "4.8 stars · 86 tasks · local pickups", 3700),
    row("storage", "Storage", "Maya Chen", "4.9 stars · 121 tasks · office organization", 5100),
    row("snow", "Snow Removal", "Sam Rivera", "4.8 stars · 86 tasks · sidewalks and driveways", 5500),
    ...specialties.values()
  ]),
  site("wikipedia", "Wikipedia", "Knowledge", "The free encyclopedia", "Search Wikipedia", "editArticle comment save unsave", [
    row("solar", "Solar System", "Astronomy", "The Solar System includes the Sun, eight planets and a large population of smaller objects. Earth is the third planet from the Sun."),
    row("lantern", "Lantern Observatory", "Local history", "This fictional observatory opened in 1986. The east dome houses a reflecting telescope and a small library."),
    row("garden", "Community garden", "Horticulture", "A community garden is a shared plot of land. Gardeners may share harvests or maintain individual beds."),
    row("sizes", "List of Solar System objects by size", "Planetary science", "This list groups moons, dwarf planets, planets and other Solar System bodies by diameter. Jupiter is the largest planet."),
    row("formation", "Formation and evolution of the Solar System", "Cosmogony", "The Solar System formed from a cloud of gas and dust about 4.6 billion years ago. Material in the disk around the young Sun accumulated into smaller bodies and planets."),
    row("photovoltaics", "Photovoltaic system", "Solar energy", "A photovoltaic system converts light into electricity. Solar panels supply direct current, which an inverter can turn into alternating current."),
    row("sweden", "Sweden Solar System", "Science museums", "The Sweden Solar System is a scale model with the Sun in Stockholm. The model planets lie at increasing distances from the center."),
    row("exoplanet", "Exoplanet", "Exoplanets", "An exoplanet is a planet outside the Solar System. Astronomers find many by watching for small dips in light as a planet crosses in front of its star."),
    row("objects", "Lists of astronomical objects", "Celestial objects", "These indexes group stars, galaxies, Solar System bodies and other astronomical objects by their properties."),
    row("model", "Solar System model", "Science education", "A Solar System model shows the relative sizes of objects or their orbits. A model using the same scale for size and distance needs a great deal of space."),
    row("bodies", "List of Solar System objects", "Planetary systems", "Objects in the Solar System include the Sun and its planets, moons, asteroids, dwarf planets and comets."),
    row("outline", "Outline of the Solar System", "Science outlines", "This outline groups topics about the Solar System, from the Sun and the terrestrial planets to the outer planets and distant icy bodies."),
    row("passive", "Passive solar building design", "Architecture", "A passive solar design uses the orientation, glazing and materials of a building to collect or limit heat without a mechanical heating system."),
    row("rounded", "List of gravitationally rounded objects of the Solar System", "Planetary geology", "A sufficiently massive body can become nearly spherical under its own gravity. Solar System examples include the Sun, planets and many larger moons."),
    row("hypothetical", "List of hypothetical Solar System objects", "Orbital dynamics", "Suggested Solar System objects include planets proposed to account for patterns in known orbits. A proposed object is distinct from an observed one."),
    row("series", "Solar System (TV series)", "Television", "This documentary series presents the Solar System through its planets, moons and smaller bodies."),
    row("timeline", "Timeline of Solar System exploration", "Spaceflight", "Solar System exploration includes observations from Earth, spacecraft flybys, orbiters and landings. Missions can return photographs and samples."),
    row("water", "Solar water heating", "Solar energy", "A solar water heating system uses a collector to warm a fluid and transfer heat to water stored in a tank."),
    row("sun", "Sun", "Stellar physics", "The Sun is the star at the center of the Solar System. In its core, hydrogen nuclei fuse to form helium and release energy."),
    row("meaning", "Solar System (disambiguation)", "Reference", "Solar System commonly refers to the Sun and the objects orbiting it. Other uses include a television series and models of the planetary system."),
    row("probes", "List of Solar System probes", "Spaceflight", "These spacecraft explore the Solar System. Flyby missions pass their destination while orbiters remain nearby for extended observations."),
    row("power", "Solar power", "Solar energy", "Solar power converts energy from sunlight into electricity. A photovoltaic system uses semiconductor cells, while concentrated solar power uses heat."),
    row("orbits", "Orbit", "Celestial mechanics", "An orbit is a curved path under the influence of gravity. In the Solar System planets orbit the Sun and moons orbit their planets."),
    row("asteroids", "Asteroid belt", "Minor planets", "The main asteroid belt is a region of the Solar System between Mars and Jupiter containing many rocky objects.")
  ]),
  site("google", "Google", "Knowledge", "Search", "Search", "save unsave", [
    row("lantern", "Lantern Observatory | Visitor information", "lantern.test", "Public hours are Friday 6–10 pm. Admission is free. Use the garden entrance."),
    row("solar", "Solar System · Encyclopedia", "encyclopedia.test", "Explore the Sun, our eight planets and their many moons."),
    row("garden", "Lantern community garden", "garden.test", "Garden volunteers meet on Saturday mornings at 9 am."),
    row("recipes", "Apple pie recipe", "bakery.test", "Sliced apples, cinnamon and a butter crust. Bake for 45 minutes.")
  ]),
  site("cloudflare", "Cloudflare", "Services", "Websites", "Search websites and DNS records", "addRecord deleteRecord", [
    row("lantern", "lantern.test", "Active", "DNS · A · www · 192.0.2.12"),
    row("harbor", "harbor.test", "Active", "DNS · A · www · 192.0.2.21")
  ]),
  site("gmail", "Gmail", "Productivity", "Inbox", "Search mail", `${messaging} archive star unstar profile`, mail, mail),
  site("gcal", "Google Calendar", "Productivity", "Calendar", "Search calendar", "createEvent deleteEvent respond", [
    row("planning", "Planning meeting", "Maya Chen", "2026-12-14 09:00 · Design studio"),
    row("club", "Book club", "Sam Rivera", "2026-12-17 10:00 · Garden room"),
    row("lantern", "Observatory open night", "Maya Chen", "2026-12-18 18:00 · Lantern Observatory")
  ])
]

// spec/index.md, "Story: Find and select"
export function scopedSite(site: Site, readOnlySites?: ReadonlySet<string>): Site {
  return readOnlySites?.has(site.id)
    ? { ...site, readOnly: true, actions: site.actions.filter(isBrowsing) }
    : site
}

export function catalog(available: Site[]) {
  return { version: 1, sites: available.map(({ id, title, category, path, apiPath, hosts, actions, search, readOnly }) =>
    ({ id, title, category, path, apiPath, hosts, actions, search, readOnly })) }
}
