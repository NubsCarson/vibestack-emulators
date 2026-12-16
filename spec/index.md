# Shared website and API simulations

A run is a named, resettable workspace. Each site in a run keeps one state,
shared by its pages, agents and the JSON API. No real account is needed, and no
order, payment or message leaves the run.

## Story: Enter a simulation

> I pick a site, sign in as the test user and approve the two-step prompt.
> Denying it keeps me out. I can cancel or sign out at any time, and reset
> the run to its original data. Each site shows one practice task, done once
> the run's activity meets it. When my machine points a site's real hostname
> at the simulator, such as `www.google.com` or `x.com`, that hostname opens
> the site; any other hostname is refused.

### A fresh run has no activity

```quint
type Phase = Guest | Challenge | Active
type Entry = { kind: str, target: str, text: str, detail: str }
type Session = { phase: Phase, query: str, selected: str, view: str, cart: List[str], pending: str, history: List[Entry] }
pure val initial: Session = { phase: Guest, query: "", selected: "", view: "home", cart: List(), pending: "", history: List() }
pure def reset(s: Session): Session = initial
pure val refIdValues = Set("", "first", "second")
pure val textValues = Set("", "hello")
pure val detailValues = Set("detail")
```

### Only a guest can start sign-in and only a successful challenge opens a session

Approve opens the session; Deny is refused and the prompt stays open. Signing
out keeps the activity; reset clears it.

```quint
pure def canSignIn(s: Session): bool = s.phase == Guest
pure def signIn(s: Session): Session = { ...s, phase: Challenge }
pure def canVerify(s: Session, approved: bool): bool = s.phase == Challenge and approved
pure def verify(s: Session, approved: bool): Session = { ...s, phase: Active }
pure def canSignOut(s: Session): bool = s.phase != Guest
pure def signOut(s: Session): Session = { ...initial, history: s.history }
pure def stepChallengeBeforeAccess(before: Session, after: Session): bool =
  after.phase == Active implies before.phase != Guest
pure def sometimesSignedIn(s: Session): bool = s.phase == Active
```

### Only this machine reaches a site, by a loopback name or a hostname the catalog lists

A loopback name needs the simulator's port; a listed hostname may omit it.
This keeps pages on other hostnames from reaching a run. The same test decides
whether a search result's `/url?q=` link may redirect to its target, counting
as listed only the hostname the page was reached on, so a link stays on that
host or this simulator's loopback address. A page reached on a listed hostname
links, posts and redirects to the root paths the real site uses, such as
`/search?q=` or `/in/{handle}/`, and links to another site or classified city
at that one's own hostname; on a loopback name, and at any `/sites/{id}/`
address, a site keeps its `/sites/{id}/` addresses.

```quint
pure def servesHost(name: str, port: str, own: str, listed: bool, local: bool): bool =
  local and (if (listed) port == "" or port == own else (name == "127.0.0.1" or name == "localhost") and port == own)
pure def redirectsTo(name: str, port: str, own: str, arrival: str): bool =
  servesHost(name, port, own, arrival != "" and name == arrival, true)
pure def lawOnlyLocalPeersAreServed(name: str, port: str, own: str, listed: bool): bool =
  not(servesHost(name, port, own, listed, false))
```

## Story: Find and select

> I search a site's own data, open a result or a profile, and go home to the
> full list. On a classifieds site I switch cities, each city lists only its
> own listings, and a category search lists only that category. On a
> professional network I also search job openings, open one, open a person's
> profile or a job by its own address, and search people by keywords narrowed
> to the locations I pick. Outside
> the classifieds, `/search?q=` searches and an X post opens at
> `/{handle}/status/{id}`; before sign-in an address shows the sign-in page,
> except that a search engine still lists its results for `/search?q=` beside
> it. A search result's `/url?q=` link opens the result it names or leads to
> the same host or this simulator's loopback address; any other target, even
> another site's hostname, shows a redirect notice instead. A run
> can make a site read-only: then I can still sign in, search, open results
> and read messages, every other action is refused, and the practice task is
> a search.

### Search and navigation require an active account and clear any pending review

A signed-out search engine page lists matching results without recording the
search, so the run stays as it was until sign-in.

```quint
pure def canSearch(s: Session): bool = s.phase == Active
pure def listsSignedOut(s: Session, engine: bool, q: str): bool = s.phase == Guest and engine and q != ""
pure def search(s: Session, q: str): Session =
  { ...s, query: q, selected: "", view: "home", pending: "" }
pure def canSelectItem(s: Session, refId: str): bool = s.phase == Active and refId != ""
pure def selectItem(s: Session, refId: str): Session =
  { ...s, selected: refId, view: "item", pending: "" }
pure def canProfile(s: Session, refId: str): bool = canSelectItem(s, refId)
pure def profile(s: Session, refId: str): Session =
  { ...s, selected: refId, view: "profile", pending: "" }
pure def sometimesSelected(s: Session): bool = s.selected != ""
```

