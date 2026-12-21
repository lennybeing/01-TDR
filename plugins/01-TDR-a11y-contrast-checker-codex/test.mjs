import {test} from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import fs from 'node:fs'
const gray = v => ({r:v,g:v,b:v})
const black = gray(0), white = gray(1)
let result, inspect
const figma = {
  currentPage:{selection:[],on(){},explicitVariableModes:{}},
  showUI(){},
  ui:{postMessage(data){result=data}},
  on(event, callback){if(event==='selectionchange') inspect=callback}
}
const context = vm.createContext({figma,__html__:''})
vm.runInContext(fs.readFileSync('code.js','utf8'),context)
const pair = context.evaluatePair
test('contrast range and symmetry',()=>{
  assert.equal(pair(white,black).ratio,21)
  assert.equal(pair(black,white).ratio,21)
  assert.equal(pair(white,white).ratio,1)
  assert.equal(pair({r:1,g:0,b:0},black).ratio,5.252)
})
for(const [limit,key,index] of [[3,'large',0],[4.5,'large',1],[4.5,'normal',0],[7,'normal',1]]){
  test(key+' threshold '+limit,()=>{
    for(const delta of [-0.0001,0.0001]){
      const c = gray(1.055*((limit+delta-1)*0.05)**(1/2.4)-0.055)
      assert.equal(pair(black,c)[key][index],delta>0)
    }
  })
}
const layer = (color,opacity=1)=>({visible:true,type:'RECTANGLE',name:'layer',fills:[{type:'SOLID',color,opacity}]})
test('text over parent and explicit background',()=>{
  const text = {...layer(black,0.5),type:'TEXT',characters:'Hi',getStyledTextSegments:()=>[{fontSize:16,fontWeight:400}],parent:{...layer(white),type:'FRAME'}}
  figma.currentPage.selection=[text]
  inspect()
  assert.equal(result.ratio,pair(gray(0.5),white).ratio)
  figma.currentPage.selection=[layer(black),text]
  inspect()
  assert.equal(result.ratio,1)
})
test('unsupported selections clear results',()=>{
  for(const selection of [[],[layer(black),layer(white,0.5)],[{...layer(black),fills:[{type:'IMAGE'}]},layer(white)]]){
    figma.currentPage.selection=selection
    inspect()
    assert.ok(result.error)
    assert.equal(result.ratio,undefined)
  }
})
test('UI script parses',()=>{
  new vm.Script(fs.readFileSync('ui.html','utf8').split('<script>')[1].split('</script>')[0])
})
test('frame uses its own fill for nested text and reports each size and error',()=>{
  const frame = {...layer(white),type:'FRAME'}
  const inner = {...layer(black),type:'FRAME',parent:frame}
  const text = {...layer(gray(0.5)),type:'TEXT',characters:'Hi',parent:inner,
    getStyledTextSegments:()=>[{fontSize:16,fontWeight:400}]}
  frame.findAllWithCriteria=()=>[text,{...text,getStyledTextSegments:()=>[{fontSize:19,fontWeight:700}]},
    {...text,fills:[{type:'IMAGE'}]},{...text,visible:false}]
  figma.currentPage.selection=[frame]
  inspect()
  assert.equal(result.rows.length,3)
  assert.equal(result.rows[0].passes[0],false)
  assert.equal(result.rows[1].passes[0],true)
  assert.equal(result.rows[1].passes[1],false)
  assert.ok(result.rows[2].error)
  figma.currentPage.selection=[text]
  inspect()
  assert.equal(result.b,black)
  frame.findAllWithCriteria=()=>[]
  figma.currentPage.selection=[frame]
  inspect()
  assert.match(result.error,/нет видимого текста/)
})
function token(name,color,scopes=['ALL_SCOPES']){
  return {name,id:name,variableCollectionId:'palette',scopes,valuesByMode:{day:color},
    resolveForConsumer(){return {value:color}}}
}
let tokens = []
figma.variables={
  getLocalVariablesAsync:async()=>tokens,
  getLocalVariableCollectionsAsync:async()=>[{id:'palette',defaultModeId:'day'}],
  setBoundVariableForPaint:(p,key,v)=>({...p,boundVariables:{[key]:{id:v.id}}})
}
test('closest passing token within scale, scoped and bound after confirmation',async()=>{
  tokens=[token('Gray/300',gray(.7)),token('Gray/900',black),token('Gray/600',gray(.42)),
    token('Other/600',gray(.46)),token('Gray/500',gray(.45),['FRAME_FILL'])]
  const frame = {...layer(white),type:'FRAME'}
  const text = {...layer(gray(.7)),type:'TEXT',characters:'Hi',parent:frame,
    getStyledTextSegments:()=>[{fontSize:14,fontWeight:400}]}
  figma.commitUndo=()=>{}
  figma.currentPage.selection=[text]
  inspect()
  const request={id:result.id,side:'a',aaa:false}
  await figma.ui.onmessage({...request,type:'preview'})
  assert.equal(result.proposal.token,'Gray/600')
  assert.equal(text.fills[0].color.r,.7)
  await figma.ui.onmessage({...request,type:'apply'})
  assert.equal(text.fills[0].boundVariables.color.id,'Gray/600')
  assert.ok(result.passes[0])
})
test('manual hex, alias resolution, approximate labels and empty palette',async()=>{
  figma.currentPage.selection=[]
  tokens=[token('Blue/100',{r:.7,g:.8,b:1}),token('Blue/900',{r:0,g:0,b:.5}),
    token('Surface',{type:'VARIABLE_ALIAS',id:'Blue/900'})]
  const record={raw:{r:.71,g:.8,b:1},bg:white,alpha:1}
  const colors=await context.palette(record,'a')
  assert.equal(colors.label,'≈ Blue/100')
  assert.equal(colors.entries.length,3)
  assert.equal((await context.suggest(record,'a',7)).proposal.token,'Blue/900')
  tokens=[]
  await assert.rejects(context.suggest(record,'a',7),/Нет доступных/)
})
test('background uses consumer mode and rejects insufficient contrast',async()=>{
  const back=layer(gray(.3))
  const v=token('Gray/100',black)
  v.resolveForConsumer=node=>({value:node===back?white:black})
  tokens=[token('Gray/700',gray(.3)),v]
  const record={raw:black,bg:gray(.3),back,alpha:1}
  assert.equal((await context.suggest(record,'b',7)).proposal.ratio,21)
  await assert.rejects(context.suggest({...record,alpha:.05},'b',7),/нет подходящего/)
})
test('vision selector contains normal view and five preview effects',()=>{
  const html=fs.readFileSync('ui.html','utf8')
  const selector=html.split('<select id="vision"')[1].split('</select>')[0]
  const modes=Array.from(selector.matchAll(/<option value="([^"]+)"/g),match=>match[1])
  assert.deepEqual(modes,['normal','mono','blur','contrast','tunnel','center'])
  for(const mode of modes.slice(1)) assert.ok(html.includes('[data-mode='+mode+']'))
})
