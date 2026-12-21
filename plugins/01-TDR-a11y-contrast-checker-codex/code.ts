function linear(c: number) {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}
function luminance(color: RGB) {
  return 0.2126 * linear(color.r) + 0.7152 * linear(color.g) + 0.0722 * linear(color.b)
}

function evaluatePair(a: RGB, b: RGB) {
  const x = luminance(a), y = luminance(b)
  const ratio = (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
  return { ratio, normal: [ratio >= 4.5, ratio >= 7], large: [ratio >= 3, ratio >= 4.5] }
}

function solid(node: SceneNode | PageNode) {
  const fills = node.type === 'PAGE' ? node.backgrounds : 'fills' in node ? node.fills : []
  if (fills === figma.mixed) throw new Error('В слое несколько цветов.')
  const paints = fills.filter(p => p.visible !== false && p.opacity !== 0)
  if (!paints.length) return null
  const paint = paints[0]
  if (paints.length !== 1 || paint.type !== 'SOLID' ||
      (paint.blendMode && paint.blendMode !== 'NORMAL')) {
    throw new Error('Нужна одна сплошная заливка без эффектов смешивания.')
  }
  return paint
}

function checkLayer(node: SceneNode) {
  if (!node.visible || ('opacity' in node && node.opacity !== 1) ||
      ('blendMode' in node && !['NORMAL', 'PASS_THROUGH'].includes(node.blendMode))) {
    throw new Error('Выберите видимые слои без общей прозрачности и смешивания.')
  }
}

function background(node: SceneNode | PageNode, page: boolean) {
  const paint = solid(node)
  if (!paint || (paint.opacity ?? 1) !== 1) throw new Error('Нужен непрозрачный фон.')
  return { node, color: paint.color, name: page ? 'холст' : node.name }
}

function ancestorBackground(node: SceneNode) {
  let parent = node.parent
  while (parent && parent.type !== 'DOCUMENT') {
    if (parent.type === 'PAGE') return background(parent, true)
    checkLayer(parent)
    if ((parent.type === "FRAME" || parent.type === "INSTANCE" || parent.type === "COMPONENT") && solid(parent)) return background(parent, false)
    parent = parent.parent
  }
  throw new Error('Фон не найден.')
}

function sendPair(a: RGB, b: RGB, source: string) {
  records.clear()
  const id = register({raw:a,bg:b,alpha:1,large:false})
  figma.ui.postMessage({id,a, b, source, ...evaluatePair(a, b)})
}

function checkPath(node: SceneNode) {
  let current: BaseNode | null = node
  while (current && current.type !== 'PAGE' && current.type !== 'DOCUMENT') {
    checkLayer(current)
    current = current.parent
  }
}

function inspectText(text: TextNode, bg: ReturnType<typeof background>) {
  checkPath(text)
  const paint = solid(text)
  if (!paint) throw new Error('Нет заливки текста.')
  const alpha = paint.opacity ?? 1
  const a = composite(paint.color,bg.color,alpha)
  const pair = evaluatePair(a, bg.color)
  const large = isLarge(text)
  const id = register({text,back:bg.node,raw:paint.color,bg:bg.color,alpha,large})
  return {id,a, b:bg.color, ...pair, name:text.name, category:large ? 'large' : 'normal',
    passes:large ? pair.large : pair.normal,
    source:text.name + ' / ' + bg.name + (alpha < 1 ? ' · с учётом прозрачности' : '')}
}

function visibleText(text: TextNode) {
  if (!text.characters.trim()) return false
  let node: BaseNode | null = text
  while (node && node.type !== 'PAGE' && node.type !== 'DOCUMENT') {
    if (!node.visible || ('opacity' in node && node.opacity === 0)) return false
    node = node.parent
  }
  return true
}

function composite(c:RGB, bg:RGB, alpha:number) {
  const mix = (key:keyof RGB) => c[key]*alpha + bg[key]*(1-alpha)
  return {r:mix('r'),g:mix('g'),b:mix('b')}
}

type Side = 'a' | 'b'
// Euclidean distance in OKLab, with sRGB inputs.
function lab(c:RGB) {
  const [r,g,b] = [c.r,c.g,c.b].map(linear)
  const l = Math.cbrt(.4122214708*r+.5363325363*g+.0514459929*b)
  const m = Math.cbrt(.2119034982*r+.6806995451*g+.1073969566*b)
  const s = Math.cbrt(.0883024619*r+.2817188376*g+.6299787005*b)
  return [.2104542553*l+.793617785*m-.0040720468*s,
    1.9779984951*l-2.428592205*m+.4505937099*s,
    .0259040371*l+.7827717662*m-.808675766*s]
}
function family(c:RGB) {
  const [l,a,b] = lab(c)
  if(Math.hypot(a,b)<.031) return l<.24?'Чёрный':l>.94?'Белый':'Серый'
  const hue = (Math.atan2(b,a)*180/Math.PI+360)%360
  const index = [10,43,78,115,165,210,285,325,360].findIndex(end=>hue<end)
  return ['Розовый','Красный','Оранжевый','Жёлтый','Зелёный','Бирюзовый','Синий','Фиолетовый','Розовый'][index]
}
function group(v:Variable,c:RGB) {
  const path = v.name.trim().replace(/[/ _.-]+\d+$/,'')
  if(path!==v.name.trim()) return v.variableCollectionId+'/'+path.toLowerCase()
  return colorGroup(c)
}
function colorGroup(c:RGB){
  const f = family(c)
  return ['Чёрный','Белый','Серый'].includes(f)?'neutral':f
}
async function palette(record:RecordPair,side:Side) {
  const original = side==='a'?record.raw:record.bg
  const node = side==='a'?record.text:record.back
  const consumer = node && node.type!=='PAGE'?node:figma.currentPage.selection[0]
  const bound = node && solid(node)?.boundVariables?.color?.id
  const variables = [...await figma.variables.getLocalVariablesAsync('COLOR')]
  if(bound && !variables.some(v=>v.id===bound)){
    const linked = await figma.variables.getVariableByIdAsync(bound)
    if(linked) variables.push(linked)
  }
  const modes = new Map<string,string>()
  if(!consumer){
    for(const collection of await figma.variables.getLocalVariableCollectionsAsync()){
      modes.set(collection.id,figma.currentPage.explicitVariableModes[collection.id] || collection.defaultModeId)
    }
  }
  const byId = new Map(variables.map(v=>[v.id,v]))
  function resolve(v:Variable,seen=new Set<string>()):VariableValue|undefined {
    if(consumer) return v.resolveForConsumer(consumer).value
    if(seen.has(v.id)) return
    seen.add(v.id)
    const value = v.valuesByMode[modes.get(v.variableCollectionId) || '']
    if(value && typeof value==='object' && 'id' in value){
      const next = byId.get(value.id)
      return next && resolve(next,seen)
    }
    return value
  }
  const ref = lab(original)
  const entries = []
  for(const variable of variables){
    try {
      const value = resolve(variable)
      if(!value || typeof value!=='object' || !('r' in value) || ('a' in value && value.a!==1)) continue
      const color = {r:value.r,g:value.g,b:value.b}
      const distance = Math.hypot(...lab(color).map((x,i)=>x-ref[i]))
      const exact = (['r','g','b'] as const).every(k=>Math.round(color[k]*255)===Math.round(original[k]*255))
      const scope = side==='a'?'TEXT_FILL':!node || (consumer && 'children' in consumer)?'FRAME_FILL':'SHAPE_FILL'
      const usable = variable.scopes.some(s=>s==='ALL_SCOPES'||s==='ALL_FILLS'||s===scope)
      entries.push({variable,color,distance,exact,usable,group:group(variable,color)})
    } catch { continue } // Unresolved aliases do not provide a usable paint.
  }
  entries.sort((a,b)=>a.distance-b.distance)
  const nearest = entries.find(e=>e.variable.id===bound) || entries.find(e=>e.exact) ||
    entries.find(e=>colorGroup(e.color)===colorGroup(original)) || entries[0]
  const label = nearest ? (nearest.exact?'':'≈ ')+nearest.variable.name : family(original)
  return {entries,nearest,label}
}

async function suggest(record:RecordPair,side:Side,target:number){
  const {entries,nearest} = await palette(record,side)
  const original = side==='a'?record.raw:record.bg
  if(!nearest) throw new Error('Нет доступных непрозрачных переменных цвета.')
  for(const entry of entries){
    const numbered = nearest.group.startsWith(nearest.variable.variableCollectionId+'/')
    const matches = numbered ? entry.group===nearest.group : colorGroup(entry.color)===colorGroup(original)
    if(!entry.usable || !matches) continue
    const b = side==='b'?entry.color:record.bg
    const a = composite(side==='a'?entry.color:record.raw,b,record.alpha)
    const pair = evaluatePair(a,b)
    if(pair.ratio>=target) return {variable:entry.variable,proposal:{a,b,original,color:entry.color,token:entry.variable.name,...pair}}
  }
  throw new Error('В этой группе переменных нет подходящего оттенка.')
}
type RecordPair = {text?:TextNode, back?:SceneNode|PageNode, raw:RGB, bg:RGB, alpha:number, large:boolean, preview?:string}
const records = new Map<number,RecordPair>()
let serial = 0
function register(record:RecordPair) {
  records.set(++serial,record)
  return serial
}

function editable(node:SceneNode|PageNode) {
  if (node.type==='PAGE' || !('fills' in node)) throw new Error('Фон холста изменить нельзя.')
  checkPath(node)
  let parent:BaseNode|null = node
  while (parent && parent.type!=='PAGE' && parent.type!=='DOCUMENT') {
    if (parent.locked) throw new Error('Слой заблокирован.')
    parent = parent.parent
  }
  const paint = solid(node)
  if (!paint || node.fillStyleId || node.fills===figma.mixed)
    throw new Error('Заливка связана со стилем.')
  if (node.type==='TEXT' && node.hasMissingFont) throw new Error('Недоступен шрифт текста.')
  return node
}

async function fix(id:number, side:Side, aaa:boolean, apply:boolean) {
  const record = records.get(id)
  if (!record) throw new Error('Обновите выделение.')
  const {text,back,raw,bg,alpha,large} = record
  const target = large ? (aaa ? 4.5 : 3) : (aaa ? 7 : 4.5)
  const node = side==='a' ? text : back
  if (node && !apply) editable(node)
  const {variable,proposal} = await suggest(record,side,target)
  if(records.get(id)!==record) return
  const key = JSON.stringify([side,aaa,variable.id,proposal.color])
  if(apply && record.preview!==key) throw new Error('Палитра изменилась. Повторите подбор.')
  if (!apply) {
    record.preview = key
    figma.ui.postMessage({proposal,side,id,aaa,layer:node?.name})
    return
  }
  if (!node || !text || !back) {
    sendPair(proposal.a,proposal.b,'Ручной ввод')
    return
  }
  checkPath(text)
  if(back.type!=='PAGE') checkPath(back)
  const paint = solid(text)
  const current = background(back,back.type==='PAGE')
  if (!paint || (paint.opacity??1)!==alpha || !sameColor(raw,paint.color) ||
      !sameColor(bg,current.color) || large!==isLarge(text) || !visibleText(text))
    throw new Error('Слои изменились. Обновите выделение.')
  const layer = editable(node)
  const fills = layer.fills
  if (fills===figma.mixed) throw new Error('Разные заливки.')
  layer.fills = fills.map(p=>p.visible!==false && p.opacity!==0 && p.type==='SOLID'
    ? figma.variables.setBoundVariableForPaint({...p,color:proposal.color}, "color", variable) : p)
  figma.commitUndo()
  inspectSelection()
}

function sameColor(x:RGB,y:RGB) {
  return x.r===y.r && x.g===y.g && x.b===y.b
}
function isLarge(text:TextNode) {
  return text.getStyledTextSegments(['fontSize','fontWeight']).every(run =>
    run.fontSize >= 24 || (run.fontWeight >= 700 && run.fontSize >= 56 / 3))
}

function inspectSelection() {
  records.clear()
  try {
    const selection = figma.currentPage.selection
    const frame = selection[0]
    if (selection.length === 1 && (frame.type === 'FRAME' || frame.type === 'INSTANCE' || frame.type === 'COMPONENT')) {
      const texts = frame.findAllWithCriteria({types:['TEXT']}).filter(visibleText)
      if (!texts.length) throw new Error('Во фрейме нет видимого текста.')
      checkPath(frame)
      const bg = background(frame, false)
      const rows = texts.map(text => {
        try {
          return inspectText(text, bg)
        } catch (error) {
          return {name:text.name, error:text.name + ' · ' + (error instanceof Error ? error.message : 'Ошибка проверки')}
        }
      })
      figma.ui.postMessage({rows, frame:frame.name})
      return
    }
    const texts = selection.filter((n): n is TextNode => n.type === 'TEXT')
    if (selection.length > 2 || texts.length !== 1) {
      throw new Error('Выберите текст, фрейм или текст вместе с фоном.')
    }
    const text = texts[0]
    if (!visibleText(text)) throw new Error('Нет видимого текста.')
    const back = selection.find(n => n !== text)
    if (back) checkPath(back)
    figma.ui.postMessage(inspectText(text, back ? background(back, false) : ancestorBackground(text)))
  } catch (error) {
    figma.ui.postMessage({error: error instanceof Error ? error.message : 'Не удалось прочитать цвета.'})
  }
}

figma.showUI(__html__, {width: 360, height: 420})
let page = figma.currentPage
function refreshPage(){
  if(page.selection.length && !Array.from(records.values()).some(r=>!r.text)) inspectSelection()
}
page.on('nodechange',refreshPage)
figma.on('selectionchange', ()=>{
  if(page!==figma.currentPage){
    page.off('nodechange',refreshPage)
    page=figma.currentPage
    page.on('nodechange',refreshPage)
  }
  inspectSelection()
})
figma.ui.onmessage = async (message: {type: string, height?:number, id?:number, side?:Side, aaa?:boolean, a?: RGB, b?: RGB}) => {
  if(message.type==='labels' && typeof message.id==='number'){
    const record = records.get(message.id)
    if(!record) return
    try {
      const labels = await Promise.all((['a','b'] as const).map(async side=>(await palette(record,side)).label))
      if(records.get(message.id)===record) figma.ui.postMessage({id:message.id,labels})
    } catch {
      figma.ui.postMessage({id:message.id,labels:[family(record.raw),family(record.bg)]})
    }
    return
  }
  if ((message.type==='preview' || message.type==='apply') && typeof message.id==='number' &&
      (message.side==='a' || message.side==='b') && typeof message.aaa==='boolean') {
    try {
      await fix(message.id,message.side,message.aaa,message.type==='apply')
    } catch(error) {
      figma.ui.postMessage({id:message.id,issue:error instanceof Error ? error.message : 'Не удалось изменить заливку.'})
    }
  }
  if (message.type==='resize' && typeof message.height==='number' && Number.isFinite(message.height)) {
    figma.ui.resize(360,Math.max(320,Math.min(680,Math.ceil(message.height))))
  }
  if (message.type === 'inspect') inspectSelection()
  if (message.type === 'manual' && message.a && message.b &&
      [message.a,message.b].every(c=>[c.r,c.g,c.b].every(v=>Number.isFinite(v) && v>=0 && v<=1))) {
    sendPair(message.a, message.b, 'Ручной ввод')
  }
}
