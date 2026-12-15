import type { Site, Item } from "./catalog.ts"

const circle = (x: number,y: number,r: number,fill: string) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`
const oval = (x: number,y: number,rx: number,ry: number,fill: string) =>
  `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${fill}"/>`
const path = (fill: string,d: string) => `<path fill="${fill}" d="${d}"/>`
const stroke = (color: string,w: number,d: string) => `<path fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" d="${d}"/>`
const rect = (x: number,y: number,w: number,h: number,r: number,fill: string) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"/>`
const group = (transform: string, svg: string) => `<g transform="${transform}">${svg}</g>`
const sequence = (count:number,f:(i:number)=>string) => Array.from({length:count},(_,i) => f(i)).join("")
const frame = (first:string,second:string,layer:string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 300" width="480" height="300">
  <defs><linearGradient id="bg" x1="0" x2="0" y1="0" y2="1"><stop stop-color="${first}"/><stop offset="1" stop-color="${second}"/></linearGradient></defs>
  <rect width="480" height="300" fill="url(#bg)"/>${layer}</svg>`
const studio = (bg:string,svg:string) => frame("#fffcf6",bg,oval(240,242,116,12,"#30302020") + svg)
const stars = sequence(90,i => circle((173*i+7)%480,(37*i*i+73*i+19)%300,1+i%5*.22,"#ffffff98"))
const apple = path("#b83637","M236 103 C179 68 139 113 162 172 Q188 250 233 231 C264 245 311 229 317 152 Q324 76 249 100Z")
  + path("#e14e37","M235 105 C164 69 142 163 205 209 Q226 224 251 202 Q284 173 274 124 Q267 89 235 105")
  + stroke("#ffb288",9,"M185 147 Q185 122 200 117")
  + stroke("#633d1d",8,"M240 106 Q242 82 227 65")
  + path("#347d46","M240 91 Q246 49 302 61 Q286 98 240 91")
const green = apple.replace("#b83637","#70a02e").replace("#e14e37","#9cc643").replace("#ffb288","#e2f5a9")
const gala = apple.replace("#b83637","#c84e20").replace("#e14e37","#ec7035")
const pink = apple.replace("#b83637","#ab3454").replace("#e14e37","#e95868")
const bag = (fruit:string, tint:string) => studio("#f5ecdf",
  rect(130,81,220,159,25,tint)+group("translate(54 104) scale(.54)",fruit)+group("translate(156 104) scale(.54)",fruit)
  +group("translate(103 46) scale(.56)",fruit)+path(tint,"M145 35H335L309 84H167Z")
  +rect(166,74,148,10,4,"#fff9ef")+rect(129,165,222,28,6,tint))
const crate = (fruit:string) => studio("#f2edd7",
  rect(104,87,272,148,9,"#a87342")+sequence(3,i=>group(`translate(${33+84*i} 32) scale(.47)`,fruit))
  +sequence(3,i=>group(`translate(${33+84*i} 95) scale(.47)`,fruit))+rect(100,188,280,51,7,"#d89d61")
  +rect(202,199,76,10,5,"#956137"))
const bike = [122,358].map(x => circle(x,184,64,"#243e45") + circle(x,184,55,"#f7f5e6")
  + sequence(10,i => group(`rotate(${18*i} ${x} 184)`,stroke("#b2c4c1",1.3,`M${x} 129v110`)))).join("")
  + stroke("#12655f",9,"M122 184 L202 103 L239 184 H122 L197 113 L317 94 L239 184 M302 68 L358 184")
  + stroke("#222c2d",8,"M202 103 L193 80 M168 76 L214 76 M304 68 L317 54 H350 V63")
  + circle(239,184,16,"#273f43") + stroke("#d66a29",5,"M239 184 L253 205 H264")
const flowers = sequence(17,i => {
  const x = (137*i)%420 + 31
  const y = 69 + (i*47)%172
  return stroke("#477653",4,`M${x} ${y}q-12 81 5 250`)
    + group(`translate(${x} ${y}) scale(${.66+(i%5)*.12})`,sequence(7,j => group(`rotate(${j*360/7})`,oval(0,-20,10,20,["#ffacd4","#f06664","#faf2ce","#f3c748"][i%4])))
      + circle(0,0,11,"#6a3941") + circle(1,-1,7,"#f9a537"))
})
const ridge = (shade:string,y:number) => path(shade,`M0 ${y+58}L58 ${y+20}L124 ${y+45}L212 ${y}L325 ${y+67}L417 ${y+11}L480 ${y+32}V300H0Z`)
const waves = (shade:string,top:number) => sequence(14,i => stroke(shade,2,`M${(i*149)%393} ${top+i*6}h${30+i*3}`))
const cover = (sky:string,sea:string,sun:string,night=false) => frame(sky,night ? "#7196ab" : "#fbd99d",
  (night ? stars : "") + circle(243,108,54,sun) + ridge("#694e6680",118) + ridge("#344965",154)
  + rect(0,196,480,105,0,sea) + waves("#fff6dc59",204)
  + sequence(6,i => stroke(sun,4,`M${226+i*2} ${201+i*9}h${34-i*4}`))
  + path("#172e3f","M0 228 L65 235 L145 287 L240 300H0M480 205 L410 245 L304 300H480"))
const record = (base:string,focus:string,other:string) => frame(base,focus,
  sequence(9,i => circle(240,150,133-12*i,i%2 ? base:other)) + circle(240,150,69,"#182536")
  + circle(240,150,37,focus) + circle(240,150,9,base) + stroke(other,6,"M280 266L350 42"))
const artwork: Record<string,string> = {
  notebook:studio("#f4e9df",group("rotate(10 240 150)",rect(169,48,146,198,5,"#87623e")+rect(169,43,146,198,5,"#fff")
    +rect(169,39,146,198,5,"#e8ad47")+rect(198,71,94,49,3,"#fff7e9")+stroke("#897364",2,"M210 87H278M210 99H250")
    +sequence(14,i => rect(158,52+13*i,21,5,2,"#344d55"))+rect(299,39,8,198,0,"#ba4933"))),
  charger:studio("#e2ebf4",group("rotate(-17 240 148)",rect(194,61,14,79,6,"#959ca6")+rect(260,61,14,79,6,"#959ca6")
    +rect(169,111,134,114,14,"#bec7d1")+rect(156,104,134,114,14,"#f7fafb")+rect(177,184,94,8,4,"#dfe6ed")
    +rect(192,143,61,19,10,"#222e46")+rect(202,151,41,3,2,"#7e9ba6"))),
  dogtoy:studio("#e7efd4",sequence(3,i=>group(`translate(${i===0 ? 240 : 90+100*i} ${i===0 ? 105 : 190}) rotate(${35-i*55})`,
    circle(0,0,54,["#e7cc26","#90bd39","#b5d933"][i])+stroke("#fffcec",6,"M-32 -40Q8 0 -32 40 M32 -40Q-8 0 32 40")))),
  paint:studio("#eee9ff",sequence(6,i=>group(`translate(${127+(i%3)*76} ${50+95*Math.floor(i/3)})`,
    rect(0,10,70,80,13,["#eccd20","#f1764c","#c8465e","#279c87","#257fba","#7745aa"][i])+rect(0,0,70,22,5,"#243146")
    +rect(0,40,70,32,0,"#f5f4f2")+rect(15,53,40,6,2,"#293c50")))),
  serum:studio("#f0ddd7",rect(219,28,42,66,21,"#f5f6fd")+rect(200,70,80,39,8,"#a37548")+rect(205,70,38,39,0,"#e5c6a0")
    +rect(182,107,116,133,21,"#c18b6a")+rect(194,110,67,122,16,"#e1ae90")+rect(182,137,116,72,1,"#fff8f0")
    +circle(240,164,13,"#f0b090")+stroke("#5a423d",4,"M210 190H270")),
  planter:studio("#e0ede8",path("#af5a3a","M142 97H338L312 222Q240 258 168 222Z")
    +path("#d57a4d","M145 105H288L279 237Q210 250 168 222Z")+rect(129,80,222,53,12,"#df8658")
    +oval(240,78,111,28,"#eea36d")+oval(240,78,92,19,"#884126")),
  headphones:studio("#d6e3fc",stroke("#293755",20,"M153 189V138C153 9 327 9 327 138V189")
    +stroke("#50688b",22,"M170 80Q240 9 310 80")+sequence(2,i=>group(`rotate(${i ? 19 : -19} ${158+i*164} 187)`,
    rect(124+i*164,131,68,108,31,"#384967")+rect(161+i*116,127,42,115,20,"#122238")))),
  apples: studio("#fae8dc",group("translate(170 -9) scale(.78)",apple)+group("translate(-21 5)",apple)),
  honeybag:bag(apple,"#edcf7f"),
  galabag:bag(gala,"#d4e4a0"),
  smith:studio("#eaf1ce",green),
  smithbag:bag(green,"#acd7bb"),
  honeyfamily:bag(apple,"#9fd6b1"),
  honeyorganic:studio("#e4f1e9",apple),
  mcintosh:studio("#f8dad7",apple),
  gala:studio("#fae7c7",gala),
  fujibag:bag(gala,"#edcf96"),
  pinkfamily:bag(pink,"#ffd0ca"),
  snapdragon:studio("#f2e2ea",pink),
  organicgala:bag(gala,"#abdfbd"),
  honeybox:crate(apple),
  cosmic:crate(pink),
  fuji:crate(gala),
  envy:crate(pink),
  dragonbox:crate(apple),
  milk: studio("#e0efff",path("#73a6d6","M174 92L208 55H292L310 96V228L267 244H174Z")
    + rect(174,94,93,150,0,"#f6fbff")+rect(205,42,90,16,3,"#205789")
    + path("#90c8e5","M174 94L207 56H294L267 94Z") + circle(220,159,33,"#f5c66a")
    + stroke("#fff7df",6,"M220 177V140 M220 168L205 154M220 159L233 145")+rect(192,209,57,7,4,"#216187")),
  bread: studio("#f8ead3",oval(240,178,144,66,"#9b511f")+oval(240,158,143,75,"#cb8138")
    +oval(240,144,132,63,"#eda655")+sequence(4,i => path("#965019",`M${151+58*i} 114q-23 33 18 61q-14-36-3-67Z`))
    +sequence(54,i => oval(135+(57*i)%204,116+(i*29)%62,2,1.3,"#ffdeb3"))),
  bananas: studio("#f6edcd",sequence(3,i => group(`rotate(${(i-1)*12} 326 85)`,
    stroke("#73502f",17,"M331 61L323 95")+path(["#d88e10","#efb41e","#ffcf36"][i],
      "M314 85 Q286 204 117 168 Q112 172 115 180 Q236 305 332 95Z")+stroke("#ffe591",6,"M300 145Q241 244 140 185")))),
  coffee: studio("#f5e4db",path("#57382a","M173 60H307L323 237L162 232Z")+path("#a76a43","M173 60L283 65L289 235L162 232Z")
    +rect(169,42,141,23,3,"#4c3328")+rect(182,111,90,81,6,"#fff2cc")+oval(227,152,19,26,"#634032")
    +stroke("#c3916d",3,"M228 129Q213 141 227 151Q241 163 225 175")),
  eggs: studio("#e1eee9",rect(71,66,338,112,32,"#99b6ac")+rect(86,82,308,78,18,"#d8e2d7")
    + sequence(6,i => oval(110+i*52,177-(i%2)*6,25,39,["#bb7951","#e1a979","#d9945b"][i%3]))
    +path("#789889","M62 182H417L390 242H88Z")+rect(63,179,354,14,6,"#c0d1bf")+rect(188,190,106,40,2,"#fff5da")),
  kayak:frame("#ade0f1","#fbf5ca",circle(340,84,39,"#fffbd2")+ridge("#537866",125)+rect(0,145,480,155,0,"#5cabae")
    +sequence(24,i=>rect(23+i*93%412,153+i*29%143,15+i%6*4,2,1,"#b6edf0"))
    +oval(236,218,175,8,"#21506050")+path("#ab391e","M37 175Q245 142 442 175L381 208Q230 225 99 208Z")
    +path("#ff9739","M37 175Q215 112 442 175Q230 204 37 175Z")+oval(240,166,60,12,"#592915")
    +stroke("#354655",5,"M141 119 344 216")+stroke("#ffd460",15,"M116 107 151 124M330 210 368 228")),
  tuneup:studio("#e5c58f",bike + stroke("#986321",9,"M190 239l63-57")+circle(188,241,10,"#986321")+circle(188,241,5,"#fff2d9")
    +path("#a67336","M240 184L251 168L260 167L257 178L263 185L273 183L272 191L255 195Z")),
  roaster:studio("#e7d1b8",path("#824f35","M170 49H309L330 228H151Z")+rect(161,72,158,158,8,"#b87345")
    +rect(166,36,148,24,5,"#78432a")+rect(178,85,124,108,6,"#f8e9c8")+oval(240,138,35,42,"#764531")
    +stroke("#f0cd9f",5,"M241 101Q261 122 240 136T239 175")
    +sequence(6,i=>oval(290+13*i,238-i*3,9,6,i%2===0?"#502315":"#7e4328"))),
  loom:studio("#ebddbd",rect(114,32,252,187,6,"#af754b")+rect(124,42,232,167,4,"#704b36")
    +sequence(32,i=>stroke("#f7e9d7",3,`M${134+i*6.8} 37v179`))
    +sequence(20,i=>stroke(["#018781","#efbf74","#c36239","#eee4db"][Math.floor(i/5)],4,`M131 ${112+i*4.6}h218`))
    +rect(96,80,288,16,5,"#e2a469")+rect(82,216,316,20,6,"#cc8857")+rect(135,212,210,21,4,"#f7f0d9")),
  mural:frame("#e8eadf","#dfd6bd",rect(0,55,480,193,0,"#fcad81")
    +circle(125,120,46,"#ffedaa")+path("#b5566b","M0 120L101 212 250 84 322 143 402 100 480 191V248H0Z")
    +path("#146e7c","M0 209Q180 133 301 206T480 155V248H0Z")
    +stroke("#434535",7,"M346 277L383 120 420 277M354 240H405M362 203H397M372 166H389")
    +rect(53,226,55,54,7,"#f5f1e7")+oval(80,227,28,6,"#126d77")),
  amp:studio("#d9c5b6",stroke("#251e19",10,"M201 62V47H280V62")+rect(91,55,298,189,14,"#292928")
    +rect(104,66,272,40,3,"#ccaa76")+sequence(6,i=>circle(141+i*35,86,10,"#282626")+stroke("#f6eacc",2,`M${141+i*35} 86l-4 -6`))
    +circle(352,86,5,"#ba4828")+rect(103,114,274,118,6,"#57504b")
    +sequence(23,i=>stroke("#cdc09c88",2,`M110 ${117+5*i}h260`))+rect(206,133,68,20,2,"#f6eee0")),
  bike: studio("#c2dfd4",bike),
  desk: studio("#f4d7bc",path("#c88347","M78 116L138 58H376L405 116Z")
    +rect(75,108,330,37,3,"#995430")+rect(107,144,25,94,1,"#66331e")+rect(343,144,25,94,1,"#66331e")
    +rect(96,113,138,26,1,"#c97c43")+rect(244,113,138,26,1,"#c97c43")+circle(165,125,4,"#ffdf92")+circle(312,125,4,"#ffdf92")),
  chair: studio("#c6dfed",stroke("#223942",10,"M137 118L321 240M326 118L155 240M149 49L184 221M326 49L290 221")
    +path("#df693e","M147 48H328L320 126H162Z")+path("#af3f2d","M121 137H348L321 172H154Z")
    +stroke("#e6ac65",4,"M158 62H314")),
  sedan:studio("#cae7f2",path("#3465a2","M54 158L83 110L138 102L181 57H303L352 105L404 119L428 172L401 196H68Z")
    +path("#bdd8da","M162 101L191 67H235V101ZM246 67H296L332 101H246Z")
    +circle(139,195,37,"#252933")+circle(344,195,37,"#252933")+circle(139,195,18,"#bac7cf")+circle(344,195,18,"#bac7cf")
    +stroke("#1d4258",5,"M175 45H315M196 45V57M291 45V57")),
  sunrise:cover("#ed9074","#458da2","#fff3b3"),
  garden:frame("#add5b2","#295444",flowers),
  prints:record("#f6cf93","#d46445","#365d72"),
  picnic:frame("#9ed9ec","#e2f9d4",circle(302,106,53,"#fff9c5")+ridge("#7fa968",112)
    +oval(240,309,360,139,"#639b53")+path("#fff1d6","M167 205H310L373 276H107Z")
    +sequence(5,i => rect(168+i*31,214,14,48,0,"#de6254"))+group("translate(140 164) scale(.32)",apple)),
  club:frame("#f0cd87","#477c59",flowers), movie:cover("#342e67","#214b65","#ffeca6",true),
  moon:cover("#161d41","#36436e","#ffe6ae",true), summer:record("#f28b5f","#ebcf74","#277883"),blue:record("#123f74","#48b9ba","#607ce1"),
  meteor:frame("#091933","#4c4273",stars+sequence(6,i => stroke(i%2 ? "#a3d5ee" : "#f5f6f5",i%2 ? 1.4 : 2.5,`M${145+i*53} ${45+i%3*62}l-${28+i*9} ${19+i*6}`))
    + path("#071327","M0 219 108 201 151 243 221 189 314 230 377 196 480 222V300H0Z")),
  aurora:frame("#041027","#094963",stars+sequence(86,i => stroke("#5ef4aa31",6,
    `M${i*6} ${65+22*Math.sin(i*.2)}l-10 ${115+18*Math.cos(i*.37)}`))
    + path("#061328","M0 193 137 224 191 183 248 219 305 193 377 221 480 173V300H0Z")),
  lunar:frame("#211d33","#494563",stars+circle(240,150,108,"#ddd9ce")
    + circle(282,145,99,"#302e44")+sequence(8,i=>circle(163+i*13,140+75*Math.cos(1.3+i*.15),3+i%4*2,"#a4a3a021"))),
  solar:frame("#081429","#392c57",stars+circle(103,150,82,"#ffbe4d")
    +sequence(7,i => circle(204+37*i,150,5+[0,3,2,1,11,9,4][i],["#f1b98b","#83e1ee","#dc6445","#e49b56"][i%4]))),
  sky:frame("#07112d","#9c8faf",stars+circle(222,87,16,"#ffe59430")+circle(222,87,5,"#fff8ac")
    +ridge("#293152",147)+ridge("#131e39",189)),
  eclipse:frame("#070e23","#282643",stars+sequence(16,i =>circle(240,150,117-i*2,"#ffa84d0d"))
    +circle(240,150,89,"#ffe4b0")+circle(234,147,87,"#080f1d"))
}

// spec/index.md, "Story: Find and select"
export function illustration(site: Site, row: Item) {
  if (!["instagram","facebook","tiktok","youtube","spotify","instacart","craigslist"].includes(site.id)) return ""
  if (!Object.hasOwn(artwork,row.id)) return ""
  return "/previews/" + row.id + ".svg"
}

export function preview(path: string) {
  const name = /^\/previews\/([a-z]+)\.svg$/.exec(path)?.[1]
  return name && Object.hasOwn(artwork,name) ? artwork[name] : undefined
}