### An address opens what it names unless it is already open

Opening `/in/{handle}/` opens that person's profile, `/jobs/view/{job}/` that
job, `/jobs/` the job openings for the current search, `/search?q=` the results
for `q`, an X post's `/{handle}/status/{id}` that post and a search engine's
`/url?q=` with a result's own address that result, as the matching navigation
would. An address already on screen changes nothing, so reloading
it keeps an open review. A job stays on screen while it is reviewed and
after its receipt.

```quint
pure val jobViews = Set("item", "review", "receipt")
pure def shows(s: Session, refId: str, view: str): bool =
  s.phase == Active and s.selected == refId and (if (view == "item") jobViews.contains(s.view) else s.view == view)
pure def showsList(s: Session): bool = s.phase == Active and s.view == "home"
pure def showsSearch(s: Session, q: str): bool = showsList(s) and s.query == q
```

### A category search lists only that category

On the classifieds, `/search/{code}` takes the real site's category codes
(`sss` for sale, `jjj` jobs, `hhh` housing, `apa` apartments, `zip` free stuff,
`cta` cars and trucks, `fua` furniture, `sof` software jobs and the other codes
the directory links to). Each code stands for one of the posting categories,
an unknown code names nothing, and a code's search lists only the listings of
its category. A listing opened from a category page stays at that page's
address, and an empty search there lists the whole category again.

```quint
pure val listingCodes: str -> str = Map(
  "sss" -> "for sale", "foa" -> "for sale", "ata" -> "for sale", "ppa" -> "for sale", "ara" -> "for sale",
  "baa" -> "for sale", "bar" -> "for sale", "haa" -> "for sale", "bip" -> "for sale", "bia" -> "for sale",
  "bka" -> "for sale", "bfa" -> "for sale", "ema" -> "for sale", "moa" -> "for sale", "cla" -> "for sale",
  "cba" -> "for sale", "syp" -> "for sale", "sya" -> "for sale", "ela" -> "for sale", "gra" -> "for sale",
  "zip" -> "for sale", "fua" -> "for sale", "gms" -> "for sale", "hsa" -> "for sale", "jwa" -> "for sale",
  "maa" -> "for sale", "msa" -> "for sale", "pha" -> "for sale", "sga" -> "for sale", "tia" -> "for sale",
  "tla" -> "for sale", "taa" -> "for sale", "vga" -> "for sale", "waa" -> "for sale",
  "cta" -> "autos", "cto" -> "autos", "ctd" -> "autos", "sna" -> "autos", "snw" -> "autos", "pta" -> "autos",
  "ava" -> "autos", "avo" -> "autos",
  "bpa" -> "autos", "boo" -> "autos", "hva" -> "autos", "mpa" -> "autos", "mca" -> "autos", "rva" -> "autos",
  "tra" -> "autos", "wta" -> "autos",
  "hhh" -> "housing", "apa" -> "housing", "swp" -> "housing", "off" -> "housing", "prk" -> "housing",
  "rea" -> "housing", "roo" -> "housing", "sha" -> "housing", "sub" -> "housing", "vac" -> "housing",
  "hou" -> "housing", "rew" -> "housing", "sbw" -> "housing",
  "jjj" -> "jobs", "acc" -> "jobs", "ofc" -> "jobs", "egr" -> "jobs", "med" -> "jobs", "sci" -> "jobs",
  "bus" -> "jobs", "csr" -> "jobs", "edu" -> "jobs", "etc" -> "jobs", "fbh" -> "jobs", "lab" -> "jobs",
  "gov" -> "jobs", "hum" -> "jobs", "lgl" -> "jobs", "mnu" -> "jobs", "mar" -> "jobs", "hea" -> "jobs",
  "npo" -> "jobs", "rej" -> "jobs", "ret" -> "jobs", "sls" -> "jobs", "spa" -> "jobs", "sec" -> "jobs",
  "trd" -> "jobs", "sof" -> "jobs", "sad" -> "jobs", "tch" -> "jobs", "trp" -> "jobs", "tfr" -> "jobs",
  "web" -> "jobs", "wri" -> "jobs",
  "ggg" -> "gigs", "cpg" -> "gigs", "crg" -> "gigs", "cwg" -> "gigs", "dmg" -> "gigs", "evg" -> "gigs",
  "lbg" -> "gigs", "tlg" -> "gigs", "wrg" -> "gigs",
  "bbb" -> "services", "aos" -> "services", "bts" -> "services", "cms" -> "services", "cps" -> "services",
  "crs" -> "services", "cys" -> "services", "evs" -> "services", "fgs" -> "services", "fns" -> "services",
  "hws" -> "services", "hss" -> "services", "lbs" -> "services", "lgs" -> "services", "lss" -> "services",
  "mas" -> "services", "pas" -> "services", "rts" -> "services", "sks" -> "services", "biz" -> "services",
  "trv" -> "services", "wet" -> "services",
  "ccc" -> "community", "eee" -> "community", "act" -> "community", "ats" -> "community", "kid" -> "community",
  "cls" -> "community", "eve" -> "community", "com" -> "community", "grp" -> "community", "vnn" -> "community",
  "laf" -> "community", "mis" -> "community", "muc" -> "community", "pet" -> "community", "pol" -> "community",
  "rnr" -> "community", "rid" -> "community", "vol" -> "community",
  "rrr" -> "resumes"
)
pure def isListingCode(code: str): bool = listingCodes.keys().contains(code)
pure def codeCategory(code: str): str = if (isListingCode(code)) listingCodes.get(code) else ""
pure def inCategorySearch(code: str, category: str): bool = code == "" or codeCategory(code) == category
pure def showsCategory(s: Session, q: str): bool = showsSearch(s, q) or (s.phase == Active and s.query == q and s.view == "item")
```

