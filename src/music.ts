// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Participate on a site"
import type { Item } from "./catalog.ts"
import { graphic } from "./search.ts"
import { marked, playing, type Workspace } from "./workspace.ts"
import { icon, iconize, tip, type IconName } from "./ui.ts"

type MusicPage = {
  state: Workspace["state"], tracks: Item[], results: Item[], search: string, home: string, query: string, readOnly: boolean, flash: string
  form: (action: string, label: string, fields?: string, style?: string) => string
  thumbnail: (row: Item) => string
  esc: (text: string) => string
}

const svg = (name: IconName, extra = "") => icon(name).replace('class="icon"','class="e-101111-icon'+extra+'" role="img"')
const wrap = (markup: string) => '<span class="e-101111-button__icon-wrapper">'+markup+'</span>'
const wrapped = (name: IconName) => wrap(svg(name))
const tertiary = (size: "small" | "medium", spacing = "") =>
  "e-101111-legacy-button e-101111-legacy-button-tertiary e-101111-overflow-wrap-anywhere e-101111-button-tertiary--icon-only-"+size+
  " e-101111-button-tertiary--icon-only"+spacing+" e-101111-button-tertiary--text-subdued encore-internal-color-text-subdued"
const small = tertiary("small")
const condensed = tertiary("medium"," e-101111-button-tertiary--condensed-all")
const modeIcon = (paths: string[]) => wrap('<svg role="img" class="e-101111-icon" aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round">'+
  paths.map(path => '<path d="'+path+'"/>').join("")+'</svg>')
const named = (tag: string, label: string) => tag.includes("aria-label=") ? tag.slice(0,-1)+' title="'+label+'">' : tag.slice(0,-1)+' aria-label="'+label+'" title="'+label+'">'
const symbol = (markup: string, glyph: IconName, testId = "") => markup
  .replace("<button ",testId ? '<button data-testid="' + testId + '" ' : "<button ")
  .replace(/(<button [^>]*>)([^<]*)<\/button>/,(_,tag,text) => named(tag,text) + wrapped(glyph) + "</button>")

