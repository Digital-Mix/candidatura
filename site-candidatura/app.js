import { SUPABASE_URL, SUPABASE_ANON_KEY, ENVIO_AUTOMATICO } from './config.js';
import { gerarCurriculo, nomeArquivo } from './curriculo-pdf.js';
import * as pdfjs from './vendor/pdf.min.mjs';
pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;

const $ = i => document.getElementById(i);
const el = (tag, props = {}, ...filhos) => { const e = Object.assign(document.createElement(tag), props); e.append(...filhos); return e; };

/* ================= Dados ================= */
const LISTAS = {
  enderecos: ['texto'], registros: ['texto'], telefones: ['texto'], emails: ['texto'], links: ['texto'],
  formacoes: ['titulo', 'periodo', 'instituicao'], experiencias: ['cargo', 'periodo', 'empresa', 'descricao'],
  tecnicas: ['texto'], interpessoais: ['texto'], certificados: ['texto', 'grupo'],
};
const txt = v => typeof v === 'string' ? v : '';
function normaliza(o) {
  o = o && typeof o === 'object' ? o : {};
  const d = { nome: txt(o.nome), titulo: txt(o.titulo), pretensao: { on: o.pretensao?.on === true, texto: txt(o.pretensao?.texto) } };
  for (const k in LISTAS) d[k] = (Array.isArray(o[k]) ? o[k] : []).filter(i => i && typeof i === 'object')
    .map(i => ({ on: i.on !== false, ...Object.fromEntries(LISTAS[k].map(c => [c, txt(i[c])])) }));
  return d;
}
// Se o nome foi digitado todo em maiúsculas ou minúsculas, vira "Nome Sobrenome" (o PDF continua em maiúsculas)
const nomeProprio = () => {
  const n = dados.nome.trim().replace(/\s+/g, ' ');
  if (n !== n.toLocaleUpperCase('pt-BR') && n !== n.toLocaleLowerCase('pt-BR')) return n;
  return n.toLocaleLowerCase('pt-BR').split(' ').map((p, i) => i && /^(d[aeo]s?|e)$/.test(p) ? p : p.charAt(0).toLocaleUpperCase('pt-BR') + p.slice(1)).join(' ');
};
let dados = normaliza(), usuario = null, sb = null;

/* ================= Acesso ================= */
let recuperando = /type=recovery/.test(location.hash);
let etapa = '', fator = '', aoAlternar = null;

const ERROS = {
  invalid_credentials: 'E-mail ou senha incorretos.', email_not_confirmed: 'E-mail ainda não confirmado.',
  mfa_verification_failed: 'Código incorreto. Confira o aplicativo autenticador.', mfa_challenge_expired: 'O código expirou. Tente o próximo.',
  weak_password: 'Senha fraca. Use pelo menos 10 caracteres, com letras e números.', same_password: 'Escolha uma senha diferente da atual.',
  over_request_rate_limit: 'Muitas tentativas. Aguarde alguns minutos.', over_email_send_rate_limit: 'Muitos e-mails pedidos. Aguarde e tente de novo.',
};
const erro = e => ERROS[e?.code] || 'Não foi possível concluir. Verifique a conexão e tente de novo.';

function tela(nome) {
  $('acesso').hidden = nome !== 'acesso'; $('telaMail').hidden = nome !== 'mail'; $('telaCv').hidden = nome !== 'cv';
  $('barra').hidden = nome === 'acesso';
  $('abaMail').setAttribute('aria-pressed', nome === 'mail'); $('abaCv').setAttribute('aria-pressed', nome === 'cv');
  if (nome === 'cv') desenha();
}
function passo(id, { tit, texto = '', campos = [], ok, alt, aoAlt, foco }) {
  etapa = id; tela('acesso');
  $('acTit').textContent = tit; $('acTxt').textContent = texto; $('acMsg').textContent = '';
  for (const c of ['Mail', 'Senha', 'Cod']) $('acF' + c).hidden = !campos.includes(c);
  $('acQr').hidden = $('acChave').hidden = true;
  $('acSenha').value = $('acCod').value = '';
  $('acSenha').autocomplete = id === 'nova' ? 'new-password' : 'current-password';
  $('acOk').hidden = !ok; $('acOk').textContent = ok || '';
  $('acAlt').hidden = !alt; $('acAlt').textContent = alt || ''; aoAlternar = aoAlt;
  if (foco) $(foco).focus();
}
const sairAcao = async () => { await sb.auth.signOut({ scope: 'local' }); recuperando = false; telaLogin(); };
const telaLogin = () => passo('login', { tit: 'Entrar', campos: ['Mail', 'Senha'], ok: 'ENTRAR', alt: 'Esqueci minha senha', aoAlt: telaEsqueci, foco: 'acMail' });
const telaEsqueci = () => passo('esqueci', { tit: 'Recuperar senha', texto: 'Enviaremos um link para o seu e-mail.', campos: ['Mail'], ok: 'ENVIAR LINK', alt: 'Voltar', aoAlt: telaLogin, foco: 'acMail' });

