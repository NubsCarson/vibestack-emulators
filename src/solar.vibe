type Topic = readonly [name:string, description:string, children?: readonly Topic[]]

const sections: readonly Topic[] = [
  ["Definition","A planetary system consists of a star and the smaller bodies bound to it by gravity. The name Solar System refers to our own star and its companions."],
  ["Formation and evolution","Gravity drew a region of a cold cloud inward. As the cloud contracted, its rotation spread the remaining material into a disk around the growing Sun.",[
    ["Past","Dust grains stuck together. The larger fragments attracted smaller ones and many of them eventually merged into planets."],
    ["Present and future","The Sun converts hydrogen to helium in its core. When that fuel runs low the star will expand into a red giant, eventually leaving a white dwarf."]
  ]],
  ["General characteristics","Nearly all the mass in the Solar System belongs to the Sun. Jupiter alone holds more mass than the other seven planets together.",[
    ["Composition","Hydrogen and helium account for most of the material. The small rocky planets contain much of their mass in metal and silicate minerals."],
    ["Orbits","All eight planets travel in the same direction around the Sun. Their paths are ellipses with the Sun at one focus."],
    ["Distances and scales","One astronomical unit (au) is about 150 million kilometres. Light takes just over eight minutes to travel that distance."],
    ["Habitability","Earth has liquid oceans, an atmosphere and a long record of life. Liquid water may also exist beneath the ice on some distant moons."],
    ["Comparison with extrasolar systems","Many other stars have planets. Some of the first systems found contain giant planets much closer to their stars than Mercury is to the Sun."]
  ]],
  ["Sun","Our star is a sphere of hot plasma. Energy released by nuclear fusion travels through its interior and escapes as light. A stream of charged particles flows outward as the solar wind."],
  ["Inner Solar System","The four planets closest to the Sun have solid surfaces and few moons. The main asteroid belt lies beyond Mars.",[
    ["Inner planets","Mercury has the shortest year. Venus has a thick carbon dioxide atmosphere. Earth is the largest rocky planet and Mars has two small moons."],
    ["Asteroids","Asteroids are smaller rocky or metallic objects. Some travel in orbits that cross the paths of planets.",[
      ["Asteroid belt","The largest object in the belt between Mars and Jupiter is Ceres, a dwarf planet."]
    ]]
  ]],
  ["Outer Solar System","Giant planets, rings and large families of moons occupy the region beyond the asteroid belt.",[
    ["Outer planets","Jupiter and Saturn are gas giants. The interiors of Uranus and Neptune contain a greater proportion of heavier compounds."],
    ["Centaurs","Centaurs travel among the giant planets. A close encounter with one of those planets can change a centaur’s orbit."]
  ]],
  ["Trans-Neptunian region","Small icy bodies orbit the Sun far beyond Neptune. Their paths preserve clues about the early movements of the planets.",[
    ["Kuiper belt","Pluto and many other icy objects share this broad belt beyond the orbit of Neptune."],
    ["Scattered disc","Some distant objects follow elongated paths that bring them near Neptune before carrying them much farther out."],
    ["Extreme trans-Neptunian objects","A small number of known bodies, including Sedna, remain very far from the Sun even at their closest approach."],
    ["Oort cloud","The orbits of long-period comets suggest a distant, roughly spherical reservoir of icy objects."]
  ]],
  ["Gravitationally unstable populations","Collisions and close encounters constantly change the population of small objects.",[
    ["Meteoroids, meteors and dust","A meteoroid can produce a streak of light called a meteor when it enters the atmosphere. A fragment that reaches the ground is a meteorite."],
    ["Comets","As a comet approaches the Sun, ice turns to gas and carries dust with it. Sunlight and the solar wind can separate this material into two tails."]
  ]],
  ["Boundary region and uncertainties","The region dominated by the solar wind is much smaller than the region where objects orbit the Sun.",[
    ["Edge of the heliosphere","Voyager 1 crossed the heliopause in 2012 and Voyager 2 followed in 2018. Both probes remain within the reach of the Sun’s gravity."]
  ]],
  ["Celestial neighborhood","Proxima Centauri, the nearest star beyond the Sun, is a little over four light-years away. It is part of the Alpha Centauri system."],
  ["Galactic position","The Sun travels around the centre of the Milky Way in the Orion Spur. A single circuit takes more than 200 million years."],
  ["Discovery and exploration","Telescopes revealed moons around Jupiter, the rings of Saturn and planets too faint for ancient observers. Spacecraft have since visited all eight planets."],
  ["See also",""],
  ["Notes","The diagram compares the sizes of objects. It compresses the distances between them so that they fit in one image."],
  ["References","This local reading exercise uses original summaries. The section titles and navigation follow the English Wikipedia article.",[
    ["Data sources","NASA Science, Solar System Facts. Planetary order, distances and the history of the Solar System."],
    ["Other sources","NASA Science, Voyager. Milestones in the exploration of the heliosphere."]
  ]],
  ["External links",""]
]