export function music({ state:s, tracks, results, search, home, query, form, thumbnail, esc, readOnly, flash }: MusicPage) {
  const hidden = (name: string, value: string) => '<input type="hidden" name="' + name + '" value="' + esc(value) + '">'
  const id = (row: Item) => hidden("item",row.id)
  const cover = (row: Item) => thumbnail(row).replace('class="art"','class="sp-art"')
  const album = (row: Item) => row.body.split(" · ")[0]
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
    if (!items.length) return '<p class="empty">'+icon("search")+'No matches</p>'
    return '<div class="sp-songs" role="grid" aria-label="'+esc(name)+'"><div role="presentation">'+items.map(row =>
      '<div role="row" data-testid="tracklist-row" data-song="'+esc(row.id)+'"'+(active === row.id ? ' data-active=""' : "")+'><div role="gridcell">'+play(row)+'</div>'+
      '<div role="gridcell">'+cover(row)+title(row)+'</div><div role="gridcell">'+esc(album(row))+'</div>'+
      '<div role="gridcell">'+saved(row)+'</div><div role="gridcell">'+esc(row.body.split(" · ")[1])+'</div></div>'
    ).join("")+'</div></div>'
  }
  const heading = (label: string) => '<h2>'+esc(label)+'</h2>'
  const primary = "encore-text-body-small-bold e-101111-legacy-button-primary e-101111-legacy-button"
  const label = (text:string) => '<span class="e-101111-overflow-wrap-anywhere e-101111-button-primary__inner encore-inverted-light-set e-101111-legacy-button--small U0Y62T7gqlhDF6jtZOfC">'+text+'</span>'
  const create = 'type="button" data-local-dialog="new-playlist" aria-haspopup="dialog"'
  const launch = readOnly ? "" : '<button '+create+' class="dZNfb0mZDpDrIXvZhjHQ T7biCaQwVKFT6OV90pK_ jlbuNXVJRJWomniYWlgw tRPByzldgz2Ka0EBzc4Q HlLMDvgFdpcY7fkkb_RQ O8wWggPz4BeP9Vdl844w BFu2jwvxA7Ep6DQ0dpbw SMebLJQS9og3ccH_kTts"'+tip("Create")+'>'+svg("plus"," DfI9JyApbQyljVNtzkT7")+'</button>'
  const prompt = (title:string,description:string,action:string) =>
    '<section class="EbBfzmYEum9xEhH6q866 T7biCaQwVKFT6OV90pK_ jlbuNXVJRJWomniYWlgw jqTovRdq0mTaS0NfPAIA HlLMDvgFdpcY7fkkb_RQ Xhc2UAeKtJaNrQIGdHCZ rdL7uvcF0z9OwDshNrbI O8wWggPz4BeP9Vdl844w ZXnOHYfNWN_rOdpZ4PWQ BFu2jwvxA7Ep6DQ0dpbw tRPByzldgz2Ka0EBzc4Q jLfnCxGkdP8WQdXCk7R_">'+
    '<div class="EaIdz8ZYv8opTmtxwP8x"><span class="e-101111-text encore-text-body-medium-bold encore-internal-color-text-base">'+title+'</span>'+
    '<span class="e-101111-text encore-text-body-small encore-internal-color-text-base">'+description+'</span></div>'+
    '<div class="U0Y62T7gqlhDF6jtZOfC">'+action+'</div></section>'
  const resizer = '<div class="LayoutResizer__resize-bar LayoutResizer__inline-end" data-testid="LayoutResizer__resize-bar">'+
    '<label class="hidden-visually">Resize main navigation<input class="LayoutResizer__input" type="range" min="248" max="420" value="331"></label></div>'
  const library = '<div id="Desktop_LeftSidebar_Id" class="nWqHVdNL4CdxyvxYNFI8"><nav class="BRNnyWqRD_oqVmH2UTfX" aria-label="Main">'+
    '<div class="yAneh8mS1FolwrgwEr9D U8pWs66XaNepy9_eLqLk"><div class="z6ZLhF0EmhEF2bN197k5 YourLibraryX" tabindex="-1">'+
    '<div><header class="vIW_oVjcfW2KzDpj5qHV"><div class="tg1MSFmUTdWtiZkW106Q"><div class="HE9YEs5kM8WqAv4MjJi0">'+
    '<h1 class="e-101111-text encore-text-body-medium-bold encore-internal-color-text-base t_9GlwqvkieNLjuiLT1I">Your Library</h1></div>'+
    '<div class="xA7iFhIE3CdUBJNhLfwL DOs0JPmO_zMlmCK2k5uC">'+launch+'</div></div></header></div>'+
    '<div class="vLMuzMWTawpLFrIvDa9A A7zNIB2sDpjiE8bNH0K5"><div tabindex="-1"><div class="HD0PcaJoFMfKGzhl7jyq">'+
    '<div class="NG7MM7uJ6QcproWitBDi"><span class="sr-only">Playlists in your library, '+playlists.size+'</span></div>'+
    (!readOnly && !playlists.size ? prompt("Create your first playlist","It's easy, we'll help you",
      '<button '+create+' class="'+primary+'">'+label("Create playlist")+'</button>') : "")+
    prompt("Let's find some podcasts to follow","We'll keep you updated on new episodes",
      '<a href="#sp-podcasts" data-view="podcasts" class="'+primary+'">'+label("Browse podcasts")+'</a>')+
    '</div></div></div></div></div>'+
    '<div class="sp-library-items"><button type="button" data-view="liked" aria-label="Liked Songs"><span class="sp-heart">'+icon("heart",true)+'</span>'+
    '<span>Liked Songs<small>Playlist · '+liked.length+(liked.length === 1 ? " song" : " songs")+'</small></span></button>'+
    [...playlists].map(([name,items]) => {
      const first = tracks.find(row => items.has(row.id))!
      return form("search","Open playlist "+name,hidden("q",name),"sp-playlist").replace(/(<button [^>]*>)([^<]*)<\/button>/,(_,tag,label) =>
        named(tag,label)+cover(first)+'<span>'+esc(name)+'<small>Playlist · '+items.size+(items.size === 1 ? " song" : " songs")+'</small></span></button>')
    }).join("")+'</div>'+
    tracks.filter(row => marked(s,row.author,"follow")).map(row => '<div class="sp-followed">'+cover(row)+artist(row)+'</div>').join("")+'</nav>'+resizer+'</div>'

  function artwork(row: Item) {
    return form("selectItem","Open "+row.title,id(row),"sp-open").replace(/(<button [^>]*>)([^<]*)<\/button>/,
      (_,tag,label) => named(tag,label)+thumbnail(row)+'</button>')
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
    const add = form("playlist","Add to playlist",id(row)+'<label><span class="sr-only">Playlist name</span><input name="text" list="sp-names" maxlength="160" required placeholder="Playlist name"></label>'+
      '<datalist id="sp-names">'+[...playlists.keys()].map(name => '<option value="'+esc(name)+'"></option>').join("")+'</datalist>',"sp-add")
    return '<section class="sp-detail" data-song="'+esc(row.id)+'">'+thumbnail(row)+'<div><small>'+(profile ? "Artist" : "Song")+
      '</small><h1>'+esc(profile ? row.author : row.title)+'</h1>'+(profile ? "" : artist(row)+'<p>'+esc(row.body)+'</p>')+
      '<div class="sp-actions">'+play(row,"detail")+actions+'</div></div></section>'+
      (profile ? heading("Popular")+rows(tracks.filter(item => item.author === row.author),"Popular songs")
        : (containing.length ? '<div class="sp-in">'+containing.map(([name]) => form("search","Open playlist "+name,hidden("q",name)).replace(/(<button [^>]*>)([^<]*)<\/button>/,
            (_,tag,label) => named(tag,label)+icon("list")+esc(name)+'</button>')).join("")+'</div>' : "")+add+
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
  const panel = (view: string, content: string, tag = "section") => '<'+tag+' data-panel="'+view+'" id="sp-'+view+'" tabindex="-1"'+(view === "discover" ? "" : " hidden")+'>'+content+'</'+tag+'>'
  const tile = (markup: string, row: Item) => markup.replace(/(<button [^>]*>)([^<]*)<\/button>/,
    (_,tag,name) => named(tag,name)+'<span data-testid="browse-card-'+name+'">'+name+'</span>'+cover(row)+'</button>')
  const category = (name: string, row: Item, q = name) => tile(form("search",name,hidden("q",q),"sp-category"),row)
  const browse = '<h1>Search</h1><button type="button" class="e-101111-text encore-text-body-medium DTzluNcfd4lvxWTg9pFL" aria-label="Search" data-testid="search">'+svg("search")+'What do you want to play?</button>'+
    '<h2 data-testid="browse-cards-section-title-0">Browse all</h2><div class="sp-browse" data-testid="browse-cards-section-container-0">'+
    category("Music",tracks[0],"")+
    tile('<button type="button" data-view="podcasts">Podcasts</button>',tracks[1] ?? current)+
    tile('<button type="button" data-view="liked">Saved songs</button>',liked[0] ?? tracks[2] ?? current)+
    tile('<button type="button" data-view="queue">Play queue</button>',current)+
    tracks.map(row => category(album(row),row)).join("")+
    tracks.map(row => tile(form("profile",row.author,id(row),"sp-category"),row)).join("")+
    '</div>'+rows(tracks,"All tracks")
  const notes: Record<string,string> = {
    moon:"The last train gave me the rhythm. I tapped it out on the window and sang the melody into my phone before my stop.",
    summer:"I wrote the chorus in a parked car. Every time a wave broke on the shore I left a beat of silence.",
    blue:"There was a loose board in the porch. I kept its creak in the recording and played a bass line around it."
  }
  const podcasts = heading("Podcasts")+
    tracks.map((row,i) => '<details class="sp-episode"><summary>Episode '+(i+1)+' · '+esc(row.title)+'</summary>'+
      '<p>'+esc(row.author)+' said, “'+esc(notes[row.id] ?? row.body)+'”</p><div class="sp-actions">'+play(row)+artist(row)+'</div></details>').join("")
  const index = tracks.indexOf(current)
  const upcoming = tracks[(index+1)%tracks.length]
  const commands: Record<string,string> = {}
  function command(markup: string, key: string, classes: string) {
    const button = markup.slice(markup.indexOf("<button"),markup.indexOf("</button>")+9)
    commands[key] = markup.replace("<form ",'<form hidden id="sp-'+key+'" ').replace(button,"")
    return button.replace("<button ",'<button class="'+classes+'" form="sp-'+key+'" ')
  }
  const jump = (offset: number, name: "previous" | "next") => command(symbol(form("play",name === "next" ? "Next" : "Previous",
    id(tracks[(index+offset+tracks.length)%tracks.length]),"sp-skip"),name,"control-button-skip-"+(offset < 0 ? "back" : "forward")),name,small)
  const central = () => command(play(current,"rail"),"playback","e-101111-legacy-button-primary e-101111-legacy-button")
    .replace('<span class="e-101111-button__icon-wrapper">','<span class="e-101111-overflow-wrap-anywhere e-101111-button-primary__inner encore-inverted-light-set e-101111-button-icon-only--small"><span class="e-101111-button__icon-wrapper">')
    .replace("</button>","</span></button>")
  const shuffle = '<button type="button" class="'+small+' rObICu0YywW0T4jdSCaZ" data-shuffle aria-pressed="false"'+tip("Enable shuffle")+'>'+
    modeIcon(["M1 4h1.6c4 0 5 8 9 8H15m-3-3 3 3-3 3","M1 12h1.6c1.6 0 2.7-1.2 3.7-2.6m2.5-3.2C10 4.6 10.8 4 12 4h3m-3-3 3 3-3 3"])+'</button>'
  const repeat = '<button type="button" class="'+small+'" role="checkbox" aria-checked="true" data-testid="control-button-repeat"'+tip("Disable repeat")+'>'+
    modeIcon(["M2 8V6a2 2 0 0 1 2-2h9m-3-3 3 3-3 3M14 8v2a2 2 0 0 1-2 2H3m3-3-3 3 3 3"])+'</button>'
  const idle = active ? "" : " disabled"
  const length = current.body.split(" · ")[1] ?? "0:08"
  function slider(kind: "progress" | "volume") {
    const seek = kind === "progress"
    const field = seek ? 'aria-label="Playback position" max="8" step="0.01" data-length="'+esc(length)+'"' : 'aria-label="Volume" max="100"'
    return '<div class="sFPdqIr8t2xI75iScCuj'+(seek ? '" data-testid="playback-progressbar"' : ' CTG2kuUAISyh9_NteS8D"')+'>'+
      '<label class="hidden-visually"><input type="range" min="0" value="0" aria-labelledby="sp-'+kind+'-label" '+field+idle+'>'+
      '<span id="sp-'+kind+'-label">Change '+kind+'</span></label>'+
      '<div class="uI8JyD_faatLr66nS5Cb" data-testid="progress-bar"><div class="CJNV1IIT3eMUTjFyxFku" data-testid="progress-bar-background">'+
      '<div class="O6Y3A1fEGHLxnhfuC6ng"><div class="IArn70r67O47a5w2VPr9"><div class="GL1sl7EGoJvIn5TUlxIf"></div></div>'+
      '<div class="IArn70r67O47a5w2VPr9"><div class="C_oPDLKHmOSABQwEKgMs"></div></div></div>'+
      '<div class="iNI1Y7czILu7FsaPMDkH"></div><div class="qinWev06d0dPqPkQfCov" data-testid="progress-bar-handle"></div></div></div></div>'
  }
  const nowTitle = title(current).replace("<button ",() => '<button aria-label="Open current song '+esc(current.title)+'" ')
  const player = readOnly ? "" : '<div class="G0r21Xb5HbCgpzJwqiev"><aside class="TDRmHQO0LVotUz4Mzi2d GkZspcHt_sFR7ykry84w" aria-label="Now playing bar" data-testid="now-playing-bar" data-track="'+esc(current.id)+'" data-started="'+Boolean(playback)+'">'+
    '<div class="sr-only" role="status">'+(active ? "Now playing" : playback ? "Paused" : "Ready to play")+'</div>'+
    '<div class="zLTrg3jm_nxRmUloSZEs"><div class="dhrE1Mg11rVzWEJ5Xy84"><div class="sp-now">'+cover(current)+'<div>'+nowTitle+'</div>'+
    (active ? '<span class="sp-state" aria-hidden="true" data-playing=""><i></i><i></i><i></i></span>' : "")+'</div>'+
    '<div class="Fv_NJY1uLWlqyJ8IKpAP"><div class="V1Clhdwn1s7efEC06TCK" aria-label="Player controls" data-testid="player-controls">'+
    '<div class="vuoiRt9fgNnPtLEiyZog" data-testid="general-controls"><div class="DrJIZZWbvA4pKvYVywLD">'+shuffle+jump(-1,"previous")+'</div>'+
    central()+'<div class="Bvi4Chl0c9nYta36tPJg">'+jump(1,"next")+repeat+'</div></div>'+
    '<div class="DSUa8XQQdkK79aqNQWKv nkPZDFtRkRGO0hIb37ao"><div class="e-101111-text encore-text-marginal encore-internal-color-text-subdued Ffws6AUxL3EjVpYbWveP" data-testid="playback-position"><span class="Mm38FVy4i2GXLReeARxE" data-clock>0:00</span></div>'+
    '<div class="KG1YN3LMLTz79IKcHGFk">'+slider("progress")+'</div>'+
    '<div class="e-101111-text encore-text-marginal encore-internal-color-text-subdued Y3QsUYA_lx_2_SlfrMDw cN9abBVMEnKtkyU4ng4w" data-testid="playback-duration"><span class="Nocfu_yQMHmVKO9vKYio">'+esc(length)+'</span></div></div></div></div>'+
    '<div class="_rXd41iaM5t1x5IDLxCJ"><div class="Wd77zsAyau4UGFnxn60b"><div class="WF0mwFQYuCxBgcVkvEWU"><button type="button"'+tip("Queue")+' data-view="queue">'+icon("queue")+'</button></div>'+
    '<div class="dsl5x4j2QJRUvU2Fud50 cIju5NuqJbJYWCA1y_N8" data-testid="volume-bar">'+
    '<button type="button" class="'+small+' vTJTMuDgiz0tGXKYoxK3" data-mute'+tip("Unmute")+idle+' data-testid="volume-bar-toggle-mute-button">'+
    wrap(svg("muted").replace('role="img"','role="presentation" aria-label="Volume muted"')+svg("volume").replace('role="img"','id="volume-icon" role="presentation" aria-label="Volume high"'))+'</button>'+
    '<div class="f6qznX9ZxqApiZY21CjR">'+slider("volume")+'</div></div></div></div></div></div>'+
    (active ? '<audio autoplay muted loop preload="auto" aria-label="Local audio preview" src="/media/'+esc(active)+'.ogg"></audio>' : "")+'</aside></div>'
  const start = selected ?? current
  const dialog = readOnly ? "" : '<dialog class="sp-dialog" id="new-playlist" aria-labelledby="sp-create-heading"><header><h2 id="sp-create-heading">Create playlist</h2>'+
    '<button type="button" data-close-dialog'+tip("Close")+'>'+icon("close")+'</button></header>'+
    form("playlist","Create playlist",'<label>Playlist name<input name="text" maxlength="160" required placeholder="My playlist"></label>'+
      '<label>First song<select name="item">'+tracks.map(row =>
        '<option value="'+esc(row.id)+'"'+(row.id === start.id ? " selected" : "")+'>'+esc(row.title)+'</option>').join("")+'</select></label>',"sp-create-form")+'</dialog>'
  const mark = (name: string) => '<span class="e-101111-button__icon-wrapper">'+graphic("spotify-"+name)+'</span>'
  const shortcut = command(home,"home",tertiary("medium")+" P_7PGd3ZjgKMrNC2UMrv qxmESh112XlM9plvFzlP mBcu8GWQoyTgCNNnyp4j XfguPPuhOyP7lnM_PDAI")
    .replace(">Home</button>",() => ' title="Home">'+mark("home")+'</button>')
  const side = '<div class="dMf_PkfPVTEuSmc11MZp"><div class="JUXAfp2JDMkv1PxyCCkK qoHJpiLKBxdnA85Ezk8q xZM6nJwKA0GZJZ87Y23h">'+
    '<div class="wijdPZdlH8uUjO8AZ3w3"><div class="Kx94YQtiJNrpz28E0OS4 fLOjuMB2sHh2HkGuyMdG" aria-hidden="true"></div>'+
    '<div class="zWzxvh50CPFKsFBEe6uX" id="sp-now-panel" hidden><div class="IZcjIS3GveeQ1JB2E7EF">'+
    '<aside id="Desktop_PanelContainer_Id" class="SwoI_U_X4O3wXD7db3su eOpL_ILvv_x_fGyC9AqU" aria-label="Now playing view" tabindex="-1">'+
    '<div class="hMmF6IL0WDN29KL01IzB"><div class="JNMDRcYDbp_BHuq042n5"><h2 class="e-101111-text encore-text-title-small encore-internal-color-text-base CVUEuWSU8yNeXkVIAEDQ">Now Playing</h2></div>'+
    cover(current)+title(current)+'<p>'+esc(current.body)+'</p>'+
    '<div class="sp-actions">'+play(current)+saved(current)+'</div>'+
    '<section class="sp-queued" aria-labelledby="sp-queued-heading"><div class="sp-queued-head"><h3 id="sp-queued-heading">Next in queue</h3>'+
    '<button type="button" data-view="queue" aria-controls="sp-queue">Open queue</button></div>'+
    '<div class="sp-up" data-testid="next-in-queue" data-track="'+esc(upcoming.id)+'">'+cover(upcoming)+
    '<div><span class="sp-up-title">'+esc(upcoming.title)+'</span><span class="sp-up-artist">'+esc(upcoming.author)+'</span></div></div></section>'+
    '</div></aside></div></div>'+
    '<div class="L7axY6UmnjtUGsVK5bn0"><button class="'+small+' gz2Z792hnG7ePaRqAWsb" type="button" aria-controls="sp-now-panel" aria-expanded="false"'+tip("Show Now Playing view")+'>'+
    wrap(svg("back"," e-101111-icon--auto-mirror"))+'</button></div></div></div></div>'
  const trailing = '<div class="e-101111-form-input-icon__icon e-101111-form-input-icon__icon--trailing">'+
    '<button type="button" class="'+condensed+' gqDypm2Oyabn2_UAXhvZ" data-testid="clear-button"'+tip("Clear search field")+(s.query ? "" : " hidden")+'>'+wrapped("close")+'</button>'+
    '<div class="IRoFtQPfYybnsl5DpVjw"><button type="button" class="'+condensed+'"'+tip("Browse")+' data-testid="browse-button" data-view="browse" aria-controls="sp-browse">'+
    wrap('<svg role="img" class="e-101111-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 7V3h14v4M2.5 11h19l-2.5 10H5zM10 15h4"/></svg>')+'</button></div></div>'
  const keys = '<div class="CcxhaSX4EOlYeP9zrYHt" aria-hidden="true"><span class="LTD1QbcvM3ey1OZHO9Qc"></span><span class="qCSin011vTK88olcvOZt">'+
    ["⌘","Shift","L"].map(key => '<kbd class="e-101111-text encore-text-body-medium HpGH116HSclOMx7ydjqf">'+key+'</kbd>').join("")+'</span></div>'
  const meta = search.match(/<input type="hidden"[^>]*>/g)?.join("") ?? ""
  const find = search.replace(meta,"").replace('class="search ','class="')
    .replace('data-testid="search-icon"','class="'+tertiary("medium"," e-101111-button-tertiary--condensed")+' dtqolIvjTNVaeTIrR7sK" data-testid="search-icon"')
    .replace('data-testid="search-input"','data-testid="search-input" aria-keyshortcuts="Meta+Shift+L Control+Shift+L"')
    .replace(">Search</button>",() => ' title="Search">'+mark("search")+'</button>')
    .replace('</div><div id="search-dropdown"',keys+'<div id="search-dropdown"')
    .replace("</form>",'<span class="e-101111-visually-hidden"><div role="status"></div></span></div>'+trailing+meta+"</form>")
  return '<div class="sr-only" id="sp-announce" role="status"></div><div id="main" class="sp-app"><div class="Root global-nav centered-layout" data-testid="root"><div class="PbMBx95owTmQYYdfnp3j">'+
    '<div class="rr3AwF0UoO45NOY__aIz" hidden>'+commands.home+'</div>'+
    '<div id="global-nav-bar" data-testid="global-nav-bar" class="EmXZMILXH0bP7U461Va6 _DcYszEgDV5s7JPGo0gQ NwW7HCOazJ4_FZbHInHd FyyrQRrOaAFNukXPE6sg">'+
    '<a href="#results" class="e-101111-skip-link encore-inverted-set"><div class="e-101111-skip-link__text e-101111-focus-border-bottom">Skip to main content</div></a>'+
    '<div class="JY1SfrZ5HSbcPdHjWdF3"><a class="q0FidAZWryX6_3wcKwT4" href="#results" aria-label="Spotify" title="Jump to music">'+graphic("spotify")+'</a></div>'+
    '<div role="navigation" aria-label="Workspace" class="gfH6yDykeeiL1y60Qzof"><div class="q6Ktr6tnG7LD6lULs88i">'+shortcut+
    '<div class="wk0RNS94VA7q0Pp4Y55Z">'+find+'</div></div></div><div class="sp-account">'+iconize(form("signOut","Sign out"),"Sign out","signOut")+iconize(form("reset","Reset run"),"Reset run","reset")+'</div></div>'+
    '<div class="GUPTkKtY2KIhWSypwHYB" hidden>'+[commands.previous,commands.playback,commands.next].join("")+'</div>'+library+player+
    '<div id="main-view" class="BPRPH_jrStQIw2m2qfDl"><div class="main-view-container">'+
    '<div class="before-scroll-node"></div><div class="main-view-container__scroll-node A7zNIB2sDpjiE8bNH0K5"><div tabindex="-1"><div class="main-view-container__scroll-node-child">'+
    '<main class="TKq2Yidc5rgHzpJFRFYW" tabindex="-1" id="results"'+(s.query ? ' aria-label="Search for Songs, Artists, Podcasts, Audiobooks | Spotify"' : "")+'>'+
    '<div>'+flash+(active ? '<p class="sr-only">Now playing '+esc(current.title)+'</p>' : "")+
    '<div class="w2WpffC3sNc7GAWa4JVW"><div class="K5kmZpxDCmwqY5GkuwE2 x104WQVxlPcf8tZPnAQS contentSpacing">'+filters+'</div></div>'+
    '<section class="TqXh0jBhlpBzSoQK269L zu6VAYAL7KGtQA8itdmO" data-testid="home-page">'+
    (selected ? "" : '<span class="e-101111-visually-hidden"><h1 class="e-101111-text">'+esc(playlist ? s.query : s.query ? "Search" : "Home")+'</h1></span>')+
    '<div class="YQm_wsx7Ts5zBY4GiBdK contentSpacing">'+(selected || playlist ? "" : query)+
    panel("discover",discover)+panel("liked",heading("Liked Songs")+(liked.length ? rows(liked,"Liked Songs") : '<p class="empty">'+icon("heart")+'No liked songs</p>'))+
    panel("queue",heading("Queue")+rows(tracks.slice(index).concat(tracks.slice(0,index)),"Play queue"))+
    (selected ? "" : panel("songs",heading("Songs")+rows(results,"Songs"))+panel("artists",heading("Artists")+artists))+
    panel("browse",browse,"div")+panel("podcasts",podcasts)+'</div></section></div></main></div></div></div></div></div>'+side+dialog+'</div></div></div>'
}