async function rota() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return telaLogin();
  const [{ data: aal, error: e1 }, { data: fs, error: e2 }] = await Promise.all([sb.auth.mfa.getAuthenticatorAssuranceLevel(), sb.auth.mfa.listFactors()]);
  if (e1 || e2) { passo('erro', { tit: 'Falha na conexão', ok: 'TENTAR DE NOVO', alt: 'Sair', aoAlt: sairAcao }); $('acMsg').textContent = erro(e1 || e2); return; }
  if (aal.currentLevel === 'aal2') {
    if (recuperando) return passo('nova', { tit: 'Criar nova senha', texto: 'Use pelo menos 10 caracteres, com letras e números.', campos: ['Senha'], ok: 'SALVAR SENHA', foco: 'acSenha' });
    usuario = session.user; return abreApp();
  }
  if (fs.totp.length) {
    fator = fs.totp[0].id;
    return passo('codigo', { tit: 'Verificação em duas etapas', texto: 'Digite o código do seu aplicativo autenticador.', campos: ['Cod'], ok: 'VERIFICAR', alt: 'Sair', aoAlt: sairAcao, foco: 'acCod' });
  }
  // Primeiro acesso: cadastro obrigatório do autenticador
  for (const f of fs.all.filter(f => f.status !== 'verified')) await sb.auth.mfa.unenroll({ factorId: f.id });
  const { data: n, error } = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Autenticador' });
  passo('ativar', { tit: 'Ative a verificação em duas etapas', texto: 'Leia o QR Code com o Google Authenticator, Microsoft Authenticator ou similar. No celular, copie a chave para o aplicativo. Depois digite o código gerado.', campos: ['Cod'], ok: 'ATIVAR', alt: 'Sair', aoAlt: sairAcao });
  if (error) { $('acMsg').textContent = erro(error); return; }
  fator = n.id; $('acQr').src = n.totp.qr_code; $('acChave').textContent = n.totp.secret; $('acQr').hidden = $('acChave').hidden = false;
}

$('acForm').addEventListener('submit', async ev => {
  ev.preventDefault();
  const mail = $('acMail').value.trim(), senha = $('acSenha').value, cod = $('acCod').value.replace(/\D/g, '');
  const falha = t => { $('acMsg').textContent = t; };
  if (!$('acFMail').hidden && !reEmail.test(mail)) return falha('Informe um e-mail válido.');
  if (!$('acFSenha').hidden && !senha) return falha('Informe a senha.');
  if (!$('acFCod').hidden && cod.length !== 6) return falha('Informe os 6 dígitos.');
  if (etapa === 'nova' && (senha.length < 10 || !/\p{L}/u.test(senha) || !/\d/.test(senha))) return falha(ERROS.weak_password);
  falha(''); $('acOk').disabled = true;
  try {
    let r = {};
    if (etapa === 'login') r = await sb.auth.signInWithPassword({ email: mail, password: senha });
    else if (etapa === 'esqueci') r = await sb.auth.resetPasswordForEmail(mail, { redirectTo: location.origin + location.pathname });
    else if (etapa === 'codigo' || etapa === 'ativar') r = await sb.auth.mfa.challengeAndVerify({ factorId: fator, code: cod });
    else if (etapa === 'nova') r = await sb.auth.updateUser({ password: senha });
    if (r.error) { $('acCod').value = ''; return falha(erro(r.error)); }
    if (etapa === 'esqueci') { telaLogin(); return falha('Se o e-mail estiver cadastrado, o link chegará em instantes.'); }
    if (etapa === 'nova') recuperando = false;
    await rota();
  } catch (e) { falha(erro(e)); } finally { $('acOk').disabled = false; }
});
$('acAlt').addEventListener('click', () => aoAlternar?.());
$('sair').addEventListener('click', async () => {
  await salva();
  if (sujo && !confirm('Há alterações que não foram salvas. Sair mesmo assim?')) return;
  await sb.auth.signOut({ scope: 'local' });
  location.replace(location.pathname); // descarta todos os dados da memória
});

