import {setTimeout,clearTimeout} from 'node:timers'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
const source = fs.readFileSync('code.js','utf8')
const html = fs.readFileSync('ui.html','utf8')
const group = (id,...names) => ({id,name:id,defaultModeId:names[0],modes:names.map(name=>({modeId:name,name}))})
const color = (variableCollectionId,id,valuesByMode,name=id) => ({id,name,variableCollectionId,valuesByMode})
const ref = id => ({type:'VARIABLE_ALIAS',id})
const red = {r:1,g:0,b:0,a:1}
function run(groups,colors,numbers=[]) {
  return new Promise(resolve => {
    const variables = {
      getLocalVariableCollectionsAsync:async()=>groups,
      getLocalVariablesAsync:async type=>{if(type==='FLOAT') return numbers;assert.equal(type,'COLOR');return colors},
      getVariableByIdAsync:async()=>null
    }
    const figma = {variables,showUI(){},ui:{postMessage(data){if (!data.progress) resolve(data)}}}
    vm.runInNewContext(source,{__html__:html,figma,setTimeout,clearTimeout})
    assert.equal(typeof figma.ui.onmessage,'function')
    figma.ui.onmessage({type:'refresh',requestId:1})
  })
}
test('All collections, unused colors, aliases and shuffled brands',async()=>{
  const result = await run([group('Products','zoo','dm','eshe'),group('Base','one')],[
    color('Base','unused',{one:{...red,a:0}}),
    color('Base','red',{one:red}),
    color('Base','alias',{one:ref('red')}),
    color('Products','title',{dm:ref('alias'),zoo:red,eshe:ref('red')},'text/mainTitle')
  ])
  assert.equal(result.count,4)
  assert.equal(result.warnings.length,0)
  assert.ok(result.css.includes(':root,\n[data-brand="detmir"] {\n  --products-text-main-title: var(--base-alias);'))
  assert.ok(result.css.includes('[data-brand="zoozavr"] {\n  --products-text-main-title: #ff0000;'))
  assert.ok(result.css.includes('[data-brand="eshe"] {\n  --products-text-main-title: var(--base-red);'))
  assert.ok(result.css.includes('--base-unused: rgba(255, 0, 0, 0);'))
  assert.ok(result.css.includes('--base-alias: var(--base-red);'))
})
test('Missing brands, independent modes and collisions',async()=>{
  const result = await run([group('Products','Zoozavr'),group('Theme','Light','Dark')],[
    color('Products','brand',{Zoozavr:red}),
    ...['a','b'].map(id=>color('Theme',id,{Light:red,Dark:ref('brand')},'Text'))
  ])
  assert.equal(result.warnings.length,2)
  assert.ok(result.css.startsWith('[data-brand="zoozavr"]'))
  assert.ok(result.css.includes('[data-mode-theme="dark"]'))
  assert.ok(result.css.includes('--theme-text-b: var(--products-brand)'))
})
test('Broken reference, cycle and empty document',async()=>{
  assert.equal((await run([],[])).css,'')
  const result = await run([group('Palette','one')],[color('Palette','a',{one:ref('a')}),color('Palette','b',{one:ref('gone')})])
  assert.equal(result.warnings.length,2)
  assert.ok(result.css.includes('var(--external-gone)'))
})
test('Full copy, manual fallback and refresh',async()=>{
  const elements = {}
  let copied
  const node = () => ({querySelector:get,focus(){},select(){},children:[],append(child){this.children.push(child)}})
  const get = id=>elements[id] ||= node()
  const document = {createElement:node,getElementById:get,querySelector:get,execCommand(){copied=get('css').value;return true}}
  const window = {}, parent = {postMessage(){}}
  vm.runInNewContext(html.split('<script>')[1].split('</script>')[0],{window,parent,document,navigator:{},setTimeout,clearTimeout})
  const result = await run([group('Base','one')],[color('Base','red',{one:red})])
  window.onmessage({source:null,data:{pluginMessage:result}})
  assert.equal(get('rows').children[0].children[0].children[1].textContent,'Base · цветов: 1')
  assert.equal(get('rows').children[0].children[1].textContent,'Режимы (1) · one')
  assert.equal(get('overview').hidden,false)
  await get('copy').onclick()
  assert.equal(copied,result.css)
  assert.equal(get('status').textContent,'CSS скопирован')
  for (const id of ['views','compose','uikit','swiftui','web']) {
    get(id).onclick()
    await get('copy').onclick()
    assert.equal(copied,result[id==='web'?'css':id])
    assert.ok(copied.length)
  }
  document.execCommand=()=>false
  await get('copy').onclick()
  assert.match(get('status').textContent,/Ctrl/)
  get('refresh').onclick()
  window.onmessage({data:{pluginMessage:result}})
  assert.equal(get('overview').hidden,true)
  assert.equal(get('css').value,'')
  assert.equal(get('copy').disabled,true)
  window.onmessage({data:{pluginMessage:{requestId:2,error:'error'}}})
})
test('Ready handshake, timeout and retry when Figma does not respond',()=>{
  let retry, request
  const elements = {}
  const get = id=>elements[id] ||= {querySelector:get}
  const window = {}
  const parent = {postMessage({pluginMessage}) {
    assert.equal(typeof window.onmessage,'function')
    request = pluginMessage
  }}
  vm.runInNewContext(html.split('<script>')[1].split('</script>')[0],{
    window,parent,document:{getElementById:get,querySelector:get},
    setTimeout(fn,ms){assert.equal(ms,10000); retry=fn},clearTimeout(){}
  })
  assert.equal(request.requestId,1)
  retry()
  assert.equal(get('refresh').disabled,false)
  get('refresh').onclick()
  assert.equal(request.requestId,2)
  window.onmessage({data:{pluginMessage:{requestId:2,css:'new'}}})
  window.onmessage({data:{pluginMessage:{requestId:1,css:'old'}}})
  assert.equal(get('css').value,'new')
})
test('Products: 35 composed colors across three brands, including 50% and 30%',async()=>{
  const modes = ['dm','zoo','eshe']
  const tokens = Array.from({length:35},(_,i)=>{
    const opacity = [50,30,0,1,100,12.5][i%6]
    const name = ['secondary','disable'][i] || 'test'+i
    return color('Products',name,Object.fromEntries(modes.map(m=>[m,{color:ref('base'),opacity}])),'color/text/'+name)
  })
  const result = await run([group('Products',...modes),group('Palette','one')],
    [...tokens,color('Palette','base',{one:red},'_color/base/100')])
  assert.equal(result.warnings.length,0)
  assert.equal(result.css.match(/rgb\(from /g).length,105)
  assert.ok(!result.css.includes('initial'))
  for (const [name,pct] of [['secondary',50],['disable',30],['test2',0],['test3',1],['test4',100],['test5',12.5]]) {
    assert.equal(result.css.split('--products-color-text-'+name+': rgb(from var(--palette-color-base-100) r g b / '+pct+'%);').length,4)
  }
})
test('Only opacity dependencies of composed colors are included as percentages',async()=>{
  const result = await run([group('Base','one'),group('Alpha','Light','Dark')],[
    color('Base','red',{one:red}),
    color('Base','text',{one:{color:ref('red'),opacity:ref('medium')}}),
    color('Base','icon',{one:{color:red,opacity:ref('medium')}})
  ],[color('Alpha','medium',{Light:ref('half'),Dark:30}),color('Alpha','half',{Light:50,Dark:0}),color('Alpha','width',{Light:12,Dark:24})])
  assert.equal(result.count,3)
  assert.equal(result.overview[1].opacityCount,2)
  assert.equal(result.overview[1].count,0)
  assert.equal(result.warnings.length,0)
  assert.ok(result.css.includes('rgb(from var(--base-red) r g b / var(--alpha-medium))'))
  assert.ok(result.css.includes('rgb(from #ff0000 r g b / var(--alpha-medium))'))
  assert.ok(result.css.includes('--alpha-medium: var(--alpha-half);'))
  assert.ok(result.css.includes('--alpha-half: 50%;'))
  assert.ok(result.css.includes('--alpha-medium: 30%;'))
  assert.ok(!result.css.includes('width'))
})
test('Opacity is rounded to four decimals without trailing zeros',async()=>{
  const result = await run([group('Base','one')],[
    color('Base','red',{one:{...red,a:0.30000001192092896}}),
    color('Base','text',{one:{color:ref('red'),opacity:30.000000074273}}),
    color('Base','icon',{one:{color:ref('red'),opacity:ref('percent')}}),
    color('Base','light',{one:{...red,a:0.123456}})
  ],[color('Base','percent',{one:12.345678})])
  assert.ok(result.css.includes('--base-red: rgba(255, 0, 0, 0.3);'))
  assert.ok(result.css.includes('--base-text: rgb(from var(--base-red) r g b / 30%);'))
  assert.ok(result.css.includes('--base-icon: rgb(from var(--base-red) r g b / var(--base-percent));'))
  assert.ok(result.css.includes('--base-percent: 12.3457%;'))
  assert.ok(result.css.includes('--base-light: rgba(255, 0, 0, 0.1235);'))
})
test('Overview counts colors once across modes and groups paths by collection',async()=>{
  const paths = ['color/text/main','color/text/sub/disabled','border/main','color/nice/normal','color/note/normal','plain']
  const result = await run([group('Products','dm','zoo','eshe'),group('Empty','one'),group('Palette','one')],[
    ...paths.map((path,i)=>color('Products',String(i),{dm:red,zoo:red,eshe:red},path)),
    color('Palette','base',{one:red},'_color/base/100')
  ])
  assert.equal(result.overview.length,2)
  assert.deepEqual([...result.overview[0].modes],['dm','zoo','eshe'])
  assert.deepEqual([...result.overview[1].modes],['one'])
  assert.equal(result.overview[0].count,6)
  assert.deepEqual(Object.fromEntries(result.overview[0].groups.map(g=>[g.name,g.count])),
    {text:2,border:1,nice:1,note:1,'Без группы':1})
  assert.equal(result.overview[1].groups[0].name,'base')
})
test('Android and iOS export all brands, references and alpha',async()=>{
  const result = await run([group('Products','dm','zoo','eshe'),group('Base','one')],[
    color('Base','red',{one:red}),
    color('Products','text',{dm:ref('red'),zoo:{color:ref('red'),opacity:50},eshe:{...red,a:0}}),
    color('Products','title',{dm:ref('text'),zoo:ref('text'),eshe:ref('text')})
  ])
  assert.equal(result.nativeWarnings.length,0)
  assert.ok(result.views.includes('name="tdr_products_text_zoozavr">#80FF0000'))
  assert.ok(result.views.includes('name="tdr_products_text_eshe">#00FF0000'))
  assert.ok(result.views.includes('@color/tdr_products_text_detmir'))
  assert.ok(result.compose.includes('tdr_base_red.copy(alpha = 0.5f)'))
  assert.ok(result.uikit.includes('tdr_base_red.withAlphaComponent(0.5)'))
  assert.ok(result.swiftui.includes('Color(uiColor: UIColor(tdr_base_red).withAlphaComponent(0.5))'))
  for (const format of ['views','compose','uikit','swiftui']) {
    for (const brand of ['detmir','zoozavr','eshe']) assert.ok(result[format].includes('tdr_products_title_'+brand))
  }
})
test('Checkboxes filter all formats, preserve dependencies and restore full export',async()=>{
  const elements = {}
  const node = () => ({querySelector:get,children:[],append(child){this.children.push(child)}})
  const get = id=>elements[id] ||= node()
  const window = {}
  let reads = 0
  const figma = {showUI(){},variables:{
    getLocalVariableCollectionsAsync:async()=>[group('Base','one'),group('Theme','one')],
    getLocalVariablesAsync:async()=>{reads++;return [color('Base','red',{one:red}),color('Theme','text',{one:ref('red')})]}
  },ui:{postMessage(pluginMessage){window.onmessage({data:{pluginMessage}})}}}
  vm.runInNewContext(source,{__html__:html,figma,setTimeout,clearTimeout})
  const parent = {postMessage({pluginMessage}){figma.ui.onmessage(pluginMessage)}}
  const document = {createElement:node,getElementById:get,querySelector:get}
  vm.runInNewContext(html.split('<script>')[1].split('</script>')[0],{window,parent,document,setTimeout,clearTimeout})
  await new Promise(resolve=>setTimeout(resolve,0))
  const [base,theme] = get('rows').children.map(row=>row.children[0].children[0])
  assert.ok(base.checked && theme.checked)
  const full = get('css').value
  base.checked = false
  base.onchange()
  assert.ok(get('css').value.includes('var(--base-red)'))
  assert.ok(!get('css').value.includes('--base-red:'))
  assert.match(get('issues').innerText,/Base/)
  for (const id of ['views','compose','uikit','swiftui']) {
    get(id).onclick()
    assert.ok(get('css').value.includes('tdr_theme_text'))
    assert.doesNotMatch(get('css').value,/name="tdr_base_red"|(?:val|var) tdr_base_red:/)
  }
  theme.checked = false
  theme.onchange()
  assert.equal(get('css').value,'')
  assert.equal(get('copy').disabled,true)
  base.checked = true
  base.onchange()
  get('web').onclick()
  assert.ok(!get('css').value.includes('--theme-text'))
  theme.checked = true
  theme.onchange()
  assert.equal(get('css').value,full)
  assert.equal(reads,1)
})