const anchor = (title:string) => title.replaceAll(" ","_")
const link = (id:string,label:string) => `<a href="#${id}">${label}</a>`

function toc(entries: readonly Topic[], depth = 1, prefix = ""): string {
  return entries.map(([label,,children],index) => {
    const id = "toc-" + anchor(label)
    const number = prefix + (index + 1)
    return `<li id="${id}" class="vector-toc-list-item vector-toc-level-${depth}">
      <a class="vector-toc-link" href="#${anchor(label)}"><div class="vector-toc-text"><span class="vector-toc-numb">${number}</span><span>${label}</span></div></a>
      ${children && depth === 1 ? `<button type="button" aria-expanded="false" aria-controls="${id}-sublist" class="cdx-button cdx-button--weight-quiet cdx-button--icon-only vector-toc-toggle"><span class="vector-icon mw-ui-icon-wikimedia-expand"></span><span>Toggle ${label} subsection</span></button>` : ""}
      <ul id="${id}-sublist" class="vector-toc-list"${depth === 1 ? " hidden" : ""}>${children ? toc(children,depth+1,number+".") : ""}</ul>
    </li>`
  }).join("")
}

export const solarContents = `<div class="vector-pinnable-header vector-toc-pinnable-header vector-pinnable-header-pinned">
  <h2 class="vector-pinnable-header-label">Contents</h2>
  <button type="button" class="vector-pinnable-header-toggle-button vector-pinnable-header-pin-button" aria-label="Move Contents to sidebar" hidden>show</button>
  <button type="button" class="vector-pinnable-header-toggle-button vector-pinnable-header-unpin-button" aria-label="Hide Contents">hide</button>
</div>
<ul class="vector-toc-contents" id="mw-panel-toc-list">
  <li id="toc-mw-content-text" class="vector-toc-list-item vector-toc-level-1 vector-toc-level-1-active vector-toc-list-item-active"><a class="vector-toc-link" href="#mw-content-text"><div class="vector-toc-text">(Top)</div></a></li>
  ${toc(sections)}
</ul>`

export const illustration = `<tr><td colspan="2" class="infobox-image"><span class="mw-default-size"><a class="mw-file-description" href="/portal/Solar_System_True_Color_EN-960.png" aria-haspopup="dialog"><img class="mw-file-element mw-file-upright" src="/portal/Solar_System_True_Color_EN.png" width="330" height="186" alt="The Sun and planets in true color"></a></span>
  <div class="infobox-caption">The ${link("Sun","Sun")}, ${link("Inner_planets","planets")}, ${link("Outer_Solar_System","moons")} and ${link("Kuiper_belt","dwarf planets")}<sup>${link("Notes","[a]")}</sup><br>(relative sizes, distances compressed)</div>
</td></tr>
<tr><th scope="row">Age</th><td>4.6 billion years<sup>${link("Data_sources","[1]")}</sup></td></tr>
<tr><th scope="row">Location</th><td>${link("Celestial_neighborhood","Local Interstellar Cloud")}<br>${link("Galactic_position","Orion Spur")}<br>${link("Galactic_position","Milky Way")}</td></tr>
<tr><th scope="row">Nearest star</th><td>${link("Celestial_neighborhood","Proxima Centauri")}<br>(4.25 ly)<br>${link("Celestial_neighborhood","Alpha Centauri")}</td></tr>
<tr><th colspan="2" class="infobox-header">Population</th></tr>
<tr><th scope="row">Stars</th><td>${link("Sun","Sun")}</td></tr>
<tr><th scope="row">Planets</th><td>${["Mercury","Venus","Earth","Mars","Jupiter","Saturn","Uranus","Neptune"].map((name,i) => link(i<4 ? "Inner_planets" : "Outer_planets",name)).join("<br>")}</td></tr>
<tr><th scope="row">Small bodies</th><td>${link("Asteroids","Asteroids")}<br>${link("Comets","Comets")}</td></tr>`