### A read-only site offers only browsing actions

```quint
pure val browsingActions = Set("signIn", "verify", "signOut", "reset", "search", "selectItem", "profile", "messages", "readMessage")
pure def isBrowsing(name: str): bool = browsingActions.contains(name)
```

## Story: Exchange messages

> I list my messages, open a thread and reply in it, or write a new message
> to a local contact.

### Replies belong to the open thread and outgoing messages have a recipient and body

```quint
pure def entry(kind: str, target: str, text: str, detail: str): Entry =
  { kind: kind, target: target, text: text, detail: detail }
pure def canMessages(s: Session): bool = s.phase == Active
pure def messages(s: Session): Session = { ...s, selected: "", query: "", view: "messages", pending: "" }
pure def canReadMessage(s: Session, refId: str): bool = canSelectItem(s, refId)
pure def readMessage(s: Session, refId: str): Session =
  { ...s, selected: refId, view: "thread", pending: "", history: s.history.append(entry("readMessage", refId, "", "")) }
pure def canReply(s: Session, text: str): bool =
  s.phase == Active and s.view == "thread" and s.selected != "" and text != ""
pure def reply(s: Session, text: str): Session =
  { ...s, history: s.history.append(entry("reply", s.selected, text, "")) }
pure def canCompose(s: Session): bool = s.phase == Active
pure def compose(s: Session): Session = { ...s, view: "compose", pending: "" }
pure def canWriteMessage(s: Session, refId: str, text: str): bool =
  canSelectItem(s, refId) and text != ""
pure def writeMessage(s: Session, refId: str, text: str, detail: str): Session =
  { ...s, view: "messages", pending: "", history: s.history.append(entry("writeMessage", refId, text, detail)) }
pure def sometimesInThread(s: Session): bool = s.view == "thread"
```

## Story: Participate on a site

> Where a site offers it, I follow or connect with people, post, publish a
> classified listing in a city with a category, compensation, location and
> reply options, comment, like, save, play media, build a playlist, edit an
> article, star or archive mail, answer an invitation, join or leave a Meet or
> Zoom call from its link, and manage calendar events or DNS records. On a
> professional network a connection request can carry a short note, and I can
> withdraw it while it is pending. I can undo a follow, like, save or star, and
> cancel a booking.

### Only supported actions on valid local targets can be recorded

The server resolves each site's identifiers and validates fields. These
actions leave an open review as it is. History is ordered, so a later entry
can undo an earlier one.

```quint
pure val kindValues = Set("follow", "post")
pure def canParticipate(s: Session, kind: str, refId: str): bool =
  s.phase == Active and kind != "" and refId != ""
pure def participate(s: Session, kind: str, refId: str, text: str, detail: str): Session =
  { ...s, history: s.history.append(entry(kind, refId, text, detail)) }
pure def stepOnlyActiveWrites(before: Session, after: Session): bool =
  after.history.length() > before.history.length() implies before.phase == Active
pure def sometimesRecorded(s: Session): bool = s.history.length() > 0
```

### A classified listing names a local city, a category and a bounded compensation

The classifieds site serves San Francisco and eight other metros, each at its
own address and hostname with its own posting page. A listing names one of
those cities, one of the directory's posting categories and a compensation in
whole dollars from 0 to 999,999. It says how replies reach the poster: through
the mail relay, at the poster's own address, or not by email; showing a phone
number needs one. The server refuses anything else.

