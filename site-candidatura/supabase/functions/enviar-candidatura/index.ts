// Envia a candidatura pelo Gmail com o currículo anexado.
// Segredos: GMAIL_USER, GMAIL_APP_PASSWORD e SITE_ORIGIN (ex.: https://usuario.github.io)
import { createClient } from 'npm:@supabase/supabase-js@2';
import nodemailer from 'npm:nodemailer@6';

const cors = {
  'Access-Control-Allow-Origin': Deno.env.get('SITE_ORIGIN') ?? '',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const resp = (status: number, corpo: unknown) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const curto = (v: unknown, max: number) => typeof v === 'string' && v.length > 0 && v.length <= max;

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return resp(405, { erro: 'método' });
  try {
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer /, '');
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!);
    const { data, error } = await sb.auth.getUser(token); // valida a assinatura e a sessão
    if (error || !data.user) return resp(401, { erro: 'sessão inválida' });
    const p = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    if (JSON.parse(atob(p.padEnd(Math.ceil(p.length / 4) * 4, '='))).aal !== 'aal2') return resp(403, { erro: '2FA obrigatório' });

    const b = await req.json();
    if (!curto(b.para, 254) || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]{2,}$/.test(b.para) ||
        !curto(b.assunto, 300) || !curto(b.texto, 10000) || !curto(b.html, 20000) ||
        !curto(b.nome, 150) || !curto(b.arquivo, 200) || !curto(b.pdf, 4_000_000) || !b.pdf.startsWith('JVBERi'))
      return resp(400, { erro: 'dados inválidos' });

    const user = Deno.env.get('GMAIL_USER')!;
    await nodemailer.createTransport({
      host: 'smtp.gmail.com', port: 465, secure: true,
      auth: { user, pass: Deno.env.get('GMAIL_APP_PASSWORD')! },
    }).sendMail({
      from: { name: b.nome, address: user }, to: b.para, subject: b.assunto, text: b.texto, html: b.html,
      attachments: [{ filename: b.arquivo, content: b.pdf, encoding: 'base64', contentType: 'application/pdf' }],
    });
    return resp(200, { ok: true });
  } catch (e) {
    console.error(e);
    return resp(500, { erro: 'falha no envio' });
  }
});