/* ================= Salvamento ================= */
let sujo = false, tSalva, fila = Promise.resolve();
function salva() {
  clearTimeout(tSalva);
  return fila = fila.then(async () => {
    if (!sujo) return;
    sujo = false; $('salvo').textContent = 'Salvando…';
    const { error } = await sb.from('curriculos').upsert({ user_id: usuario.id, dados, atualizado_em: new Date().toISOString() });
    if (error) { sujo = true; $('salvo').textContent = 'Não foi possível salvar. Tentando de novo…'; tSalva = setTimeout(salva, 8000); }
    else if (!sujo) $('salvo').textContent = 'Salvo.';
  });
}
function mudou() { sujo = true; clearTimeout(tSalva); tSalva = setTimeout(salva, 900); atualizaPdf(); render(); }
addEventListener('beforeunload', e => { if (sujo) e.preventDefault(); });

async function abreApp() {
  const { data, error } = await sb.from('curriculos').select('dados').eq('user_id', usuario.id).maybeSingle();
  if (error) { passo('erro', { tit: 'Não foi possível carregar', ok: 'TENTAR DE NOVO', alt: 'Sair', aoAlt: sairAcao }); $('acMsg').textContent = 'Confira a conexão e se o banco foi configurado (supabase/schema.sql).'; return; }
  dados = normaliza(data?.dados);
  $('enviar').hidden = !ENVIO_AUTOMATICO; $('avisoEnvio').hidden = ENVIO_AUTOMATICO;
  $('open').classList.toggle('main', !ENVIO_AUTOMATICO);
  if (ENVIO_AUTOMATICO) document.querySelector('header p').textContent = 'Informe o e-mail e o cargo. A mensagem é montada sozinha e enviada com o currículo em anexo.';
  if (ENVIO_AUTOMATICO) $('open').textContent = 'Abrir no meu e-mail (sem anexo)';
  if (ENVIO_AUTOMATICO) $('open').style.cssText = 'width:100%;margin-top:8px';
  editor(); render(); atualizaPdf();
  tela(dados.nome ? 'mail' : 'cv');
}

/* ================= Editor ================= */
const SECOES = [
  ['Endereços', 'enderecos'], ['Registros (CNH, CRA)', 'registros'], ['Telefones', 'telefones'], ['E-mails', 'emails'], ['Links profissionais', 'links'],
  ['Formação acadêmica', 'formacoes'], ['Experiência profissional', 'experiencias'],
  ['Habilidades técnicas', 'tecnicas'], ['Habilidades interpessoais', 'interpessoais'], ['Certificados e cursos', 'certificados'],
];
const ROT = { texto: 'Descrição', titulo: 'Formação e situação', periodo: 'Período (ex.: Jan/2023 - Dez/2026)', instituicao: 'Instituição', cargo: 'Cargo', empresa: 'Empresa', descricao: 'Atividades', grupo: 'Subtítulo (ex.: Cursos)' };
const abertos = new Set(['Dados pessoais']);