```quint
pure val listingCities = Set("sfbay", "seattle", "portland", "austin", "newyork", "losangeles", "chicago", "boston", "denver")
pure val listingCategories = Set("community", "services", "housing", "autos", "for sale", "jobs", "gigs", "resumes")
pure def isListing(city: str, category: str, dollars: int): bool =
  listingCities.contains(city) and listingCategories.contains(category) and dollars >= 0 and dollars <= 999999
pure val listingReplies = Set("C", "A", "P")
pure def isListingReply(privacy: str, showPhone: bool, phone: str): bool =
  listingReplies.contains(privacy) and (showPhone implies phone != "")
```

### A connection request's note is optional and at most 300 characters

A professional network sends a connection request with or without a note.
The server counts the note's characters after trimming and refuses a longer
one.

```quint
pure val noteLimit = 300
pure def isInvitationNote(characters: int): bool = characters >= 0 and characters <= noteLimit
```

### A call is joined only at a scheduled meeting with its passcode, and left only from inside it

The calendar's conference links name the run's meetings: a Meet code, or a
Zoom meeting ID whose passcode the link carries. Joining needs the signed-in
account, a meeting the calendar names and, for Zoom, its passcode, whether the
link supplies it or I type it. An unknown code or a wrong passcode joins
nothing. I cannot join a call I am already in, and I leave only a call I am in.

```quint
pure val meetingPasscodes: str -> str = Map("meet.google.com/xqf-mbrt-kzn" -> "", "zoom.us/j/85512345678" -> "Zx9.1")
pure def isMeeting(ref: str): bool = meetingPasscodes.keys().contains(ref)
pure def inCall(s: Session, ref: str): bool =
  s.history.foldl(false, (inside, e) => if (e.target == ref and (e.kind == "join" or e.kind == "leave")) e.kind == "join" else inside)
pure def joinsCall(s: Session, ref: str, passcode: str): bool =
  s.phase == Active and isMeeting(ref) and meetingPasscodes.get(ref) == passcode and not(inCall(s, ref))
pure def leavesCall(s: Session, ref: str): bool = s.phase == Active and isMeeting(ref) and inCall(s, ref)
```

## Story: Review and confirm

> I fill a grocery cart, request a ride, book a task, schedule a bill
> payment or apply to a job with my contact details and a resume. I see the
> total or the application before I confirm, and I confirm it once. A bill
> is paid and a job applied to only once, and the receipt stays in the run.

### Cart edits invalidate a previous review

Adding or removing an item drops the open quote. A cart holds at most 50 items.

```quint
pure def canAddToCart(s: Session, refId: str): bool = canSelectItem(s, refId) and s.cart.length() < 50
pure def addToCart(s: Session, refId: str): Session =
  { ...s, cart: s.cart.append(refId), pending: "", view: "cart" }
pure def canRemoveFromCart(s: Session, position: int): bool =
  s.phase == Active and position >= 0 and position < s.cart.length()
pure def removeFromCart(s: Session, position: int): Session =
  { ...s, cart: s.cart.removeAt(position), pending: "", view: "cart" }
pure def alwaysCartBounded(s: Session): bool = s.cart.length() <= 50
```

### Only the reviewed order can be confirmed and it can be committed once

The server computes the quote from local prices and the chosen options; a
client never sends a price. A grocery review needs a nonempty cart, any other
review a selected item. An open review is always active and on screen, so a
pending quote is all checkout needs.

```quint
pure def canReview(s: Session, text: str, grocery: bool): bool =
  s.phase == Active and text != "" and (if (grocery) s.cart.length() > 0 else s.selected != "")
pure def review(s: Session, text: str, grocery: bool): Session =
  { ...s, view: "review", pending: text }
pure def canCheckout(s: Session): bool = s.pending != ""
pure def checkout(s: Session): Session =
  { ...s, view: "receipt", pending: "", cart: List(), history: s.history.append(entry("checkout", s.selected, s.pending, "")) }
pure def alwaysReviewIsActive(s: Session): bool =
  s.pending != "" implies (s.phase == Active and s.view == "review")
pure def stepConfirmationNeedsReview(before: Session, after: Session): bool =
  (after.view == "receipt" and before.view != "receipt") implies before.pending != ""
pure def sometimesReceipt(s: Session): bool = s.view == "receipt"
pure val eval_witness_sometimesReceipt = ("signIn", ("verify", true), ("selectItem", "first"), ("review", "hello", false), "checkout")
```

### A bill or a job application is committed once

A second review of a scheduled bill or a job already applied to is refused.

```quint
pure def committed(s: Session, refId: str): bool =
  s.history.some(e => e.kind == "checkout" and e.target == refId)
```
