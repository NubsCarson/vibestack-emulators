// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Participate on a site"
import type { Item } from "./catalog.ts"
import { graphic } from "./search.ts"
import { marked, playing, type Workspace } from "./workspace.ts"

type MusicPage = {
  state: Workspace["state"], tracks: Item[], results: Item[], search: string, home: string, readOnly: boolean
  form: (action: string, label: string, fields?: string, style?: string) => string
  thumbnail: (row: Item) => string
  esc: (text: string) => string
}

const icons = {
  browse:"M5 8V3h14v5M2 11h20l-2 10H4ZM10 15h4",
  expand:"M15 4 7 12l8 8",
  create:"M4 12h16M12 4v16",
  close:"M5 5l14 14M5 19 19 5",
  play:"M6 3v18l14-9Z",
  pause:"M5 4h5v16H5ZM14 4h5v16h-5Z",
  next:"M4 4v16l12-8Zm13 0h3v16h-3Z",
  previous:"M20 4v16L8 12ZM4 4h3v16H4Z",
  muted:"M2 9h4l5-4v14l-5-4H2Zm14 0 6 6m0-6-6 6",
  volume:"M2 9h4l5-4v14l-5-4H2Zm14-1q4 4 0 8m3-11q7 7 0 14",
  heart:"M12 21 3 12C-2 4 8 0 12 7c4-7 14-3 9 5Z",
  queue:"M4 4h16M4 10h16M4 16h8m3-2 6 4-6 4Z",
}
type Icon = keyof typeof icons
function icon(name: Icon) {
  const fill = ["heart","play","pause","next","previous"].includes(name)
  return '<svg role="presentation" aria-hidden="true" viewBox="0 0 24 24" width="22" height="22"><path fill="' +
    (fill ? "currentColor" : "none") + '" stroke="currentColor" stroke-width="' + (fill ? "0" : "2") +
    '" stroke-linejoin="round" stroke-linecap="round" d="' + icons[name] + '"/></svg>'
}
const glyphIcon = (name:Icon) => icon(name).replace('role="presentation"','class="e-101111-icon" role="img"')
const actionIcon = (name:Icon, label:string) => '<span class="e-101111-button__icon-wrapper">'+glyphIcon(name)+'</span><span class="sp-sr">'+label+'</span>'
const symbol = (markup: string, glyph: Icon, testId = "") => markup
  .replace("<button ",testId ? '<button data-testid="' + testId + '" ' : "<button ")
  .replace(/(<button [^>]*>)([^<]*)<\/button>/,(_,tag,text) => (tag.includes("aria-label=") ? tag : tag.slice(0,-1)+' aria-label="'+text+'">') + actionIcon(glyph,text) + "</button>")

