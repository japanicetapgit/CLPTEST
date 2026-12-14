# CLPTest

Interface React para leitura de cores pela câmera do celular e envio de comandos ao agente Python local que controla um CLP Siemens S7/PLCSIM via `python-snap7`.

## Arquitetura

```text
Celular -> React/Vercel -> Supabase -> agente Python local -> Snap7 -> CLP
```

O computador local faz apenas conexões de saída para o Supabase. Não é necessário abrir portas no roteador ou expor o CLP na internet.

## Frontend

1. Copie `.env.example` para `.env.local`.
2. Preencha `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` com a URL e a chave pública anon/publishable do projeto Supabase `CLPTest`.
3. Nunca use uma chave `sb_secret` ou `service_role` em variável `VITE_`: ela seria enviada ao navegador.
4. Execute:

```bash
npm install
npm run dev
```

O app usa `facingMode: environment`, recorta a ROI central e aplica as faixas HSV do código Python. Uma cor válida precisa ocupar 35% da ROI por 1 segundo. Branco por 2 segundos envia `RESET_ALL`.

## Agente Python local

No computador junto ao CLP:

```bash
cd agent
python -m venv .venv
# Windows: .venv\\Scripts\\activate
# Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
copy .env.example .env  # Windows
# cp .env.example .env  # Linux/macOS
```

Preencha `.env` com `SUPABASE_URL` e a chave secreta do Supabase. Essa chave fica somente no agente e não deve ser commitada. Depois execute:

```bash
python agent_clp.py
```

O agente consulta comandos pendentes, atualiza `%MB0` (M0.0 a M0.4), confirma a execução e publica o estado do CLP. Ao encerrar, tenta zerar as cinco memórias.

Além de executar comandos do site, o agente lê `%MB0` continuamente. O agente consulta comandos a cada 1 segundo e envia heartbeat a cada 10 segundos; o site atualiza o painel a cada 2 segundos. Assim, uma memória ligada diretamente no TIA Portal, PLCSIM ou no próprio CLP aparece no painel web em até aproximadamente 2 segundos, com menor consumo de egress.

## Supabase

O schema já foi aplicado ao projeto `CLPTest` com as tabelas `devices`, `commands` e `plc_state`. O dispositivo de teste tem o código `clptest`.

## Vercel

Conecte o repositório GitHub à Vercel e use o comando de build padrão: `npm run build`.

Variáveis públicas necessárias na Vercel: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` e `VITE_DEVICE_CODE=clptest`.

## Segurança antes de produção

Adicionar autenticação, políticas RLS por usuário, expiração de comandos, confirmação de emergência, auditoria e um token separado por agente. A chave secreta enviada durante o teste deve ser revogada e substituída antes de qualquer uso fora do ambiente de testes.
