export type Store = {name:string,logo:string,eta:string,items:string[]}
const store = (name:string,logo:string,eta:string,ids:string):Store => ({name,logo,eta,items:ids.split(" ")})
export const grocery = [
  store("ALDI","12.png","35 min","apples milk bread bananas eggs"),
  store("Brooklyn Fare","547.jpg","40 min","apples bread eggs coffee"),
  store("Costco","5.png","1 hr","apples milk bananas eggs coffee charger organicgala honeybox cosmic fuji envy dragonbox"),
  store("Food Bazaar","544.png","50 min","milk bread bananas coffee"),
  store("Lincoln Market","1619.jpg","30 min","apples milk bread bananas coffee"),
  store("Target","648.png","45 min","apples milk eggs coffee charger notebook serum dogtoy"),
  store("The Food Emporium","32.png","55 min","apples bread bananas eggs coffee"),
  store("Wegmans","231.png","1 hr","apples milk bread bananas eggs coffee honeybag galabag smith smithbag honeyfamily honeyorganic mcintosh gala fujibag pinkfamily snapdragon")
]
export const retail = [
  store("Best Buy","4065.png","1 hr","charger headphones"),
  store("Dollar Tree","1425.jpg","40 min","notebook paint planter"),
  store("Family Dollar","1424.jpg","35 min","charger notebook dogtoy"),
  store("Michaels","1379.png","45 min","notebook paint planter"),
  store("PetSmart","2432.png","55 min","dogtoy"),
  store("Sephora","1493.png","1 hr","serum"),
  store("Staples","1322.png","40 min","notebook headphones charger"),
  store("The Home Depot","2956.jpg","1 hr","planter paint")
]
export const stores = [...grocery,...retail]

export const produceShelves = [
  {name:"Wegmans", miles:"1.6", pickup:true, ids:["honeybag","galabag","apples","smith","smithbag","honeyfamily","honeyorganic","mcintosh","gala","fujibag","pinkfamily","snapdragon"]},
  {name:"Costco", miles:"4.6", pickup:false, ids:["organicgala","honeybox","cosmic","fuji","envy","dragonbox"]}
]

const departments = new Map<string,Set<string>>()
for (const [name,list] of [["Grocery",grocery],["Retail",retail]] as const) {
  for (const row of list) {
    for (const id of row.items) {
      const labels = departments.get(id) ?? new Set<string>()
      labels.add(name).add(row.name)
      if (["30 min","35 min"].includes(row.eta)) labels.add("Express")
      if (["apples","coffee","notebook","dogtoy"].includes(id)) labels.add("Offers")
      departments.set(id,labels)
    }
  }
}

export const stockLabels = (item:string) => [...(departments.get(item) ?? [])].join(" ")