export const viewer = `<dialog id="mw-image-viewer" aria-labelledby="image-title">
  <form method="dialog"><strong id="image-title">Solar System</strong><button aria-label="Close image viewer" autofocus>×</button></form>
  <img width="960" height="540" src="/portal/Solar_System_True_Color_EN-960.png" alt="The Sun and planets in true color">
  <footer>Solar System True Color EN · Omarius257 · CC BY-SA 4.0 · <a href="/portal/NOTICE">Image credits and license</a></footer>
</dialog>`

export const languages = `<div id="p-lang-btn" class="vector-dropdown mw-portlet mw-portlet-lang">
  <input class="vector-dropdown-checkbox mw-interlanguage-selector" type="checkbox" id="p-lang-btn-checkbox" role="button" aria-label="3 languages" aria-expanded="false" aria-controls="local-languages">
  <label id="p-lang-btn-label" class="vector-dropdown-label cdx-button cdx-button--fake-button cdx-button--fake-button--enabled cdx-button--weight-quiet cdx-button--action-progressive mw-portlet-lang-heading-3" for="p-lang-btn-checkbox"><span aria-hidden="true">文A</span> 3 languages <span aria-hidden="true">⌄</span></label>
  <div id="local-languages" class="vector-dropdown-content">
    <strong>Article summary</strong>
    <button type="button" lang="en">English</button><button type="button" lang="es">Español</button><button type="button" lang="fr">Français</button>
  </div></div>`

export const summaries = `<p lang="es" hidden>El <b>sistema solar</b> está formado por el Sol y los cuerpos que giran a su alrededor. La Tierra es el tercero de sus ocho planetas.</p>
  <p lang="fr" hidden>Le <b>Système solaire</b> comprend le Soleil et les corps qui gravitent autour de lui. La Terre est la troisième de ses huit planètes.</p>`

export const lead = `<p>The four ${link("Inner_planets","inner planets")} have rocky surfaces. Beyond Mars, the ${link("Asteroid_belt","asteroid belt")} separates these worlds from the four much larger ${link("Outer_planets","outer planets")}. Many of the smaller bodies beyond Neptune contain ice. Pluto is one of the best known objects in the ${link("Kuiper_belt","Kuiper belt")}.</p>
  <p>The system began ${link("Formation_and_evolution","about 4.6 billion years ago")} in a cloud of gas and dust. The material at the centre grew into the ${link("Sun","Sun")}. The remaining disk supplied the material for the planets and their moons. By studying leftover fragments in ${link("Asteroids","asteroids")} and ${link("Comets","comets")}, researchers can reconstruct parts of that early history.</p>
  <p>Earth travels once around the Sun in a year. Farther out, ${link("Orbits","orbits")} take longer. Neptune needs almost 165 Earth years for a single circuit. Even spacecraft moving at tens of kilometres per second take decades to cross the ${link("Edge_of_the_heliosphere","outer edge of the solar wind")}.</p>
  <p>From far beyond the planets, the Sun would look like just one star in the ${link("Galactic_position","Milky Way")}. Its nearest stellar neighbour, ${link("Celestial_neighborhood","Proxima Centauri")}, is more than four light-years away.</p>`

