import { spawn } from "node:child_process"
import { mkdirSync } from "node:fs"
import { once } from "node:events"
import { join } from "node:path"

const media = join(import.meta.dirname,"../src/media")
mkdirSync(media,{ recursive:true })
async function encode(input, format, name, chunks) {
  const process = spawn("ffmpeg",["-loglevel","error","-threads","1","-filter_threads","1",
    ...input,"-i","pipe:0","-threads","1",...format,"-y",join(media,name)],{ stdio:["pipe","ignore","inherit"] })
  const done = once(process,"close")
  for (const bytes of chunks) if (!process.stdin.write(bytes)) await once(process.stdin,"drain")
  process.stdin.end()
  const [status] = await done
  if (status !== 0) throw new Error("Encoding " + name + " failed.")
}

const tau = Math.PI * 2
const width = 384
const height = 216
const fps = 15
function *frames(scene) {
  const sky = Buffer.alloc(width * height * 3)
  let image = sky
  function pixel(x,y,rgb,opacity=1) {
    x = Math.floor(x)
    y = Math.floor(y)
    if (x < 0 || x >= width || y < 0 || y >= height) return
    const pos = (y * width + x) * 3
    for (let c = 0; c < 3; c++) image[pos+c] = Math.round(image[pos+c] * (1-opacity) + rgb[c] * opacity)
  }
  function dot(cx,cy,r,rgb,opacity=1) {
    for (let x = Math.floor(cx-r-1); x < cx+r+1; x++) for (let y = Math.floor(cy-r-1); y < cy+r+1; y++) {
      const d = Math.hypot(x+.5-cx,y+.5-cy)
      if (d < r+.5) pixel(x,y,rgb,opacity*Math.min(1,r+.5-d))
    }
  }
  let seed = 219
  function rand() {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  for (let y=0; y<height; y++) {
    const glow = Math.pow(y/height,2)
    for (let x=0; x<width; x++) pixel(x,y,scene === "sky"
      ? [10+103*glow,15+92*glow,50+100*glow] : [7+13*glow,14+15*glow,34+24*glow])
  }
  const stars = Array.from({length:240},() => [width * rand(),height * rand(),rand(),rand()])
  for (const [x,y,r,alpha] of stars) dot(x,y,r,[202,225,255],alpha)
  const sun = [255,202,102]
  const planets = [[177,181,192],[245,189,146],[64,174,230],[210,106,61],[218,174,135],[245,219,155],[80,183,197],[73,120,218]]
  const rings = [25,39,54,69,95,128,151,178]
  if (scene === "solar") for (const r of rings) {
    for (let p=0; p<tau; p+=.0035) pixel(width/2+Math.cos(p)*r,height/2+Math.sin(p)*r*.5,[50,68,90])
  }
  for (let i=0; i < fps * 15; i++) {
    const phase = tau*i/(fps*15)
    image = Buffer.from(sky)
    if (scene === "solar") {
      for (let r=25; r>13; r-=2) dot(192,108,r,sun,.06)
      dot(192,108,14,sun)
      dot(190,106,11,[255,231,150])
      for (const [k,r] of rings.entries()) {
        const a = phase*Math.pow(90/r,1.5) + k*2.21
        const x = 192+Math.cos(a)*r
        const y = 108+Math.sin(a)*r*.5
        const size = [2.3,3.4,4,3,8.7,6.8,5.2,5][k]
        dot(x,y,size,planets[k])
        dot(x+1.8*Math.cos(a),y+1.8*Math.sin(a),size*.84,[9,18,38],.38)
        if (k === 5) for (let u=0; u<tau; u+=.055)
          dot(x+13*Math.cos(u),y+3*Math.sin(u)-2*Math.cos(u),.44,[252,218,158],.9)
      }
    } else if (scene === "sky") {
      const north = [193,54]
      for (const [x,y,r,a] of stars.slice(0,40)) dot(x,y,1.3*r,[244,238,226],.5+.5*Math.sin(phase*3+a*tau))
      for (const r of [12,8,4,2]) dot(...north,r,[255,228,156],2/r)
      for (const [x,y] of [[35,98],[73,117],[99,100],[103,82],[129,74],[143,54],[166,61]]) {
        const dx = x - north[0]
        const dy = y - north[1]
        const a = phase * .08
        dot(north[0]+dx*Math.cos(a)-dy*Math.sin(a),north[1]+dx*Math.sin(a)+dy*Math.cos(a),1.9,[237,240,255])
      }
      for (let x=0; x<width; x++) {
        const far = 161+15*Math.sin(x*.05)+10*Math.cos(x*.017)+4*Math.sin(x*.124)
        const near = 188+10*Math.sin(x*.04)+6*Math.cos(x*.02)
        for (let y=far; y<height; y++) pixel(x,y,y > near ? [7,15,36] : [32,44,81])
      }
    } else if (scene === "meteor") {
      for (let n=0; n<14; n++) {
        const t = (i + 41*n) % 108
        if (t >= 38) continue
        const head = 375 - (n*169)%310
        for (let k=0; k<24; k++) {
          const f = Math.sin(t*Math.PI/38)*(1-k/24)**2
          dot(head - t*4.3 + k*2,(n*73)%108 + t*3.15 - k*1.47,1.4,[158,213,255],f)
        }
        dot(head-t*4.3,(n*73)%108+t*3.15,2.4,[247,246,239],Math.sin(t*Math.PI/38))
      }
      for (let x=0; x<width; x++) {
        for (let y=168+9*Math.sin(x*.036)+3*Math.cos(x*.11); y<height; y++) pixel(x,y,[4,9,20])
      }
    } else if (scene === "aurora") {
      for (let x=0; x<width; x++) {
        const a = x*.033
        const y = 97+18*Math.sin(phase+a)+9*Math.sin(a*2.3-phase*2)
        const scale = .74+.13*Math.sin(x*.67)+.13*Math.sin(x*.27+phase)
        for (let j=-14; j<92; j++) {
          const alpha = scale * (j<0 ? Math.exp(j/6) : Math.exp(-j/25))
          pixel(x,y-j,[61+Math.max(0,j),241,157+j],Math.min(.85,alpha))
          pixel(x,y*.72-j*.7,[135,88,230],alpha*.54)
        }
        for (let j=159+15*Math.sin(x*.04)+4*Math.cos(x*.1); j<height; j++) pixel(x,j,[9,18,37])
      }
    } else if (scene === "lunar") {
      const radius = 79
      for (let y=-radius; y<=radius; y++) {
        for (let x=-radius; x<=radius; x++) {
          const square = radius**2-x*x-y*y
          if (square < 0) continue
          const z = Math.sqrt(square)
          const light = Math.max(0,(x*Math.sin(phase)+z*Math.cos(phase))/radius)
          const texture = .89+.07*Math.sin(x*.07)*Math.cos(y*.14)+.04*Math.cos(x*.76+y*.38)
          const level = (.09+.91*light**.55)*texture
          pixel(192+x,108+y,[234*level,233*level,224*level+8])
        }
      }
    } else {
      for (let r=76; r>34; r-=2) dot(192,108,r,[255,180,75],.025)
      dot(192,108,35,sun)
      dot(192,108,33,[255,240,184])
      const dx = (i / (fps*15) - .5)*200
      dot(192+dx,108-dx*.18,34,[8,12,26])
    }
    yield image
  }
}
const picks = process.argv.slice(2)
const selected = name => !picks.length || picks.includes(name)
for (const name of ["solar","sky","eclipse","aurora","lunar","meteor"].filter(selected)) {
  await encode(["-f","rawvideo","-pixel_format","rgb24","-video_size",width+"x"+height,"-framerate",String(fps)],
    ["-an","-pix_fmt","yuv420p","-c:v","libvpx","-deadline","realtime","-cpu-used","8","-b:v","190k"],name+".webm",frames(name))
}
function melody(notes) {
  const rate = 24000
  const samples = new Float32Array(rate * 8)
  for (const [i,note] of notes.entries()) {
    for (let j=0; j<rate*1.5; j++) {
      const pos = i*rate/2+j
      if (pos >= samples.length) break
      const t = j/rate
      const a = tau * 440 * 2**((note-69)/12) * t
      const envelope = Math.min(1,t*40)*Math.exp(-4*t)*Math.min(1,(samples.length-pos)/1200)
      samples[pos] += (.24*Math.sin(a)+.06*Math.sin(a*2)+.035*Math.sin(a*3)+.06*Math.sin(a/2))*envelope
    }
  }
  return Buffer.from(samples.buffer)
}
for (const [title,notes] of Object.entries({
  moon:[52,59,64,66,67,66,62,59,55,62,67,71,69,67,62,59],
  summer:[60,64,69,72,71,69,64,67,65,69,72,76,74,72,67,64],
  blue:[55,58,62,65,67,65,64,62,60,63,67,70,68,65,62,58]
})) if (selected(title)) await encode(["-f","f32le","-ar","24000","-ac","1"],["-c:a","libopus","-b:a","32k"],title+".ogg",[melody(notes)])