function campo(obj, k, rot) {
  const i = el(k === 'descricao' ? 'textarea' : 'input', { value: obj[k], placeholder: rot, ariaLabel: rot });
  if (i.tagName === 'INPUT') i.type = 'text';
  i.addEventListener('input', () => { obj[k] = i.value; mudou(); });
  return i;
}
function marca(obj, rot) {
  const c = el('input', { type: 'checkbox', checked: obj.on, ariaLabel: rot });
  c.addEventListener('change', () => { obj.on = c.checked; mudou(); });
  return c;
}
function secaoEd(tit, ...f) {
  const d = el('details', { open: abertos.has(tit) }, el('summary', { textContent: tit }), ...f);
  d.addEventListener('toggle', () => abertos[d.open ? 'add' : 'delete'](tit));
  return d;
}
function editor() {
  const rotulado = (r, k) => el('label', { className: 'fld', style: 'display:block' }, el('span', { textContent: r, className: 'hint' }), campo(dados, k, r));
  const out = [
    secaoEd('Dados pessoais', rotulado('Nome completo', 'nome'), rotulado('Título profissional', 'titulo')),
    secaoEd('Pretensão salarial', el('div', { className: 'it' }, marca(dados.pretensao, 'Incluir pretensão salarial'), el('div', { className: 'cps' }, campo(dados.pretensao, 'texto', 'Valor (ex.: R$ 2.500,00 ou A combinar)')))),
  ];
  for (const [tit, k] of SECOES) {
    const l = dados[k], cs = LISTAS[k];
    const linhas = l.map((it, i) => {
      const nome = it[cs[0]] || 'item';
      const sobe = el('button', { type: 'button', className: 'btn ic', textContent: '↑', ariaLabel: `Mover ${nome} para cima`, disabled: !i });
      sobe.onclick = () => { l.splice(i - 1, 0, ...l.splice(i, 1)); editor(); mudou(); };
      const tira = el('button', { type: 'button', className: 'btn ic', textContent: '×', ariaLabel: `Excluir ${nome}` });
      tira.onclick = () => { if (confirm(`Excluir "${nome}"? Para apenas ocultar, desmarque a caixa.`)) { l.splice(i, 1); editor(); mudou(); } };
      return el('div', { className: 'it' + (cs.length > 1 ? ' bloco' : '') }, marca(it, `Incluir ${nome}`), el('div', { className: 'cps' }, ...cs.map(c => campo(it, c, ROT[c]))), sobe, tira);
    });
    const add = el('button', { type: 'button', className: 'btn add', textContent: '+ Adicionar' });
    add.onclick = () => {
      const novo = { on: true, ...Object.fromEntries(cs.map(c => [c, ''])) };
      if (k === 'certificados') novo.grupo = l.at(-1)?.grupo || 'Cursos';
      l.push(novo); editor(); mudou();
      [...$('editor').querySelectorAll('details')].find(d => d.firstChild.textContent === tit).querySelector('.it:last-of-type .cps').firstChild.focus();
    };
    out.push(secaoEd(tit, ...linhas, add));
  }
  $('editor').replaceChildren(...out);
}
$('importar').onclick = () => $('arq').click();
$('arq').onchange = async () => {
  const f = $('arq').files[0]; $('arq').value = ''; if (!f) return;
  try {
    const n = normaliza(JSON.parse(await f.text()));
    if (!n.nome) throw 0;
    if (dados.nome && !confirm('Substituir os dados atuais pelos do arquivo?')) return;
    dados = n; editor(); mudou();
  } catch { alert('Arquivo inválido. Escolha uma cópia exportada deste site.'); }
};
const baixa = (blob, nome) => { const a = el('a', { href: URL.createObjectURL(blob), download: nome }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 30000); };
$('exportar').onclick = () => baixa(new Blob([JSON.stringify(dados, null, 2)], { type: 'application/json' }), 'curriculo-dados.json');

/* ================= PDF: um único arquivo para prévia, download e envio ================= */
let pdf = null, versao = 0, gerando = Promise.resolve(), tPdf, desenhada = null;
function atualizaPdf() { pdf = null; versao++; clearTimeout(tPdf); tPdf = setTimeout(() => { if (!$('telaCv').hidden) desenha(); }, 250); }
function obtemPdf() {
  return gerando = gerando.catch(() => {}).then(async () => {
    while (!pdf) { const v = versao, r = await gerarCurriculo({ ...dados, nome: nomeProprio() }, cg()); if (v === versao) pdf = r; }
    return pdf;
  });
}
async function desenha() {
  let r;
  try { r = await obtemPdf(); } catch (e) { console.error(e); $('avisoPdf').textContent = 'Não foi possível gerar o PDF.'; return; }
  if (desenhada === r) return;
  const doc = await pdfjs.getDocument({ data: r.bytes.slice(), standardFontDataUrl: new URL('./vendor/fontes/', import.meta.url).href, useSystemFonts: false }).promise;
  const telas = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const p = await doc.getPage(n), vp = p.getViewport({ scale: 2 });
    const c = el('canvas', { width: vp.width, height: vp.height, role: 'img', ariaLabel: `Página ${n} do currículo` });
    await p.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise; telas.push(c);
  }
  doc.destroy();
  if (r !== pdf) return;
  desenhada = r; $('paginas').replaceChildren(...telas);
  $('avisoPdf').textContent = [
    !cg() && 'Informe o cargo para completar o objetivo.',
    r.paginas > 1 && `O conteúdo ocupa ${r.paginas} páginas. Desmarque itens para voltar a uma.`,
    r.removidos.length && `Caracteres não suportados foram omitidos: ${r.removidos.join(' ')}`,
  ].filter(Boolean).join(' ');
}
document.querySelectorAll('.baixar').forEach(b => b.addEventListener('click', async () => {
  if (!dados.nome.trim()) { tela('cv'); alert('Preencha os dados do currículo antes de baixar.'); return; }
  if (!cg()) { if (!$('telaCv').hidden) $('cargo2').focus(); else { validate(); cargo.focus(); } $('avisoPdf').textContent = 'Informe o cargo pretendido.'; return; }
  try { const r = await obtemPdf(); baixa(new Blob([r.bytes], { type: 'application/pdf' }), nomeArquivo({ nome: nomeProprio() })); flash('Currículo baixado.'); }
  catch (e) { console.error(e); flash('Não foi possível gerar o PDF.'); }
}));
$('abaMail').onclick = () => tela('mail');
$('abaCv').onclick = () => tela('cv');

