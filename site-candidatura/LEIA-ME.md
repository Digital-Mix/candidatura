# Candidatura por e-mail

## 1. Supabase (login, 2FA e dados)
1. Crie um projeto em supabase.com.
2. **SQL Editor**: cole e execute `supabase/schema.sql`.
3. **Authentication > Sign In / Providers**: desative novos cadastros (*Allow new users to sign up*) e mantenha o provedor Email ativo.
4. **Authentication > Multi-Factor**: confirme que TOTP (App Authenticator) está ativo.
5. **Authentication > Users > Add user**: crie o usuário com e-mail e senha, com *Auto Confirm User* marcado.
6. **Authentication > URL Configuration**: coloque o endereço do site em *Site URL* e em *Redirect URLs* (usado em "Esqueci minha senha").
7. Copie a URL do projeto e a chave pública (anon/publishable) para `config.js`. Nunca use a chave `service_role`/`secret`.

## 2. GitHub Pages
Envie o conteúdo desta pasta para o repositório e ative em **Settings > Pages**.
Não envie o PDF original nem `curriculo-dados.json`.

## 3. Primeiro acesso
Entre, leia o QR Code no aplicativo autenticador e, em **Meu currículo**, use **Importar dados** com `curriculo-dados.json`.

## 4. Envio com anexo automático (opcional)
Requer uma senha de app do Google na conta remetente. Com o Supabase CLI, nesta pasta:

    supabase link --project-ref SEU_PROJETO
    supabase secrets set GMAIL_USER=... GMAIL_APP_PASSWORD=... SITE_ORIGIN=https://USUARIO.github.io
    supabase functions deploy enviar-candidatura

Depois mude `ENVIO_AUTOMATICO` para `true` em `config.js`.

## Perdeu o autenticador?
No SQL Editor, remova o 2FA para cadastrar outro no próximo login:

    delete from auth.mfa_factors where user_id = (select id from auth.users where email = 'EMAIL');