export function music({ state:s, tracks, results, search, home, form, thumbnail, esc, readOnly }: MusicPage) {
  const hidden = (name: string, value: string) => '<input type="hidden" name="' + name + '" value="' + esc(value) + '">'
  const id = (row: Item) => hidden("item",row.id)
  const cover = (row: Item) => thumbnail(row).replace('class="art"','class="sp-art"')
  const open = (row: Item) => form("selectItem",row.title,id(row),"sp-track")
  const artist = (row: Item) => form("profile",row.author,id(row),"sp-artist")
  const selected = tracks.find(r => r.id === s.selected)
  const playback = s.history.findLast(e => e.kind === "play" || e.kind === "pause")
  const current = tracks.find(r => r.id === playback?.target) ?? selected ?? results[0] ?? tracks[0]
  const active = playing(s)
  const playlists = new Map<string,Set<string>>()
  for (const entry of s.history) {
    if (entry.kind !== "playlist") continue
    const items = playlists.get(entry.text) ?? new Set<string>()
    items.add(entry.target)
    playlists.set(entry.text,items)
  }
  const liked = tracks.filter(r => marked(s,r.id,"save"))
  const saved = (row: Item) => marked(s,row.id,"save")
    ? form("unsave","Unsave",id(row),"sp-save") : form("save","Save",id(row),"sp-save")
  function play(row: Item, mode = "track") {
    const running = active === row.id
    const operation = running ? "pause" : "play"
    const label = (running ? "Pause" : "Play") + (mode === "track" ? " "+row.title : "")
    return symbol(form(operation,label,id(row),"sp-play"),operation,mode === "rail" ? "control-button-playpause" : "play-button")
  }
  const title = (row: Item) => '<div class="sp-track-id">'+open(row)+artist(row)+"</div>"
  function rows(items: Item[], name: string) {
    if (!items.length) return '<p class="sp-hint">No matches. Try another search.</p>'
    return '<div class="sp-songs" role="grid" aria-label="'+esc(name)+'"><div role="presentation">'+items.map(row =>
      '<div role="row" data-testid="tracklist-row" data-song="'+esc(row.id)+'"><div role="gridcell">'+play(row)+'</div>'+
      '<div role="gridcell">'+cover(row)+title(row)+'</div><div role="gridcell">'+esc(row.body.split(" · ")[0])+'</div>'+
      '<div role="gridcell">'+saved(row)+'</div><div role="gridcell">'+esc(row.body.split(" · ")[1])+'</div></div>'
    ).join("")+'</div></div>'
  }
  const heading = (label: string) => '<h2>'+esc(label)+'</h2>'
  const caption = s.query ? '<p class="sp-hint" role="status">'+(results.length || "No")+(results.length === 1 ? ' result for “' : ' results for “')+esc(s.query)+'”</p>' : ""
  const primary = "encore-text-body-small-bold e-101111-legacy-button-primary e-101111-legacy-button"
  const label = (text:string) => '<span class="e-101111-button-primary__inner encore-inverted-light-set">'+text+'</span>'
  const create = 'type="button" data-local-dialog="new-playlist" aria-haspopup="dialog"'
  const launch = readOnly ? "" : '<button '+create+' class="sp-create" aria-label="Create">'+glyphIcon("create")+'<span class="sp-sr">Create</span></button>'
  const prompt = (title:string,description:string,action:string) =>
    '<section class="sp-prompt EbBfzmYEum9xEhH6q866"><div class="EaIdz8ZYv8opTmtxwP8x"><strong>'+title+'</strong><p>'+description+'</p></div>'+
    '<div class="U0Y62T7gqlhDF6jtZOfC">'+action+'</div></section>'
  const library = '<div id="Desktop_LeftSidebar_Id" class="nWqHVdNL4CdxyvxYNFI8"><nav class="sp-library BRNnyWqRD_oqVmH2UTfX" aria-label="Main">'+
    '<div class="yAneh8mS1FolwrgwEr9D U8pWs66XaNepy9_eLqLk"><div class="YourLibraryX z6ZLhF0EmhEF2bN197k5" tabindex="-1">'+
    '<div><header class="vIW_oVjcfW2KzDpj5qHV"><div class="tg1MSFmUTdWtiZkW106Q"><div class="HE9YEs5kM8WqAv4MjJi0">'+
    '<h1 class="e-101111-text encore-text-body-medium-bold encore-internal-color-text-base t_9GlwqvkieNLjuiLT1I">Your Library</h1></div>'+
    '<div class="xA7iFhIE3CdUBJNhLfwL">'+launch+'</div></div></header></div>'+
    '<div class="vLMuzMWTawpLFrIvDa9A"><div tabindex="-1"><div class="HD0PcaJoFMfKGzhl7jyq">'+
    (!readOnly && !playlists.size ? prompt("Create your first playlist","Choose a song to get started.",
      '<button '+create+' class="'+primary+'">'+label("Create playlist")+'</button>') : "")+
    prompt("Browse music podcasts","Read the story behind a song.",
      '<a href="#sp-podcasts" data-view="podcasts" class="'+primary+'">'+label("Browse podcasts")+'</a>')+
    '</div></div></div></div></div>'+
    '<div class="sp-library-items"><button type="button" data-view="liked" aria-label="Liked Songs"><span class="sp-heart">'+icon("heart")+'</span>'+
    '<span>Liked Songs<small>Playlist · '+liked.length+(liked.length === 1 ? " song" : " songs")+'</small></span></button>'+
    [...playlists].map(([name,items]) => {
      const first = tracks.find(row => items.has(row.id))!
      return form("search","Open playlist "+name,hidden("q",name),"sp-playlist").replace(/(<button [^>]*>)([^<]*)<\/button>/,(_,tag,label) =>
        tag.slice(0,-1)+' aria-label="'+label+'">'+cover(first)+'<span>'+esc(name)+'<small>Playlist · '+items.size+(items.size === 1 ? " song" : " songs")+'</small></span></button>')
    }).join("")+'</div>'+
    tracks.filter(row => marked(s,row.author,"follow")).map(row => '<div class="sp-followed">'+cover(row)+artist(row)+'</div>').join("")+'</nav></div>'

  function artwork(row: Item) {
    return form("selectItem","Open "+row.title,id(row),"sp-open").replace(/(<button [^>]*>)([^<]*)<\/button>/,
      (_,tag,label) => tag+thumbnail(row)+'<span class="sp-sr">'+label+'</span></button>')
  }
  function cards() {
    return heading("Made for you")+'<div class="sp-grid" role="grid" aria-label="Made for you"><div role="row">'+results.map(row =>
      '<div role="gridcell" data-song="'+esc(row.id)+'"><div class="sp-cover">'+artwork(row)+play(row)+'</div>'+title(row)+'</div>'
    ).join("")+'</div></div>'
  }
  const artists = '<ul class="sp-artists" role="list">'+results.map(row =>
    '<li data-song="'+esc(row.id)+'">'+form("profile",row.author,id(row),"sp-artist")
      .replace(/(<button [^>]*>)/,tag => tag+'<span aria-hidden="true">'+esc(row.author.split(" ").map(n => n[0]).join(""))+'</span>')+'</li>'
  ).join("")+'</ul>'
  function detail(row: Item, profile: boolean) {
    const follow = marked(s,row.author,"follow")
    const actions = profile ? form(follow ? "unfollow" : "follow",follow ? "Unfollow" : "Follow",id(row),"sp-save") : saved(row)
    const containing = [...playlists].filter(([,items]) => items.has(row.id))
    const add = form("playlist","Add to playlist",id(row)+'<label>Playlist name<input name="text" list="sp-names" maxlength="160" required placeholder="Enter a name"></label>'+
      '<datalist id="sp-names">'+[...playlists.keys()].map(name => '<option value="'+esc(name)+'"></option>').join("")+'</datalist>',"sp-add")
    return '<section class="sp-detail" data-song="'+esc(row.id)+'">'+thumbnail(row)+'<div><small>'+(profile ? "Artist" : "Song")+
      '</small><h1>'+esc(profile ? row.author : row.title)+'</h1>'+(profile ? "" : artist(row)+'<p>'+esc(row.body)+'</p>')+
      '<div class="sp-actions">'+play(row,"detail")+actions+'</div></div></section>'+
      (profile ? heading("Popular")+rows(tracks.filter(item => item.author === row.author),"Popular songs")
        : containing.map(([name]) => '<p>In playlist · '+esc(name)+'</p>').join("")+add+
          heading("More songs")+rows(tracks.filter(item => item.id !== row.id),"More songs"))
  }
  const playlist = playlists.get(s.query)
  const discover = selected ? detail(selected,s.view === "profile")
    : playlist ? heading(s.query)+rows(tracks.filter(r => playlist.has(r.id)),"Playlist songs")
    : s.query ? heading("Songs")+rows(results,"Search results") : cards()+heading("Popular artists")+artists
  const filters = selected ? form("search",s.query ? "Back to results" : "All songs",hidden("q",s.query),"sp-back") :
    '<div role="group" class="sp-tabs" aria-label="Browse">'+[["discover","All"],["songs","Songs"],["artists","Artists"]].map(([view,label]) =>
      '<button type="button" data-view="'+view+'" aria-pressed="'+(view === "discover")+'">'+label+'</button>'
    ).join("")+'</div>'
  const panel = (view: string, content: string) => '<section data-panel="'+view+'" id="sp-'+view+'" tabindex="-1"'+(view === "discover" ? "" : " hidden")+'>'+content+'</section>'
  const browse = heading("Browse all")+'<div class="sp-browse"><button type="button" data-view="podcasts">Podcasts</button>'+
    '<button type="button" data-view="liked">Saved songs</button><button type="button" data-view="queue">Play queue</button></div>'+rows(tracks,"All tracks")
  const notes: Record<string,string> = {
    moon:"The last train gave me the rhythm. I tapped it out on the window and sang the melody into my phone before my stop.",
    summer:"I wrote the chorus in a parked car. Every time a wave broke on the shore I left a beat of silence.",
    blue:"There was a loose board in the porch. I kept its creak in the recording and played a bass line around it."
  }
  const podcasts = heading("Podcasts")+'<p class="sp-hint">Behind the track · Episode transcripts and 8-second song previews</p>'+
    tracks.map((row,i) => '<details class="sp-episode"><summary>Episode '+(i+1)+' · '+esc(row.title)+'</summary>'+
      '<p>'+esc(row.author)+' said, “'+esc(notes[row.id] ?? row.body)+'”</p><div class="sp-actions">'+play(row)+artist(row)+'</div></details>').join("")
  const index = tracks.indexOf(current)
  const jump = (offset: number, name: "previous" | "next") => symbol(form("play",name === "next" ? "Next" : "Previous",
    id(tracks[(index+offset+tracks.length)%tracks.length]),"sp-skip"),name,"control-button-skip-"+(offset < 0 ? "back" : "forward"))
  const player = readOnly ? "" : '<section class="sp-rail" aria-label="Media player" data-testid="now-playing-bar" data-track="'+esc(current.id)+'" data-started="'+Boolean(playback)+'">'+
    '<div class="sp-now">'+cover(current)+'<div><span role="status">'+(active ? "Now playing" : playback ? "Paused" : "Ready to play")+
    '</span>'+title(current)+'</div></div><div class="sp-center" aria-label="Player controls" data-testid="player-controls"><div class="sp-transport" data-testid="general-controls">'+jump(-1,"previous")+play(current,"rail")+jump(1,"next")+
    '</div><div class="sp-time"><output data-clock>0:00</output><input type="range" aria-label="Playback position" min="0" max="8" step="0.01" value="0"'+
    (active ? "" : " disabled")+'><span>0:08</span></div></div><div class="sp-output">'+
    '<button type="button" aria-label="Queue" data-view="queue">'+icon("queue")+'<span class="sp-sr">Queue</span></button>'+
    (active ? '<audio autoplay muted loop preload="auto" aria-label="Local audio preview" src="/media/'+esc(active)+'.ogg"></audio>'+
      '<button type="button" data-mute aria-label="Unmute" data-testid="volume-bar-toggle-mute-button">'+icon("muted")+icon("volume")+'<span class="sp-sr">Unmute</span></button>'+
      '<input type="range" min="0" max="100" value="0" aria-label="Volume">' : '<span>8s preview</span>')+'</div></section>'
  const start = selected ?? current
  const dialog = readOnly ? "" : '<dialog class="sp-dialog" id="new-playlist" aria-labelledby="sp-create-heading"><header><h2 id="sp-create-heading">Create playlist</h2>'+
    '<button type="button" data-close-dialog aria-label="Close">'+icon("close")+'<span class="sp-sr">Close</span></button></header>'+
    form("playlist","Create playlist",'<label>Playlist name<input name="text" maxlength="160" required placeholder="My playlist"></label>'+
      '<label>First song<select name="item">'+tracks.map(row =>
        '<option value="'+esc(row.id)+'"'+(row.id === start.id ? " selected" : "")+'>'+esc(row.title)+'</option>').join("")+'</select></label>',"sp-create-form")+'</dialog>'
  const mark = (name: string) => '<span class="e-101111-button__icon-wrapper">'+graphic("spotify-"+name)+'</span>'
  const homeButton = home.slice(home.indexOf("<button"),home.indexOf("</button>")+9)
  const homeCommand = home.replace("<form ",'<form hidden id="sp-home" ').replace(homeButton,"")
  const shortcut = homeButton.replace("<button ",'<button form="sp-home" ').replace(">Home</button>",() => ">"+mark("home")+'<span class="sp-sr">Home</span></button>')
  const side = '<div class="sp-side"><div class="L7axY6UmnjtUGsVK5bn0"><button class="sp-expand" type="button" aria-controls="sp-now-panel" aria-expanded="false" aria-label="Show Now Playing view">'+
    actionIcon("expand","Show Now Playing view")+'</button></div>'+
    '<section id="sp-now-panel" hidden><h2>Now Playing</h2>'+cover(current)+title(current)+'<p class="sp-hint">'+esc(current.body)+'</p>'+
    '<div class="sp-actions">'+play(current)+saved(current)+'</div></section></div>'
  const trailing = '<div class="e-101111-form-input-icon__icon e-101111-form-input-icon__icon--trailing">'+
    '<button type="button" data-testid="clear-button" aria-label="Clear search field"'+(s.query ? "" : " hidden")+'>'+actionIcon("close","Clear search field")+'</button>'+
    '<div class="IRoFtQPfYybnsl5DpVjw"><button type="button" aria-label="Browse" data-testid="browse-button" data-view="browse" aria-controls="sp-browse">'+
    actionIcon("browse","Browse")+'</button></div></div>'
  const find = search.replace("</form>",trailing+"</form>").replace(">Search</button>",() => ">"+mark("search")+'<span class="sp-sr">Search</span></button>')
  return '<div id="main" class="sp-app"><div class="Root global-nav centered-layout" data-testid="root"><div class="PbMBx95owTmQYYdfnp3j">'+
    '<div id="global-nav-bar" data-testid="global-nav-bar" class="sp-header EmXZMILXH0bP7U461Va6 _DcYszEgDV5s7JPGo0gQ NwW7HCOazJ4_FZbHInHd FyyrQRrOaAFNukXPE6sg">'+
    '<a href="#results" class="e-101111-skip-link encore-inverted-set"><div class="e-101111-skip-link__text">Skip to main content</div></a>'+
    '<div class="JY1SfrZ5HSbcPdHjWdF3"><a class="q0FidAZWryX6_3wcKwT4" href="#results" aria-label="Spotify" title="Jump to music">'+graphic("spotify")+'</a></div>'+homeCommand+
    '<div role="navigation" aria-label="Workspace" class="gfH6yDykeeiL1y60Qzof"><div class="q6Ktr6tnG7LD6lULs88i">'+shortcut+
    '<div class="wk0RNS94VA7q0Pp4Y55Z">'+find+'</div></div></div><div class="sp-account">'+form("signOut","Sign out")+form("reset","Reset run")+'</div></div>'+
    '<div class="sp-layout">'+library+'<div class="sp-content" tabindex="-1" id="results">'+filters+caption+
    panel("discover",discover)+panel("liked",heading("Liked Songs")+(liked.length ? rows(liked,"Liked Songs") : '<p class="sp-hint">Save a song to find it here.</p>'))+
    panel("queue",heading("Queue")+rows(tracks.slice(index).concat(tracks.slice(0,index)),"Play queue"))+
    (selected ? "" : panel("songs",heading("Songs")+rows(results,"Songs"))+panel("artists",heading("Artists")+artists))+
    panel("browse",browse)+panel("podcasts",podcasts)+'</div>'+side+'</div>'+player+dialog+'</div></div></div>'
}