type Figure = readonly [string,string,string,string,string,string,number,number,string,string,string]
const figures: Record<string,Figure> = {
  General_characteristics:["mwAb8","mwAcA","mwAcE","mwAcI","","Plane_of_Ecliptic.jpg",250,175,
    "The Moon, Saturn, Mars and Mercury in the plane of the ecliptic",
    "The planets cluster along the ecliptic in this view from the Clementine spacecraft.","The Clementine Project · NASA"],
  Asteroids:["mwBNg","mwBNk","mwBNo","mwBNs"," mw-halign-right","Inner_solar_system_objects_top_view_for_wiki.png",250,250,
    "Groups of asteroids viewed from above the inner Solar System",
    "The main belt follows orbits between Mars and Jupiter. Two other groups travel ahead of and behind Jupiter.","Pablo Carlos Budassi · CC BY-SA 4.0"],
  Boundary_region_and_uncertainties:["mwCNs","mwCNw","mwCN0","mwCN4"," mw-halign-center","Interstellar_medium_annotated.jpg",630,268,
    "The Solar System in the surrounding interstellar medium on a logarithmic scale",
    "A logarithmic scale shows how the heliosphere fits inside the surrounding cloud of interstellar material.","Charles Carter · Keck Institute for Space Studies"]
}

function figure(id:string) {
  const [frame,button,image,caption,position,file,width,height,alt,note,credit] = figures[id]
  const src = "/portal/" + file
  return `<figure id="${frame}" class="mw-default-size${position}">
    <a href="${src}" id="${button}" class="mw-file-description" aria-haspopup="dialog" data-image-credit="${credit}">
      <img class="mw-file-element${width === 630 ? " mw-file-upright" : ""}" id="${image}" src="${src}" width="${width}" height="${height}" alt="${alt}"></a>
    <figcaption id="${caption}">${note}</figcaption>
  </figure>`
}

function sectionBody(id:string,summary:string) {
  if (id === "Formation_and_evolution")
    return `<span class="mw-empty-elt" id="mw9w"></span><div id="mw-A" class="hatnote navigation-not-searchable" role="note">${summary} ${link("Past","See how the planets formed")}.</div>`
  if (id === "General_characteristics") return figure(id) + `<p id="mwAco">${summary}</p>`
  if (id === "Asteroids")
    return `<span class="mw-empty-elt" id="mwBNY"></span><div id="mwBNc" class="hatnote navigation-not-searchable" role="note">See also ${link("Meteoroids,_meteors_and_dust","meteoroids")}.</div>
      ${figure(id)}<p id="mwBNw">${summary}</p><ul id="mwBO8">
        <li>Near-Earth asteroids can approach Earth's orbit.</li>
        <li>Most known asteroids orbit in the ${link("Asteroid_belt","main belt")}.</li>
        <li>Trojan asteroids share a planet's orbit.</li>
      </ul>`
  if (id === "Boundary_region_and_uncertainties")
    return `<span class="mw-empty-elt" id="mwCNk"></span><div id="mwCNo" class="hatnote navigation-not-searchable" role="note">For the more distant reservoir of comets, see ${link("Oort_cloud","Oort cloud")}.</div>
      ${figure(id)}<p id="mwCOE">${summary}</p><p id="mwCOo">The solar wind slows as it meets gas between the stars. The shape of the heliosphere changes as conditions in the solar wind vary.</p>
      <p id="mwCPo">Gravity acts far beyond the wind's reach. Passing stars and the Milky Way influence the paths of distant comets.</p>`
  return `<p>${summary}</p>`
}

export function solarSections(related:string, entries:readonly Topic[]=sections, level=2):string {
  return entries.map(([title,description,children]) => {
    const id = anchor(title)
    const body = title === "See also" ? related : title === "External links"
      ? `<ul><li><a href="/portal/NOTICE">Illustration, sources and licensing</a></li><li>${link("mw-content-text","Back to the top")}</li></ul>`
      : sectionBody(id,description)
    const child = children ? solarSections(related,children,level+1) : ""
    const text = id === "Gravitationally_unstable_populations" || id === "References" ? child + body : body + child
    return `<section><div class="mw-heading mw-heading${level}"><h${level} id="${id}">${title}</h${level}></div>${text}</section>`
  }).join("")
}
