export async function inspectDocument(page) {
  return page.evaluate(() => {
    const nodes = []
    const clean = value => value?.replace(/\s+/g," ").trim().slice(0,180) ?? ""
    const fields = ["id","class","name","type","role","placeholder","title","alt","autocomplete","aria-label","aria-expanded","aria-haspopup","aria-autocomplete","aria-selected","aria-controls","aria-current","aria-pressed","data-testid","data-test-id","data-qa","data-e2e","for","tabindex","maxlength"]
    const interactive = 'a,button,textarea,select,input:not([type="hidden"]),[contenteditable="true"],[role="combobox"],[role="button"],[role="link"],[role="searchbox"],[role="textbox"],[role="menuitem"],[role="tab"]'
    const protectedInput = 'input[type=password],input[type=email],input[type=tel],[autocomplete*="password" i],[autocomplete*="one-time-code" i],[autocomplete^="cc-" i]'
    function visit(element,parent) {
      const tag = element.localName
      const item = {tag,parent}
      const index = nodes.push(item) - 1
      const sensitive = element.matches(protectedInput)
      if (!sensitive && !["script","noscript","meta","style","link","base"].includes(tag) && element.getAttribute("type") !== "hidden") {
        const attrs = {}
        for (const name of fields) {
          const v = element.getAttribute(name)
          if (v && v.length < 400 && !/https?:\/\/|@|[a-z0-9_-]{70,}/i.test(v)) attrs[name] = v
        }
        if (Object.keys(attrs).length) item.attrs = attrs
        const box = element.getBoundingClientRect()
        if (box.width && box.height && (element.matches(interactive) || element.matches("header,nav,main,form,search,h1,h2,img,svg,[role]"))) {
          const style = getComputedStyle(element)
          if (style.visibility !== "hidden" && style.display !== "none") {
            item.box = [box.x,box.y,box.width,box.height]
            item.css = [style.display,style.fontFamily,style.fontSize,style.fontWeight,style.lineHeight,style.color,style.backgroundColor,style.borderRadius]
            item.control = element.matches(interactive)
            if (item.control) {
              const by = (element.getAttribute("aria-labelledby") || "").split(" ").map(id => element.getRootNode().getElementById(id)?.textContent || "").join(" ").trim()
              const native = element.matches("input,textarea,select,button")
                ? Array.from(element.labels ?? []).map(el => el.textContent).join(" ") : ""
              const alt = element.querySelector("img[alt]")?.getAttribute("alt")
              item.label = clean(by || attrs["aria-label"] || native || element.innerText || alt || attrs.alt || attrs.title || attrs.placeholder)
              if (item.label.includes("@") || item.label.includes("://")) item.label = "[omitted]"
            }
          }
        }
      }
      for (const child of element.children) visit(child,index)
      if (element.shadowRoot) {
        const shadow = nodes.push({tag:"#open-shadow-root",parent:index}) - 1
        for (const child of element.shadowRoot.children) visit(child,shadow)
      }
    }
    visit(document.documentElement,-1)
    const inert = document.implementation.createHTMLDocument("")
    function copy(source,destination) {
      for (const child of source.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) {
          if (source.localName !== "textarea" && !/@|https?:\/\/|[a-z0-9_-]{70,}/i.test(child.textContent))
            destination.append(inert.createTextNode(child.textContent))
          continue
        }
        if (child.nodeType !== Node.ELEMENT_NODE ||
            child.matches("script,style,link,base,meta,noscript,iframe,frame,object,embed,template,canvas,svg foreignObject,input[type=hidden]") ||
            child.matches(protectedInput) || child.localName === "form" && child.querySelector(protectedInput)) continue
        const clone = inert.importNode(child,false)
        for (const a of [...clone.attributes]) {
          if (!fields.includes(a.name) || a.value.length > 400 || /https?:\/\/|@|[a-z0-9_-]{70,}/i.test(a.value)) clone.removeAttribute(a.name)
        }
        destination.append(clone)
        copy(child,clone)
        if (child.shadowRoot) {
          const template = inert.createElement("template")
          template.setAttribute("shadowrootmode","open")
          clone.append(template)
          copy(child.shadowRoot,template.content)
        }
      }
    }
    const snapshot = inert.createDocumentFragment()
    copy(document,snapshot)
    const publicHTML = snapshot.firstElementChild.outerHTML
    return { publicHTML, nodes, viewport:[innerWidth,innerHeight], activeScripts:document.scripts.length }
  })
}

export async function openWorkspaceSearch(page) {
  const toggle = 'gws-search-header-trigger > button.AiSearchTrigger_searchTriggerButton[aria-label="Open search"][aria-expanded="false"]'
  const buttons = await page.$$(toggle)
  if (buttons.length !== 1 || !(await buttons[0].evaluate(node =>
    !node.form && !node.closest("form,a") && !node.disabled && node.checkVisibility({opacityProperty:true,visibilityProperty:true}))))
    return {status:"no trigger"}
  await buttons[0].click()
  const opened = await page.waitForFunction(() => {
    const header = document.querySelector("gws-search-header-trigger")
    const root = header?.shadowRoot?.querySelector("gws-ai-search-input")?.shadowRoot
    const input = root?.querySelector('form[role=search] input[type=search][role=combobox]')
    const close = root?.querySelector('button.close-button[aria-label="Close search"]')
    return [input,close].every(el => {
      if (!el?.checkVisibility({opacityProperty:true,visibilityProperty:true})) return false
      const {x,y,width,height} = el.getBoundingClientRect()
      const px = x+width/2
      const py = y+height/2
      return width > 0 && height > 0 && document.elementFromPoint(px,py) === header && el.contains(root.elementFromPoint(px,py))
    })
  },{timeout:9000}).catch(() => null)
  if (!opened) return {status:"unavailable"}
  await opened.dispose()
  const expanded = await page.evaluate(() => document.querySelector("gws-search-header-trigger")
    ?.shadowRoot?.querySelector("gws-ai-search-input")?.shadowRoot?.querySelector("input[role=combobox]")?.getAttribute("aria-expanded"))
  return {status:"open",expanded,pointerTargets:["public search","close search"]}
}
