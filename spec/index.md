# Shared website and API simulations

A run names a synthetic workspace. Each site in a run has one state shared by
browser forms, agents and the JSON API. No operation requires a real account,
places an external order or sends a message outside the simulation.

## Story: Enter a simulation

> I can pick a site from a directory, use a training account, complete a
> simulated second factor, then sign out or restore the original fixtures.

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

## Story: Find and select

> I can search a site's own fixtures, open a result, inspect a profile and
> return to the full list.

### Search and navigation require an active account and clear any pending review

```quint
pure def canSearch(s: Session): bool = s.phase == Active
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

## Story: Exchange messages

> I can list messages, open a thread, reply in that thread or compose a new
> message addressed to a local recipient.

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

> I can follow a creator, send a connection request, publish, comment, save,
> play media, edit a page or manage calendar events and DNS records when the
> site offers the corresponding action.

### Only supported actions on valid local targets can be recorded

The HTTP boundary resolves site-specific identifiers and validates fields.
The machine keeps an ordered history so a later action can undo an earlier one.

```quint
pure val kindValues = Set("follow", "post")
pure def canParticipate(s: Session, kind: str, refId: str): bool =
  s.phase == Active and kind != "" and refId != ""
pure def participate(s: Session, kind: str, refId: str, text: str, detail: str): Session =
  { ...s, pending: "", history: s.history.append(entry(kind, refId, text, detail)) }
pure def stepOnlyActiveWrites(before: Session, after: Session): bool =
  after.history.length() > before.history.length() implies before.phase == Active
pure def sometimesRecorded(s: Session): bool = s.history.length() > 0
```

## Story: Review and confirm

> I can change a grocery cart, request a ride, book a task or simulate a
> bill payment. I see the details before committing a local receipt.

### Cart edits invalidate a previous review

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

The server prepares the quote from local prices and validated options.
A grocery review requires a nonempty cart. No client can submit a price.

```quint
pure def canReview(s: Session, text: str, grocery: bool): bool =
  s.phase == Active and text != "" and (if (grocery) s.cart.length() > 0 else s.selected != "")
pure def review(s: Session, text: str, grocery: bool): Session =
  { ...s, view: "review", pending: text }
pure def canCheckout(s: Session): bool = s.phase == Active and s.view == "review" and s.pending != ""
pure def checkout(s: Session): Session =
  { ...s, view: "receipt", pending: "", cart: List(), history: s.history.append(entry("checkout", s.selected, s.pending, "")) }
pure def alwaysReviewIsActive(s: Session): bool =
  s.pending != "" implies (s.phase == Active and s.view == "review")
pure def stepConfirmationNeedsReview(before: Session, after: Session): bool =
  (after.view == "receipt" and before.view != "receipt") implies before.pending != ""
pure def sometimesReceipt(s: Session): bool = s.view == "receipt"
pure val eval_witness_sometimesReceipt = ("signIn", ("verify", true), ("selectItem", "first"), ("review", "hello", false), "checkout")
```