/* ================= E-mail de candidatura ================= */
const to=$('to'),cargo=$('cargo'),useName=$('useName'),pos=$('pos'),open=$('open');
const reEmail=/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const saud=()=>{const h=new Date().getHours();return h>=5&&h<12?'bom dia':h>=12&&h<18?'boa tarde':'boa noite'};
const LIG=new Set(['de','da','do','das','dos','e','em','no','na','nos','nas','com','por','a','o','as','os','ao','à']);
const ACR=new Set(['ti','rh','dp','sac','sst','sesmt','pcp','pcm','cnc','cad','qa','ux','ui','bi','erp','crm','sql','seo','mkt','pj','clt','pcd','ead','ehs','cpd','adm','tst','mei','dba','ia','api','ped']);
const fmtW=w=>{
  if(!w)return w;
  if(ACR.has(w.toLocaleLowerCase('pt-BR')))return w.toLocaleUpperCase('pt-BR');
  const up=w===w.toLocaleUpperCase('pt-BR')&&/\p{L}/u.test(w);
  if(w.length<4){
    const lo=w.toLocaleLowerCase('pt-BR');
    return up&&w.length>=2&&!LIG.has(lo)?w:lo;
  }
  return w.charAt(0).toLocaleUpperCase('pt-BR')+w.slice(1).toLocaleLowerCase('pt-BR');
};
const cg=()=>cargo.value.trim().split(/\s+/).map(fmtW).join(' ');
const esc=s=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const subject=()=>{const c=cg();if(!c)return'';if(!useName.checked)return c;return $('antes').checked?`${nomeProprio()} - ${c}`:`${c} - ${nomeProprio()}`};
const body=()=>`Olá, ${saud()}!

Meu nome é ${nomeProprio().split(' ')[0]||'[NOME]'} e manifesto meu interesse na vaga de ${cg()||'[CARGO INFORMADO]'}. Encaminho meu currículo em anexo para consideração.

Coloco-me à disposição para uma entrevista, onde poderei apresentar melhor minhas experiências e habilidades.

Desde já, agradeço pela atenção e fico no aguardo de um possível retorno.`;

const bodyHtml=()=>{const c=cg()||'[CARGO INFORMADO]',t=body(),i=t.indexOf('vaga de '+c)+8;return esc(t.slice(0,i))+'<strong>'+esc(c)+'</strong>'+esc(t.slice(i+c.length))};
const setTxt=(el,t,ph)=>{el.textContent=t||ph;el.classList.toggle('empty',!t)};
function render(){
  pos.hidden=!useName.checked;
  $('nomeHint').textContent=dados.nome.trim()?'Nome: '+nomeProprio():'Preencha seu nome em Meu currículo.';
  setTxt($('pTo'),to.value.trim(),'Preencha o e-mail do destinatário');
  setTxt($('pSub'),subject(),'Preencha o cargo');
  $('pBody').innerHTML=bodyHtml();
  const enc=s=>encodeURIComponent(s.replace(/\r?\n/g,'\r\n'));
  open.href=`mailto:${encodeURIComponent(to.value.trim()).replace(/%40/g,'@')}?subject=${enc(subject())}&body=${enc(body())}`;
}
function validate(){
  let ok=true;const e=to.value.trim();
  if(!e){$('toMsg').textContent='Informe o e-mail do destinatário.';ok=false}
  else if(!reEmail.test(e)){$('toMsg').textContent='Formato de e-mail inválido.';ok=false}
  else $('toMsg').textContent='';
  to.classList.toggle('bad',!!$('toMsg').textContent);
  $('cargoMsg').textContent=cg()?'':'Informe o cargo pretendido.';
  cargo.classList.toggle('bad',!cg());if(!cg())ok=false;
  return ok;
}
function flash(t){$('st').textContent=t;clearTimeout(flash.t);flash.t=setTimeout(()=>$('st').textContent='',6000)}
async function copy(t,ok){
  if(!t){flash('');validate();return}
  try{await navigator.clipboard.writeText(t);flash(ok)}
  catch{const a=document.createElement('textarea');a.value=t;document.body.appendChild(a);a.select();try{document.execCommand('copy');flash(ok)}catch{flash('Não foi possível copiar.')}a.remove()}
}

