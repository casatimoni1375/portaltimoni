import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';
const source=stripTypeScriptTypes(await readFile(new URL('../lib/metas.ts',import.meta.url),'utf8'));
const module=new vm.SourceTextModule(source);await module.link(()=>{throw Error('Metas não deve depender de outro módulo');});await module.evaluate();
const {canSeeMetas,numeroBR,linhasDaAba,totaisPorLoja,mesesDisponiveis}=module.namespace;
test('só os quatro e-mails veem Metas',()=>{
  for(const e of ['mcrodini@gmail.com','cecilia@casatimoni.com.br','mrodini@gmail.com',' Marcelo@CasaTimoni.com.br '])assert.equal(canSeeMetas(e),true);
  for(const e of ['carolina@casatimoni.com.br','balcaotimoni@gmail.com','',null,undefined,'marcelo@casatimoni.com.br.x'])assert.equal(canSeeMetas(e),false);
});
test('valores em reais e percentuais',()=>{
  assert.equal(numeroBR('R$ 210.130,33'),210130.33);
  assert.equal(numeroBR('101,1%'),1.011);
  assert.equal(numeroBR('2.723'),2723);
  assert.equal(numeroBR(''),null);
});
const fech=linhasDaAba('fechamento',[
  ['Mês','Loja','Linha','Meta','Realizado','Vendas','Ticket','%'],
  ['OUT/2026','Araras (CT)','Balcão','R$ 210.000,00','R$ 210.130,33','2.723','R$ 77,17','100,1%'],
  ['OUT/2026','Araras (CT)','Vendas internas','R$ 60.000,00','R$ 79.066,63','160','R$ 494,17','131,8%'],
  ['NOV/2026','Araras (CT)','Balcão','R$ 210.000,00','R$ 212.263,32','2.525','R$ 84,06','101,1%'],
  ['NOV/2026','Araras (CT)','Vendas internas','R$ 60.000,00','R$ 84.342,86','167','R$ 505,05','140,6%'],
  [],
]);
test('meses em ordem e linhas vazias ignoradas',()=>{assert.equal(fech.length,4);assert.deepEqual(mesesDisponiveis(fech),['OUT/2026','NOV/2026']);});
test('soma Balcão + Vendas internas e compara com o mês anterior',()=>{
  const nov=totaisPorLoja(fech).find(r=>r.mes==='NOV/2026');
  assert.equal(nov.meta,270000);
  assert.equal(Math.round(nov.realizado*100)/100,296606.18);
  assert.equal(nov.vendas,2692);
  assert.equal(nov.mesAnterior,'OUT/2026');
  assert.ok(Math.abs(nov.variacao-(296606.18/289196.96-1))<1e-9);
});