$('frm').addEventListener('input',()=>{render();if(to.classList.contains('bad')||cargo.classList.contains('bad'))validate()});
$('frm').addEventListener('submit',e=>e.preventDefault());
open.addEventListener('click',e=>{render();if(!validate()){e.preventDefault();(to.classList.contains('bad')?to:cargo).focus();return}flash('Abrindo seu aplicativo de e-mail… Não esqueça de anexar o currículo.')});
$('cpSub').addEventListener('click',()=>copy(subject(),'Assunto copiado!'));
$('cpBody').addEventListener('click',async()=>{
  if(!cg()){validate();return}
  try{
    const html='<div>'+bodyHtml().replace(/\n/g,'<br>')+'</div>';
    await navigator.clipboard.write([new ClipboardItem({'text/html':new Blob([html],{type:'text/html'}),'text/plain':new Blob([body()],{type:'text/plain'})})]);
    flash('Mensagem copiada (com o cargo em negrito)!');
  }catch{copy(body(),'Mensagem copiada!')}
});
$('clear').addEventListener('click',()=>{$('frm').reset();pos.hidden=true;['toMsg','cargoMsg'].forEach(i=>$(i).textContent='');to.classList.remove('bad');cargo.classList.remove('bad');$('cargo2').value='';render();atualizaPdf();to.focus()});
setInterval(render,60000);
$('cargo2').addEventListener('input', () => { cargo.value = $('cargo2').value; render(); atualizaPdf(); });
cargo.addEventListener('input', () => { $('cargo2').value = cargo.value; atualizaPdf(); });

$('enviar').addEventListener('click', async () => {
  if (!validate()) { (to.classList.contains('bad') ? to : cargo).focus(); return; }
  if (!dados.nome.trim()) { tela('cv'); return; }
  const para = to.value.trim(), assunto = subject(), texto = body(), html = '<div>' + bodyHtml().replace(/\n/g, '<br>') + '</div>';
  if (!confirm(`Enviar a candidatura para ${para}?\n\nAssunto: ${assunto}\nAnexo: ${nomeArquivo({ nome: nomeProprio() })}`)) return;
  const b = $('enviar'); b.disabled = true; b.textContent = 'ENVIANDO…';
  try {
    const r = await obtemPdf();
    let bin = ''; for (const x of r.bytes) bin += String.fromCharCode(x);
    const { error } = await sb.functions.invoke('enviar-candidatura', { body: { para, assunto, texto, html, nome: nomeProprio(), arquivo: nomeArquivo({ nome: nomeProprio() }), pdf: btoa(bin) } });
    if (error) throw error;
    flash(`Candidatura enviada para ${para}.`);
  } catch (e) {
    console.error(e);
    const motivo = await e?.context?.json?.().then(j => j.erro, () => '');
    flash(motivo ? `Não enviado: ${motivo}.` : 'Não foi possível confirmar o envio. Confira os enviados do seu e-mail antes de tentar de novo.');
  }
  finally { b.disabled = false; b.textContent = 'ENVIAR COM CURRÍCULO'; }
});

/* ================= Início ================= */
if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  passo('config', { tit: 'Configuração pendente', texto: 'Preencha SUPABASE_URL e SUPABASE_ANON_KEY em config.js (veja o LEIA-ME).' });
} else {
  sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  sb.auth.onAuthStateChange(ev => {
    if (ev === 'PASSWORD_RECOVERY') recuperando = true;
    if (ev === 'SIGNED_OUT' && usuario) location.replace(location.pathname);
  });
  rota().catch(e => { passo('erro', { tit: 'Falha na conexão', ok: 'TENTAR DE NOVO' }); $('acMsg').textContent = erro(e); });
}
